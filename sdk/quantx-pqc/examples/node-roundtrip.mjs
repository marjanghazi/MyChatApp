import assert from 'node:assert/strict';
import { createMemoryIdentityStore, createQuantxPqcSdk } from '@quantx/pqc-sdk';

const publicBundles = new Map();

function makeClient(userId) {
  const apiRequest = async (path, options = {}) => {
    if (path === '/api/keys/v2/devices/register') {
      const { bundles } = JSON.parse(options.body);
      for (const bundle of bundles) publicBundles.set(bundle.user_id, structuredClone(bundle));
      return { ok: true };
    }
    const match = path.match(/^\/api\/keys\/v2\/bundle\/([^/]+)\/pqc$/);
    if (match) return structuredClone(publicBundles.get(decodeURIComponent(match[1])));
    throw new Error(`Unexpected request from ${userId}`);
  };
  return createQuantxPqcSdk({ apiRequest, store: createMemoryIdentityStore() });
}

const alice = makeClient('alice');
const bob = makeClient('bob');
await alice.registerIdentity('alice');
await bob.registerIdentity('bob');

const envelope = await alice.encryptMessage({
  threadId: 'alice_bob',
  senderUserId: 'alice',
  recipientUserId: 'bob',
  plaintext: JSON.stringify({ type: 'text', text: 'Hello from the QuantX SDK 👋' }),
});

const forBob = await bob.decryptMessage({
  threadId: 'alice_bob', envelope, userId: 'bob', senderUserId: 'alice', recipientUserId: 'bob',
});
const forAlice = await alice.decryptMessage({
  threadId: 'alice_bob', envelope, userId: 'alice', senderUserId: 'alice', recipientUserId: 'bob',
});
assert.equal(forBob, forAlice);
console.log(JSON.parse(forBob).text);
console.log(`Verified signed envelope (${Buffer.byteLength(JSON.stringify(envelope))} JSON bytes)`);
