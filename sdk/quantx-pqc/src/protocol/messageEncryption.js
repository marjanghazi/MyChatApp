import { getSuite, suites } from '../suites.js';
import { canonical, encodeObject, fromBase64, toBase64, fingerprint, randomBytes, utf8, decodeUtf8 } from '../primitives/encoding.js';
import { deriveWrappingKey, seal, open } from '../primitives/symmetric.js';
import { isLocalWalkthroughActive, recordLocalWalkthrough } from '../localWalkthrough.js';

const VERSION = '2.0';
const identitySlot = (uid, suite) => `identity:${uid}:${suite}`;
const pinSlot = (owner, peer, suite) => `trust:${owner}:${peer}:${suite}`;
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
function cryptoError(code, message) {
  const error = new Error(message);
  error.name = 'CryptoProtocolError';
  error.code = code;
  return error;
}

function publicBundle(identity) {
  return {
    protocol_version: VERSION, suite_id: identity.suiteId, user_id: identity.userId,
    device_id: identity.deviceId, encryption_public_key_b64: toBase64(identity.encryption.publicKey),
    signing_public_key_b64: toBase64(identity.signing.publicKey),
  };
}
function unsignedBundle(bundle) {
  const { signature_b64, ...unsigned } = bundle;
  return unsigned;
}
async function validateBundle(bundle, userId, suiteId) {
  const suite = getSuite(suiteId);
  if (bundle?.protocol_version !== VERSION || bundle.suite_id !== suiteId || bundle.user_id !== userId || !bundle.device_id) {
    throw cryptoError('identity_bundle_mismatch', 'Peer has no compatible encryption identity.');
  }
  try {
    if (fromBase64(bundle.encryption_public_key_b64).length !== 1184 ||
        fromBase64(bundle.signing_public_key_b64).length !== 1952 ||
        fromBase64(bundle.signature_b64).length !== 3309 ||
        !await suite.verify(fromBase64(bundle.signature_b64), encodeObject(unsignedBundle(bundle)), fromBase64(bundle.signing_public_key_b64))) {
      throw cryptoError('identity_signature_invalid', 'Identity signature verification failed.');
    }
  } catch (error) {
    if (error?.code) throw error;
    throw cryptoError('identity_bundle_malformed', 'Identity bundle encoding is invalid.');
  }
}

