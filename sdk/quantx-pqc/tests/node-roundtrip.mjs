import assert from 'node:assert/strict';
import { createQuantxPqcSdk, createMemoryIdentityStore } from '../src/index.js';

const registeredBundles = new Map();

function makeClient(userId) {
  const store = createMemoryIdentityStore();
  const apiRequest = async (path, options = {}) => {
    if (path === '/api/keys/v2/devices/register') {
      const { bundles } = JSON.parse(options.body);
      for (const bundle of bundles) registeredBundles.set(bundle.user_id, structuredClone(bundle));
      return { ok: true };
    }
    const match = path.match(/^\/api\/keys\/v2\/bundle\/([^/]+)\/pqc$/);
    if (match) {
      const bundle = registeredBundles.get(decodeURIComponent(match[1]));
      if (!bundle) throw new Error('Contact must sign in with the updated app');
      return structuredClone(bundle);
    }
    throw new Error(`Unexpected crypto API request for ${userId}`);
  };
  return createQuantxPqcSdk({ store, apiRequest });
}

async function testDirectRoundTrip() {
  registeredBundles.clear();
  const alice = makeClient('alice');
  const bob = makeClient('bob');
  await alice.registerIdentity('alice');
  await bob.registerIdentity('bob');

  const envelope = await alice.encryptMessage({
    threadId: 'alice_bob', senderUserId: 'alice', recipientUserId: 'bob',
    plaintext: JSON.stringify({ type: 'text', text: 'سلام 👋 QuantX 🔐' }),
  });
  const recipientPlaintext = await bob.decryptMessage({
    threadId: 'alice_bob', envelope: structuredClone(envelope), userId: 'bob', senderUserId: 'alice', recipientUserId: 'bob',
  });
  const senderHistory = await alice.decryptMessage({
    threadId: 'alice_bob', envelope: structuredClone(envelope), userId: 'alice', senderUserId: 'alice', recipientUserId: 'bob',
  });
  assert.equal(recipientPlaintext, JSON.stringify({ type: 'text', text: 'سلام 👋 QuantX 🔐' }));
  assert.equal(senderHistory, recipientPlaintext);

  const reverseEnvelope = await bob.encryptMessage({
    threadId: 'alice_bob', senderUserId: 'bob', recipientUserId: 'alice',
    plaintext: JSON.stringify({ type: 'text', text: 'Reply from Bob ✅' }),
  });
  assert.equal(await alice.decryptMessage({
    threadId: 'alice_bob', envelope: structuredClone(reverseEnvelope), userId: 'alice', senderUserId: 'bob', recipientUserId: 'alice',
  }), JSON.stringify({ type: 'text', text: 'Reply from Bob ✅' }));

  const modified = structuredClone(envelope);
  modified.signature_b64 = `${modified.signature_b64.slice(0, -4)}AAAA`;
  await assert.rejects(
    bob.decryptMessage({ threadId: 'alice_bob', envelope: modified, userId: 'bob', senderUserId: 'alice', recipientUserId: 'bob' }),
    (error) => error.code === 'message_signature_invalid',
  );
  await assert.rejects(
    bob.decryptMessage({ threadId: 'mallory_bob', envelope, userId: 'bob', senderUserId: 'alice', recipientUserId: 'bob' }),
    (error) => error.code === 'context_mismatch',
  );

  const priorSafetyNumber = await alice.safetyNumber('alice', 'bob');
  assert.equal(await bob.safetyNumber('bob', 'alice'), priorSafetyNumber,
    'both users should calculate the same order-independent safety number');
  const rotatedBob = makeClient('bob');
  await rotatedBob.registerIdentity('bob');
  const changedSafetyNumber = await alice.safetyNumber('alice', 'bob');
  assert.notEqual(changedSafetyNumber, priorSafetyNumber, 'a replacement public key must change the safety number');
  await assert.rejects(
    alice.encryptMessage({ threadId: 'alice_bob', senderUserId: 'alice', recipientUserId: 'bob', plaintext: 'must stop on key change' }),
    (error) => error.code === 'contact_identity_changed',
    'the sender must not silently accept a replaced public identity',
  );
  await assert.rejects(
    alice.trustContactIdentity('alice', 'bob', priorSafetyNumber),
    /Identity changed during verification/,
    'an outdated safety number must not authorize the replacement key',
  );
  await alice.trustContactIdentity('alice', 'bob', changedSafetyNumber);
  const afterVerification = await alice.encryptMessage({
    threadId: 'alice_bob', senderUserId: 'alice', recipientUserId: 'bob', plaintext: 'explicitly verified replacement',
  });
  assert.equal(afterVerification.sender_user_id, 'alice');
}

async function testAttachmentRoundTrip() {
  const source = new TextEncoder().encode('attachment: image bytes and unicode 🛰️');
  const sdk = makeClient('alice');
  const { ciphertext, descriptor } = await sdk.encryptAttachmentBytes(source);
  assert.deepEqual(await sdk.decryptAttachmentBytes(ciphertext, descriptor), source);
  const altered = ciphertext.slice();
  altered[0] ^= 1;
  await assert.rejects(sdk.decryptAttachmentBytes(altered, descriptor));
}

await testDirectRoundTrip();
console.log('PASS: two independent identities exchanged and decrypted signed Unicode messages and sender history');
await testAttachmentRoundTrip();
console.log('PASS: attachment encryption authenticated and rejected modified ciphertext');
