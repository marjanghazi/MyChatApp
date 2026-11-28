import { createIdentityStore } from './storage/identityStore.js';
import { createMessageEncryption } from './protocol/messageEncryption.js';
import { encryptAttachment, decryptAttachment } from './protocol/attachmentEncryption.js';

export { getSuite, suites } from './suites.js';
export { toBase64, fromBase64 } from './primitives/encoding.js';
export { startLocalWalkthrough, clearLocalWalkthrough, isLocalWalkthroughActive, subscribeLocalWalkthrough } from './localWalkthrough.js';

export { createIdentityStore, encryptAttachment, decryptAttachment };

export function createMemoryIdentityStore() {
  const records = new Map();
  return {
    async get(key) { return records.get(key); },
    async set(key, value) { records.set(key, structuredClone(value)); },
    async delete(key) { records.delete(key); },
    async clear() { records.clear(); },
  };
}

/**
 * Create a QuantX post-quantum client.
 *
 * `apiRequest` is a caller-supplied authenticated transport for the public key
 * registry. Private identity records remain in `store` and are never sent to
 * that transport.
 */
export function createQuantxPqcSdk({ apiRequest, store, suiteId = 'pqc' } = {}) {
  if (typeof apiRequest !== 'function') throw new TypeError('apiRequest must be a function');
  const identityStore = store || (typeof indexedDB !== 'undefined' ? createIdentityStore() : createMemoryIdentityStore());
  const engine = createMessageEncryption({ store: identityStore, apiRequest });
  return Object.freeze({
    suiteId,
    registerIdentity(userId, onProgress) {
      if (suiteId !== 'pqc') throw new Error(`Unsupported suite: ${suiteId}`);
      return engine.register(userId, onProgress);
    },
    encryptMessage({ threadId, senderUserId, recipientUserId, plaintext, onProgress }) {
      return engine.encrypt({ threadId, senderUid: senderUserId, recipientUid: recipientUserId, plaintext, suiteId, onProgress });
    },
    decryptMessage({ threadId, envelope, userId, senderUserId, recipientUserId, onProgress }) {
      return engine.decrypt({ threadId, payload: envelope, userId, senderUid: senderUserId, recipientUid: recipientUserId, onProgress });
    },
    safetyNumber(userId, peerUserId) {
      return engine.safetyNumber(userId, peerUserId, suiteId);
    },
    trustContactIdentity(userId, peerUserId, verifiedNumber) {
      return engine.trustContact(userId, peerUserId, suiteId, verifiedNumber);
    },
    encryptAttachmentBytes(bytes) { return encryptAttachment(bytes); },
    decryptAttachmentBytes(ciphertext, descriptor) { return decryptAttachment(ciphertext, descriptor); },
    getIdentity(userId) { return identityStore.get(`identity:${userId}:${suiteId}`); },
  });
}