function validateEnvelopeStructure(payload) {
  const required = ['protocol_version', 'suite_id', 'kex_algorithm', 'signature_algorithm', 'kdf_algorithm', 'cipher', 'type',
    'thread_id', 'sender_user_id', 'recipient_user_id', 'sender_device_id', 'recipient_device_id', 'session_id', 'message_id',
    'sender_bundle', 'key_wraps', 'aad_b64', 'nonce_b64', 'ciphertext_b64', 'signature_b64'];
  if (!payload || typeof payload !== 'object' || required.some((field) => !Object.hasOwn(payload, field))) {
    throw cryptoError('malformed_envelope', 'Required encrypted message fields are missing.');
  }
  if (payload.protocol_version !== VERSION || payload.suite_id !== 'pqc' || payload.kex_algorithm !== 'ml-kem-768' ||
      payload.signature_algorithm !== 'ml-dsa-65' || payload.kdf_algorithm !== 'hkdf-sha256' ||
      payload.cipher !== 'aes-256-gcm' || payload.type !== 'e2ee') {
    throw cryptoError('unsupported_envelope', 'Encrypted message uses an unsupported protocol or suite.');
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(payload.message_id) ||
      payload.session_id !== payload.message_id || !Array.isArray(payload.key_wraps) || payload.key_wraps.length !== 2) {
    throw cryptoError('malformed_envelope', 'Encrypted message identifiers or recipient wraps are invalid.');
  }
  const allowedBundleFields = ['protocol_version', 'suite_id', 'user_id', 'device_id', 'encryption_public_key_b64', 'signing_public_key_b64', 'signature_b64'];
  if (Object.keys(payload.sender_bundle || {}).some((key) => !allowedBundleFields.includes(key))) {
    throw cryptoError('malformed_envelope', 'Sender identity bundle contains unsupported fields.');
  }
  const seen = new Set();
  try {
    const bundle = payload.sender_bundle || {};
    if (fromBase64(bundle.encryption_public_key_b64).length !== 1184 || fromBase64(bundle.signing_public_key_b64).length !== 1952 ||
        fromBase64(bundle.signature_b64).length !== 3309 || fromBase64(payload.nonce_b64).length !== 12 ||
        fromBase64(payload.signature_b64).length !== 3309 || fromBase64(payload.aad_b64).length > 40_000) {
      throw cryptoError('malformed_envelope', 'Encrypted message contains invalid cryptographic field lengths.');
    }
    const ciphertext = fromBase64(payload.ciphertext_b64);
    if (ciphertext.length < 16 || ciphertext.length > 2_000_000) {
      throw cryptoError('malformed_envelope', 'Encrypted message ciphertext length is invalid.');
    }
    for (const wrap of payload.key_wraps) {
      if (!wrap || Object.keys(wrap).some((key) => !['user_id', 'device_id', 'kem_ciphertext_b64', 'nonce_b64', 'wrapped_key_b64'].includes(key))) {
        throw cryptoError('malformed_envelope', 'Encrypted message recipient wrap is invalid.');
      }
      const identity = `${wrap.user_id}\u0000${wrap.device_id}`;
      if (seen.has(identity) || fromBase64(wrap.kem_ciphertext_b64).length !== 1088 || fromBase64(wrap.nonce_b64).length !== 12 ||
          fromBase64(wrap.wrapped_key_b64).length !== 48) {
        throw cryptoError('malformed_envelope', 'Encrypted message recipient wrap is malformed.');
      }
      seen.add(identity);
    }
  } catch (error) {
    if (error?.code) throw error;
    throw cryptoError('malformed_envelope', 'Encrypted message base64 encoding is invalid.');
  }
  if (!seen.has(`${payload.sender_user_id}\u0000${payload.sender_device_id}`) ||
      !seen.has(`${payload.recipient_user_id}\u0000${payload.recipient_device_id}`)) {
    throw cryptoError('malformed_envelope', 'Encrypted message recipient wraps do not match its context.');
  }
}
function coreHeader(envelope) {
  const fields = ['protocol_version', 'suite_id', 'kex_algorithm', 'signature_algorithm', 'kdf_algorithm', 'cipher',
    'thread_id', 'sender_user_id', 'recipient_user_id', 'sender_device_id', 'recipient_device_id',
    'session_id', 'message_id', 'sender_bundle'];
  return Object.fromEntries(fields.map((key) => [key, envelope[key]]));
}
function header(envelope) { return { ...coreHeader(envelope), key_wraps: envelope.key_wraps }; }
function signedMessage(envelope) {
  return encodeObject({ header: header(envelope), nonce_b64: envelope.nonce_b64, ciphertext_b64: envelope.ciphertext_b64 });
}

