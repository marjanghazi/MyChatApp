import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createIdentityStore } from '../src/storage/identityStore.js';
import { installFakeIndexedDb } from './fakeIndexedDb.js';

if (!globalThis.crypto) globalThis.crypto = webcrypto;
const databases = installFakeIndexedDb();

function seedLegacy(databaseName, entries) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('secrets');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const tx = request.result.transaction('secrets', 'readwrite');
      for (const [key, value] of entries) tx.objectStore('secrets').put(value, key);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    };
  });
}

function inspect(databaseName) {
  const db = databases.get(databaseName);
  return db ? [...db.stores.get('secrets').entries()] : [];
}

const owner = 'test-user-0001';
const password = 'synthetic-vault-password';
const identity = {
  version: 1,
  kemSecretKey: new Uint8Array([0, 1, 2, 253, 254, 255]),
  signatureSecretKey: new Uint8Array([9, 8, 7, 6]),
};

await seedLegacy('quantx-vault-migration-test', [
  [`identity:${owner}:pqc`, identity],
  ['identity:other-user:pqc', { kemSecretKey: new Uint8Array([42]) }],
]);
const migrated = createIdentityStore({ databaseName: 'quantx-vault-migration-test' });
assert.deepEqual(await migrated.unlock(owner, password), { migrated: true, version: 1 });
assert.deepEqual(await migrated.get(`identity:${owner}:pqc`), identity);
const migratedRows = inspect('quantx-vault-migration-test');
const encryptedIdentity = migratedRows.find(([key]) => key === `identity:${owner}:pqc`)?.[1];
assert.equal(encryptedIdentity.__quantxVaultRecord, 1, 'migration should replace plaintext with authenticated ciphertext');
assert.deepEqual(encryptedIdentity.nonce instanceof Uint8Array, true);
assert.deepEqual(migratedRows.find(([key]) => key === 'identity:other-user:pqc')?.[1], {
  kemSecretKey: new Uint8Array([42]),
}, 'migration must leave other accounts untouched');

migrated.lock(owner);
assert.equal(migrated.isUnlocked(owner), false);
await assert.rejects(() => migrated.get(`identity:${owner}:pqc`), /Vault is locked/);
await assert.rejects(() => migrated.unlock(owner, 'wrong-password'), /incorrect|damaged/i);
await migrated.unlock(owner, password);

const backup = await migrated.exportEncryptedBackup(owner);
assert.equal(JSON.parse(backup).format, 'quantx-pqc-vault-backup');
assert.equal(backup.includes('kemSecretKey'), false, 'backup must not contain plaintext key names or values');
assert.deepEqual(await migrated.importEncryptedBackup(owner, backup, password), { imported: 0, version: 1 },
  'restoring an identical backup should preserve the existing identity without replacing it');
const restored = createIdentityStore({ databaseName: 'quantx-vault-restore-test' });
assert.deepEqual(await restored.importEncryptedBackup(owner, backup, password), { imported: 1, version: 1 });
assert.deepEqual(await restored.get(`identity:${owner}:pqc`), identity);

const alternate = createIdentityStore({ databaseName: 'quantx-vault-conflict-test' });
await alternate.unlock(owner, 'alternate-vault-password');
await alternate.set(`identity:${owner}:pqc`, { kemSecretKey: new Uint8Array([99]), signatureSecretKey: new Uint8Array([88]) });
const conflictingBackup = await alternate.exportEncryptedBackup(owner);
await assert.rejects(() => migrated.importEncryptedBackup(owner, conflictingBackup, 'alternate-vault-password'), /conflicts with an existing key/i,
  'backup import must never silently replace an established identity');

const wrongPassRestore = createIdentityStore({ databaseName: 'quantx-vault-wrong-pass-test' });
await assert.rejects(() => wrongPassRestore.importEncryptedBackup(owner, backup, 'wrong-password'), /incorrect|damaged/i);
assert.equal(inspect('quantx-vault-wrong-pass-test')[0], undefined,
  'failed import must leave no partial storage behind');

const tamperedBackup = JSON.parse(backup);
const record = tamperedBackup.records[0][1];
record.ciphertext.__quantxVaultBytes[0] ^= 1;
const tamperedImport = createIdentityStore({ databaseName: 'quantx-vault-tamper-test' });
await assert.rejects(() => tamperedImport.importEncryptedBackup(owner, JSON.stringify(tamperedBackup), password), /incorrect|damaged/i);
assert.equal(inspect('quantx-vault-tamper-test')[0], undefined,
  'tampered backup import must leave no partial storage behind');

console.log('PASS: legacy identity migration, per-account isolation, locked reads, wrong-password rejection, encrypted backup/restore, and tamper rejection');
