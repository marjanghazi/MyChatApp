// QuantX application facade for the independently installable PQC SDK.
import { createIdentityStore, createQuantxPqcSdk } from '@quantx/pqc-sdk';
import { readAuthSession } from './sessionStore';

const store = createIdentityStore();
export async function readOwnLocalIdentity(userId) {
  let signedIn;
  signedIn = readAuthSession();
  if (!userId || signedIn?.uid !== userId) throw new Error('Sign in as this user to view keys stored in this browser');
  return store.get(`identity:${userId}:pqc`);
}
const engines = new WeakMap();
function engine(apiRequest) {
  if (!engines.has(apiRequest)) engines.set(apiRequest, createQuantxPqcSdk({ store, apiRequest }));
  return engines.get(apiRequest);
}
export const registerDeviceBundle = (apiRequest, userId, onProgress) => engine(apiRequest).registerIdentity(userId, onProgress);
export const unlockIdentityVault = (userId, password) => store.unlock(userId, password);
export const lockIdentityVault = (userId) => store.lock(userId);
export const isIdentityVaultUnlocked = (userId) => store.isUnlocked(userId);
export const hasStoredIdentity = (userId) => store.hasIdentity(userId);
export const exportIdentityVaultBackup = (userId) => store.exportEncryptedBackup(userId);
export const importIdentityVaultBackup = (userId, backup, password) => store.importEncryptedBackup(userId, backup, password);
export async function encryptMessageEnvelope(apiRequest, options) {
  // Authentication/session startup registers the signed PQC public bundle.
  // Re-uploading it before every message would add a network round trip.
  return engine(apiRequest).encryptMessage({
    threadId: options.threadId,
    senderUserId: options.senderUid,
    recipientUserId: options.recipientUid,
    plaintext: options.plaintext,
    onProgress: options.onProgress,
  });
}
export const decryptMessageEnvelope = (apiRequest, options) => engine(apiRequest).decryptMessage({
  threadId: options.threadId,
  envelope: options.payload,
  userId: options.userId,
  senderUserId: options.senderUid,
  recipientUserId: options.recipientUid,
  onProgress: options.onProgress,
});
export async function decryptEnvelopeWithParticipants(apiRequest, threadId, payload, recipientUid, senderUid, viewerUid, onProgress) {
  if (!payload?.ciphertext_b64) return null;
  const userId = viewerUid || readAuthSession()?.uid;
  return decryptMessageEnvelope(apiRequest, { threadId, payload, userId, senderUid, recipientUid, onProgress });
}
export async function tryDecryptEnvelopeWithParticipants(apiRequest, threadId, payload, recipientUid, senderUid, viewerUid) {
  if (!payload?.ciphertext_b64) return null;
  try {
    return await decryptEnvelopeWithParticipants(apiRequest, threadId, payload, recipientUid, senderUid, viewerUid);
  } catch { return null; }
}
export async function getSafetyNumber(peerUid) {
  const { apiRequest } = await import('./apiClient.js');
  const userId = readAuthSession()?.uid;
  if (!userId) return null;
  return engine(apiRequest).safetyNumber(userId, peerUid);
}

export async function trustContactIdentity(peerUid, verifiedNumber) {
  const { apiRequest } = await import('./apiClient.js');
  const userId = readAuthSession()?.uid;
  if (!userId) throw new Error('Sign in first');
  await engine(apiRequest).trustContactIdentity(userId, peerUid, verifiedNumber);
}
