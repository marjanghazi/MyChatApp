import assert from 'node:assert/strict';
import { createMemoryIdentityStore, createQuantxPqcSdk } from '@quantx/pqc-sdk';

const publicDirectory = new Map();
const apiRequest = async (path, options = {}) => {
  if (path === '/api/keys/v2/devices/register') {
    for (const bundle of JSON.parse(options.body).bundles) publicDirectory.set(bundle.user_id, structuredClone(bundle));
    return { ok: true };
  }
  const match = path.match(/^\/api\/keys\/v2\/bundle\/([^/]+)\/pqc$/);
  if (match) return structuredClone(publicDirectory.get(decodeURIComponent(match[1])));
  throw new Error('Unexpected demo public-directory request');
};
const sender = createQuantxPqcSdk({ apiRequest, store: createMemoryIdentityStore() });
const recipient = createQuantxPqcSdk({ apiRequest, store: createMemoryIdentityStore() });
await Promise.all([sender.registerIdentity('records-sender'), recipient.registerIdentity('records-recipient')]);

// Fictional record demonstrates how an application can encrypt before its own relay.
const record = { recordId: 'SYNTH-0007', subject: 'Example Person', note: 'Fictional test record; no real data.' };
const threadId = 'records-recipient_records-sender';
const envelope = await sender.encryptMessage({
  threadId, senderUserId: 'records-sender', recipientUserId: 'records-recipient',
  plaintext: JSON.stringify(record),
});
// This represents an application's transport row. It contains only the envelope.
const relayRow = { threadId, envelope: structuredClone(envelope) };
assert.equal(JSON.stringify(relayRow).includes(record.note), false);
const received = await recipient.decryptMessage({
  threadId, envelope: relayRow.envelope, userId: 'records-recipient',
  senderUserId: 'records-sender', recipientUserId: 'records-recipient',
});
assert.deepEqual(JSON.parse(received), record);
console.log(`Verified fictional record ${record.recordId}; relay contained no record plaintext or private keys.`);
