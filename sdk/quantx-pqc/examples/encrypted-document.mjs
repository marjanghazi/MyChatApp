import assert from 'node:assert/strict';
import { createMemoryIdentityStore, createQuantxPqcSdk } from '@quantx/pqc-sdk';

const bundles = new Map();
const apiRequest = async (path, options = {}) => {
  if (path === '/api/keys/v2/devices/register') {
    for (const bundle of JSON.parse(options.body).bundles) bundles.set(bundle.user_id, structuredClone(bundle));
    return { ok: true };
  }
  const match = path.match(/^\/api\/keys\/v2\/bundle\/([^/]+)\/pqc$/);
  if (match) return structuredClone(bundles.get(decodeURIComponent(match[1])));
  throw new Error('Unexpected demo registry request');
};
const alice = createQuantxPqcSdk({ apiRequest, store: createMemoryIdentityStore() });
const bob = createQuantxPqcSdk({ apiRequest, store: createMemoryIdentityStore() });
await Promise.all([alice.registerIdentity('document-sender'), bob.registerIdentity('document-recipient')]);

// Synthetic bytes only; replace this with bytes read locally by your application.
const originalFile = new TextEncoder().encode('QuantX sample document. Synthetic data only.');
const { ciphertext, descriptor } = await alice.encryptAttachmentBytes(originalFile);
const threadId = 'document-recipient_document-sender';
const envelope = await alice.encryptMessage({
  threadId,
  senderUserId: 'document-sender',
  recipientUserId: 'document-recipient',
  plaintext: JSON.stringify({ filename: 'sample.txt', descriptor }),
});

// Simulate transferring only the signed envelope and encrypted file bytes.
const encryptedTransfer = { envelope: structuredClone(envelope), ciphertext: Uint8Array.from(ciphertext) };
assert.equal(JSON.stringify(encryptedTransfer).includes('Synthetic data only'), false);
const manifestText = await bob.decryptMessage({
  threadId, envelope: encryptedTransfer.envelope, userId: 'document-recipient',
  senderUserId: 'document-sender', recipientUserId: 'document-recipient',
});
const manifest = JSON.parse(manifestText);
const recovered = await bob.decryptAttachmentBytes(encryptedTransfer.ciphertext, manifest.descriptor);
assert.deepEqual(recovered, originalFile);
console.log(`Verified ${manifest.filename}: ${ciphertext.length} encrypted bytes; plaintext stayed in this process.`);