export function createMessageEncryption({ store, apiRequest }) {
  const pendingIdentities = new Map();
  const lock = (name, fn) => typeof navigator !== 'undefined' && navigator.locks
    ? navigator.locks.request(`quantx:${name}`, fn) : fn();

  async function ensureIdentity(userId, suiteId, onProgress) {
    if (!userId) throw new Error('Sign in before creating encryption keys');
    const key = identitySlot(userId, suiteId);
    const alreadyLoaded = pendingIdentities.has(key);
    if (!alreadyLoaded) {
      const pending = lock(key, async () => {
        const existing = await store.get(key);
        if (existing) {
          onProgress?.('kem', 'done', 'reused', { metrics: { publicKeyBytes: existing.encryption.publicKey.length, privateKeyBytes: existing.encryption.secretKey.length } });
          onProgress?.('dsa', 'done', 'reused', { metrics: { publicKeyBytes: existing.signing.publicKey.length, privateKeyBytes: existing.signing.secretKey.length } });
          onProgress?.('identity_sign', 'done', 'reused', { metrics: { signatureBytes: fromBase64(existing.bundle.signature_b64).length } });
          return existing;
        }
        const suite = getSuite(suiteId);
        onProgress?.('kem', 'active');
        const kemStart = performance.now();
        const encryption = await suite.keygen();
        onProgress?.('kem', 'done', 'generated', { durationMs: performance.now() - kemStart,
          metrics: { publicKeyBytes: encryption.publicKey.length, privateKeyBytes: encryption.secretKey.length } });
        onProgress?.('dsa', 'active');
        const dsaStart = performance.now();
        const signing = await suite.signingKeygen();
        onProgress?.('dsa', 'done', 'generated', { durationMs: performance.now() - dsaStart,
          metrics: { publicKeyBytes: signing.publicKey.length, privateKeyBytes: signing.secretKey.length } });
        const identity = { userId, suiteId, deviceId: crypto.randomUUID(),
          encryption, signing };
        const bundle = publicBundle(identity);
        onProgress?.('identity_sign', 'active');
        const signStart = performance.now();
        const identitySignature = await suite.sign(encodeObject(bundle), identity.signing.secretKey);
        identity.bundle = { ...bundle, signature_b64: toBase64(identitySignature) };
        onProgress?.('identity_sign', 'done', 'generated', { durationMs: performance.now() - signStart,
          metrics: { signatureBytes: identitySignature.length } });
        await store.set(key, identity);
        return identity;
      });
      pendingIdentities.set(key, pending);
      pending.catch(() => pendingIdentities.delete(key));
    }
    const identity = await pendingIdentities.get(key);
    if (alreadyLoaded) {
      onProgress?.('kem', 'done', 'reused', { metrics: { publicKeyBytes: identity.encryption.publicKey.length, privateKeyBytes: identity.encryption.secretKey.length } });
      onProgress?.('dsa', 'done', 'reused', { metrics: { publicKeyBytes: identity.signing.publicKey.length, privateKeyBytes: identity.signing.secretKey.length } });
      onProgress?.('identity_sign', 'done', 'reused', { metrics: { signatureBytes: fromBase64(identity.bundle.signature_b64).length } });
    }
    return identity;
  }

  async function register(userId, onProgress) {
    const identities = await Promise.all(Object.keys(suites).map((id) => ensureIdentity(userId, id, onProgress)));
    onProgress?.('bundle', 'active');
    const bundleStart = performance.now();
    await apiRequest('/api/keys/v2/devices/register', {
      method: 'POST', body: JSON.stringify({ bundles: identities.map((identity) => identity.bundle) }),
    });
    onProgress?.('bundle', 'done', null, { durationMs: performance.now() - bundleStart,
      metrics: { bundleBytes: utf8(JSON.stringify(identities[0].bundle)).length } });
    return identities[0].deviceId;
  }

  async function checkTrust(owner, bundle, commit = false) {
    const key = pinSlot(owner, bundle.user_id, bundle.suite_id);
    const current = await fingerprint(unsignedBundle(bundle));
    await lock(key, async () => {
      const stored = await store.get(key);
      // Version 2 originally stored one fingerprint. Preserve it while moving
      // to a list so a verified key rotation does not make authentic history
      // look tampered with.
      const trusted = Array.isArray(stored) ? stored : (stored ? [stored] : []);
      if (trusted.length && !trusted.includes(current)) {
        throw cryptoError('contact_identity_changed', 'Contact encryption identity changed. Verify the safety number before continuing.');
      }
      if (commit && !trusted.includes(current)) await store.set(key, [...trusted, current]);
    });
    return current;
  }

  async function recipientBundle(recipientUid, suiteId) {
    const path = `/api/keys/v2/bundle/${encodeURIComponent(recipientUid)}/${suiteId}`;
    let lastError;
    // The recipient may be registering automatically at the same time this
    // sender opens the conversation. Brief retries remove that startup race.
    for (const delay of [0, 500, 1500, 3000]) {
      if (delay) await sleep(delay);
      try {
        return await apiRequest(path);
      } catch (error) {
        lastError = error;
        if (!/sign in with the updated app|compatible encryption identity/i.test(error?.message || '')) throw error;
      }
    }
    throw lastError;
  }

  async function encrypt({ threadId, senderUid, recipientUid, plaintext, suiteId, onProgress }) {
    if (!threadId || !senderUid || !recipientUid) throw new Error('Direct message participants are required');
    const suite = getSuite(suiteId);
    const sender = await ensureIdentity(senderUid, suiteId);
    const recipient = senderUid === recipientUid ? sender.bundle
      : await recipientBundle(recipientUid, suiteId);
    await validateBundle(recipient, recipientUid, suiteId);
    await checkTrust(senderUid, recipient);
    const messageId = crypto.randomUUID();
    const core = {
      protocol_version: VERSION, suite_id: suiteId, kex_algorithm: suite.kex,
      signature_algorithm: suite.signature, kdf_algorithm: 'hkdf-sha256', cipher: 'aes-256-gcm',
      thread_id: threadId, sender_user_id: senderUid, recipient_user_id: recipientUid,
      sender_device_id: sender.deviceId, recipient_device_id: recipient.device_id,
      session_id: messageId, message_id: messageId, sender_bundle: sender.bundle,
    };
    // Fresh content key per message, wrapped for the receiver AND sender's history.
    const contentKey = randomBytes(32);
    const showLocalValues = isLocalWalkthroughActive(senderUid);
    const demoWraps = [];
    let kemMs = 0;
    let kdfWrapMs = 0;
    let kemCiphertextBytes = 0;
    let wrappedKeyBytes = 0;
    try {
      const keyWraps = [];
      onProgress?.('kem', 'active');
      for (const bundle of senderUid === recipientUid ? [recipient] : [sender.bundle, recipient]) {
        const kemStart = performance.now();
        const encapsulated = await suite.encapsulate(fromBase64(bundle.encryption_public_key_b64));
        kemMs += performance.now() - kemStart;
        kemCiphertextBytes += encapsulated.cipherText.length;
        const wrap = { user_id: bundle.user_id, device_id: bundle.device_id, kem_ciphertext_b64: toBase64(encapsulated.cipherText) };
        const context = encodeObject({ ...core, ...wrap });
        onProgress?.('kdf', 'active');
        const wrapStart = performance.now();
        const wrappingKey = await deriveWrappingKey(encapsulated.sharedSecret, context);
        try {
          const sealed = await seal(wrappingKey, contentKey, context);
          kdfWrapMs += performance.now() - wrapStart;
          wrappedKeyBytes += sealed.ciphertext.length;
          keyWraps.push({ ...wrap, nonce_b64: toBase64(sealed.nonce), wrapped_key_b64: toBase64(sealed.ciphertext) });
          if (showLocalValues) demoWraps.push({
            userId: bundle.user_id, sharedSecret_b64: toBase64(encapsulated.sharedSecret),
            wrappingKey_b64: toBase64(wrappingKey), kemCiphertext_b64: toBase64(encapsulated.cipherText),
            wrapNonce_b64: toBase64(sealed.nonce), wrappedKey_b64: toBase64(sealed.ciphertext),
          });
        } finally { encapsulated.sharedSecret.fill(0); wrappingKey.fill(0); }
      }
      onProgress?.('kem', 'done', null, { durationMs: kemMs, metrics: { kemCiphertextBytes, wrapCount: keyWraps.length } });
      onProgress?.('kdf', 'done', null, { durationMs: kdfWrapMs, metrics: { wrappedKeyBytes, wrapCount: keyWraps.length } });
      const envelope = { ...core, key_wraps: keyWraps };
      const aad = encodeObject(header(envelope));
      onProgress?.('aes', 'active');
      const plaintextBytes = utf8(plaintext);
      const aesStart = performance.now();
      const sealed = await seal(contentKey, plaintextBytes, aad);
      onProgress?.('aes', 'done', null, { durationMs: performance.now() - aesStart,
        metrics: { plaintextBytes: plaintextBytes.length, ciphertextBytes: sealed.ciphertext.length, nonceBytes: sealed.nonce.length } });
      Object.assign(envelope, { aad_b64: toBase64(aad), nonce_b64: toBase64(sealed.nonce), ciphertext_b64: toBase64(sealed.ciphertext), type: 'e2ee' });
      onProgress?.('dsa', 'active');
      const dsaStart = performance.now();
      const signature = await suite.sign(signedMessage(envelope), sender.signing.secretKey);
      envelope.signature_b64 = toBase64(signature);
      onProgress?.('dsa', 'done', null, { durationMs: performance.now() - dsaStart,
        metrics: { signatureBytes: signature.length } });
      await checkTrust(senderUid, recipient, true);
      if (showLocalValues) recordLocalWalkthrough(senderUid, {
        direction: 'send', messageId, senderUid, recipientUid,
        contentKey_b64: toBase64(contentKey), wraps: demoWraps,
        messageNonce_b64: envelope.nonce_b64, ciphertext_b64: envelope.ciphertext_b64,
        signature_b64: envelope.signature_b64,
      });
      return envelope;
    } finally { contentKey.fill(0); }
  }

  async function decrypt({ threadId, payload, userId, senderUid, recipientUid, onProgress }) {
    validateEnvelopeStructure(payload);
    const suite = getSuite(payload.suite_id);
    const mismatches = [];
    if (payload.thread_id !== threadId) mismatches.push('thread');
    if (payload.sender_user_id !== senderUid) mismatches.push('sender');
    if (payload.recipient_user_id !== recipientUid) mismatches.push('recipient');
    if (![senderUid, recipientUid].includes(userId)) mismatches.push('viewer');
    if (payload.kex_algorithm !== suite.kex) mismatches.push('key-exchange algorithm');
    if (payload.signature_algorithm !== suite.signature) mismatches.push('signature algorithm');
    if (payload.kdf_algorithm !== 'hkdf-sha256') mismatches.push('KDF');
    if (payload.cipher !== 'aes-256-gcm') mismatches.push('cipher');
    if (payload.session_id !== payload.message_id) mismatches.push('message identifier');
    if (mismatches.length) throw cryptoError('context_mismatch', 'Encrypted message does not match this conversation and participant.');
    const senderBundle = payload.sender_bundle;
    await validateBundle(senderBundle, senderUid, suite.id);
    if (senderBundle.device_id !== payload.sender_device_id) throw cryptoError('sender_device_mismatch', 'Sender device does not match the signed identity.');
    await checkTrust(userId, senderBundle);
    if (payload.aad_b64 !== toBase64(encodeObject(header(payload)))) throw cryptoError('authenticated_metadata_mismatch', 'Authenticated message metadata was modified.');
    onProgress?.('dsa', 'active');
    const dsaStart = performance.now();
    try {
      if (!await suite.verify(fromBase64(payload.signature_b64), signedMessage(payload), fromBase64(senderBundle.signing_public_key_b64))) {
        throw cryptoError('message_signature_invalid', 'Message signature verification failed.');
      }
    } catch (error) {
      if (error?.code) throw error;
      throw cryptoError('message_signature_invalid', 'Message signature verification failed.');
    }
    onProgress?.('dsa', 'done', null, { durationMs: performance.now() - dsaStart,
      metrics: { signatureBytes: fromBase64(payload.signature_b64).length } });
    const identity = await store.get(identitySlot(userId, suite.id));
    if (!identity) throw cryptoError('local_identity_missing', 'Message keys are not available in this browser.');
    if (userId === senderUid && canonical(senderBundle) !== canonical(identity.bundle)) throw cryptoError('local_identity_mismatch', 'Local signing identity does not match this message.');
    const expectedDevice = userId === senderUid ? payload.sender_device_id : payload.recipient_device_id;
    const wrap = payload.key_wraps.find((entry) => entry.user_id === userId && entry.device_id === identity.deviceId);
    if (!wrap || identity.deviceId !== expectedDevice) throw cryptoError('recipient_device_mismatch', 'Message belongs to another device.');
    const context = encodeObject({ ...coreHeader(payload), user_id: wrap.user_id, device_id: wrap.device_id, kem_ciphertext_b64: wrap.kem_ciphertext_b64 });
    onProgress?.('kem', 'active');
    const kemStart = performance.now();
    let secret;
    try { secret = await suite.decapsulate(fromBase64(wrap.kem_ciphertext_b64), identity.encryption.secretKey); }
    catch { throw cryptoError('kem_decapsulation_failed', 'Message key agreement failed.'); }
    onProgress?.('kem', 'done', null, { durationMs: performance.now() - kemStart,
      metrics: { kemCiphertextBytes: fromBase64(wrap.kem_ciphertext_b64).length } });
    onProgress?.('kdf', 'active');
    const kdfStart = performance.now();
    let wrappingKey;
    try { wrappingKey = await deriveWrappingKey(secret, context); }
    catch { secret.fill(0); throw cryptoError('key_derivation_failed', 'Message key derivation failed.'); }
    onProgress?.('kdf', 'done', null, { durationMs: performance.now() - kdfStart });
    let contentKey;
    try {
      onProgress?.('aes', 'active');
      const aesStart = performance.now();
      try { contentKey = await open(wrappingKey, fromBase64(wrap.wrapped_key_b64), fromBase64(wrap.nonce_b64), context); }
      catch { throw cryptoError('content_key_authentication_failed', 'Message key authentication failed.'); }
      let bytes;
      try { bytes = await open(contentKey, fromBase64(payload.ciphertext_b64), fromBase64(payload.nonce_b64), fromBase64(payload.aad_b64)); }
      catch { throw cryptoError('ciphertext_authentication_failed', 'Message authentication failed.'); }
      onProgress?.('aes', 'done', null, { durationMs: performance.now() - aesStart,
        metrics: { plaintextBytes: bytes.length, ciphertextBytes: fromBase64(payload.ciphertext_b64).length,
          nonceBytes: fromBase64(payload.nonce_b64).length } });
      await checkTrust(userId, senderBundle, true);
      if (isLocalWalkthroughActive(userId)) recordLocalWalkthrough(userId, {
        direction: 'receive', messageId: payload.message_id, senderUid, recipientUid,
        contentKey_b64: toBase64(contentKey),
        wraps: [{ userId, sharedSecret_b64: toBase64(secret), wrappingKey_b64: toBase64(wrappingKey),
          kemCiphertext_b64: wrap.kem_ciphertext_b64, wrapNonce_b64: wrap.nonce_b64,
          wrappedKey_b64: wrap.wrapped_key_b64 }],
        messageNonce_b64: payload.nonce_b64, ciphertext_b64: payload.ciphertext_b64,
        signature_b64: payload.signature_b64,
      });
      return decodeUtf8(bytes);
    } finally { secret.fill(0); wrappingKey.fill(0); contentKey?.fill(0); }
  }

  async function safetyNumber(userId, peerId, suiteId) {
    const identity = await ensureIdentity(userId, suiteId);
    const peer = peerId === userId ? identity.bundle : await apiRequest(`/api/keys/v2/bundle/${encodeURIComponent(peerId)}/${suiteId}`);
    await validateBundle(peer, peerId, suiteId);
    const fingerprints = await Promise.all([identity.bundle, peer].map((bundle) => fingerprint(unsignedBundle(bundle))));
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(canonical(fingerprints.sort()))));
    return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('').match(/.{1,4}/g).join(' ');
  }

  async function trustContact(userId, peerId, suiteId, verifiedNumber) {
    const peer = await apiRequest(`/api/keys/v2/bundle/${encodeURIComponent(peerId)}/${suiteId}`);
    await validateBundle(peer, peerId, suiteId);
    // Compare the exact fetched key pair to the number the user verified.
    const identity = await ensureIdentity(userId, suiteId);
    const fingerprints = await Promise.all([identity.bundle, peer].map((bundle) => fingerprint(unsignedBundle(bundle))));
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(canonical(fingerprints.sort()))));
    const number = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('').match(/.{1,4}/g).join(' ');
    if (number !== verifiedNumber) throw new Error('Identity changed during verification. Compare safety numbers again.');
    const key = pinSlot(userId, peerId, suiteId);
    const stored = await store.get(key);
    const trusted = Array.isArray(stored) ? stored : (stored ? [stored] : []);
    const current = await fingerprint(unsignedBundle(peer));
    if (!trusted.includes(current)) await store.set(key, [...trusted, current]);
  }
  return { register, encrypt, decrypt, safetyNumber, trustContact };
}
