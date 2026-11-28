import { scryptAsync } from '@noble/hashes/scrypt.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';

// IndexedDB is persistence, not protection from malicious same-origin scripts.
// The 32 MiB scrypt profile below is a portability/performance choice, not a
// substitute for a high-entropy vault password or protection while unlocked.
const DB_NAME = 'quantx-crypto-v2';
const DB_VERSION = 1;
const VAULT_FORMAT = 'quantx-private-vault';
const BACKUP_FORMAT = 'quantx-pqc-vault-backup';
const VAULT_VERSION = 1;
const KDF = Object.freeze({ name: 'scrypt', N: 2 ** 15, r: 8, p: 1, dkLen: 32 });
const META_PREFIX = '__quantx_vault_meta__:';
const RECORD_PREFIX = '__quantx_vault_record__:';
const CHECK_TEXT = 'quantx-private-vault-check-v1';
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

function ownerFor(key) {
  const parts = String(key).split(':');
  if (parts[0] === 'identity' && parts.length >= 3) return parts[1];
  if (parts[0] === 'trust' && parts.length >= 4) return parts[1];
  return null;
}

function serialize(value) {
  const json = JSON.stringify(value, (_key, item) => {
    if (item instanceof Uint8Array) return { __quantxVaultBytes: Array.from(item) };
    if (item instanceof ArrayBuffer) return { __quantxVaultBytes: Array.from(new Uint8Array(item)) };
    return item;
  });
  return textEncoder.encode(json);
}

function deserialize(bytes) {
  return JSON.parse(textDecoder.decode(bytes), (_key, item) => {
    if (item && Array.isArray(item.__quantxVaultBytes)) return new Uint8Array(item.__quantxVaultBytes);
    return item;
  });
}

function backupJson(value) {
  return JSON.stringify(value, (_key, item) => {
    if (item instanceof Uint8Array) return { __quantxVaultBytes: Array.from(item) };
    return item;
  });
}

function parseBackup(value) {
  const parsed = typeof value === 'string' ? JSON.parse(value) : value;
  const restore = (_key, item) => item && Array.isArray(item.__quantxVaultBytes)
    ? new Uint8Array(item.__quantxVaultBytes)
    : item;
  // Apply the same narrow byte wrapper when callers pass an object produced by
  // JSON.parse themselves, so both SDK entry points behave identically.
  return typeof value === 'string' ? JSON.parse(value, restore) : JSON.parse(JSON.stringify(parsed), restore);
}

function randomBytes(length) {
  const output = new Uint8Array(length);
  globalThis.crypto.getRandomValues(output);
  return output;
}

function aad(owner, slot) {
  return textEncoder.encode(`quantx-private-vault:v${VAULT_VERSION}:${owner}:${slot}`);
}

async function deriveAesKey(password, salt) {
  if (typeof password !== 'string' || password.length === 0) throw new Error('Enter the vault password');
  const raw = await scryptAsync(utf8ToBytes(password), salt, KDF);
  try {
    return await globalThis.crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  } finally {
    raw.fill(0);
  }
}

async function encrypt(key, owner, slot, bytes) {
  const nonce = randomBytes(12);
  const ciphertext = new Uint8Array(await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce, additionalData: aad(owner, slot), tagLength: 128 }, key, bytes,
  ));
  return { __quantxVaultRecord: VAULT_VERSION, nonce, ciphertext };
}

async function decrypt(key, owner, slot, record) {
  if (!record || record.__quantxVaultRecord !== VAULT_VERSION
    || !(record.nonce instanceof Uint8Array) || record.nonce.byteLength !== 12
    || !(record.ciphertext instanceof Uint8Array) || record.ciphertext.byteLength < 16) {
    throw new Error('Vault record is malformed or unsupported');
  }
  try {
    return new Uint8Array(await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: record.nonce, additionalData: aad(owner, slot), tagLength: 128 },
      key,
      record.ciphertext,
    ));
  } catch {
    throw new Error('Vault password is incorrect or the encrypted vault is damaged');
  }
}

function equalBytes(left, right) {
  if (left.byteLength !== right.byteLength) return false;
  let difference = 0;
  for (let index = 0; index < left.byteLength; index += 1) difference |= left[index] ^ right[index];
  return difference === 0;
}

export function createIdentityStore({ databaseName = DB_NAME } = {}) {
  let database;
  const unlockedKeys = new Map();
  const connect = () => {
    if (!database) database = new Promise((resolve, reject) => {
      const request = indexedDB.open(databaseName, DB_VERSION);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains('secrets')) request.result.createObjectStore('secrets');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Close other QuantX tabs to update local key storage'));
    });
    return database;
  };

  const read = async (key) => {
    const db = await connect();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('secrets');
      const request = tx.objectStore('secrets').get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  };

  const readAll = async () => {
    const db = await connect();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('secrets');
      const store = tx.objectStore('secrets');
      let keys;
      let values;
      const keyRequest = store.getAllKeys();
      const valueRequest = store.getAll();
      keyRequest.onsuccess = () => { keys = keyRequest.result; };
      valueRequest.onsuccess = () => { values = valueRequest.result; };
      tx.oncomplete = () => resolve(keys.map((key, index) => [key, values[index]]));
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Identity storage read aborted'));
    });
  };

  const writeBatch = async ({ puts = [], deletes = [], expected = [], guardEmptyOwner = null }) => {
    const db = await connect();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('secrets', 'readwrite');
      const store = tx.objectStore('secrets');
      for (const [key, expectedValue] of expected) {
        const request = store.get(key);
        request.onsuccess = () => {
          if (JSON.stringify(request.result) !== JSON.stringify(expectedValue)) {
            try { tx.abort(); } catch {}
          }
        };
      }
      if (guardEmptyOwner) {
        const request = store.getAllKeys();
        request.onsuccess = () => {
          if (request.result.some((key) => ownerFor(key) === guardEmptyOwner)) {
            try { tx.abort(); } catch {}
          }
        };
      }
      for (const [key, value] of puts) store.put(value, key);
      for (const key of deletes) store.delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Identity storage changed during vault operation'));
    });
  };

  const getMetadataKey = (owner) => `${META_PREFIX}${owner}`;
  const currentKey = (owner) => {
    const key = unlockedKeys.get(owner);
    if (!key) throw new Error('Vault is locked. Unlock it to use this identity.');
    return key;
  };

  async function buildMetadata(owner, key, salt) {
    return {
      format: VAULT_FORMAT,
      version: VAULT_VERSION,
      owner,
      kdf: KDF,
      cipher: 'AES-256-GCM',
      salt,
      check: await encrypt(key, owner, '__vault_check__', textEncoder.encode(CHECK_TEXT)),
    };
  }

  async function unlock(owner, password) {
    if (!owner || typeof owner !== 'string') throw new Error('A valid account ID is required to unlock this vault');
    if (unlockedKeys.has(owner)) return { migrated: false, version: VAULT_VERSION };

    const metaKey = getMetadataKey(owner);
    const metadata = await read(metaKey);
    if (metadata) {
      if (metadata.format !== VAULT_FORMAT || metadata.version !== VAULT_VERSION || metadata.owner !== owner
        || metadata.cipher !== 'AES-256-GCM' || JSON.stringify(metadata.kdf) !== JSON.stringify(KDF)
        || !(metadata.salt instanceof Uint8Array) || metadata.salt.byteLength !== 16) {
        throw new Error('Vault metadata is unsupported or damaged. Restore an encrypted backup.');
      }
      const key = await deriveAesKey(password, metadata.salt);
      const check = await decrypt(key, owner, '__vault_check__', metadata.check);
      if (textDecoder.decode(check) !== CHECK_TEXT) throw new Error('Vault password is incorrect or the encrypted vault is damaged');
      unlockedKeys.set(owner, key);
      return { migrated: false, version: VAULT_VERSION };
    }

    // One-time safe migration from the legacy plaintext IndexedDB format. Only
    // records belonging to this account are rewritten; other accounts remain
    // untouched until they unlock their own vault.
    const allRecords = await readAll();
    const legacy = allRecords.filter(([key]) => ownerFor(key) === owner);
    if (legacy.some(([, value]) => value?.__quantxVaultRecord)) {
      throw new Error('Encrypted records exist without vault metadata. Restore an encrypted backup.');
    }
    const salt = randomBytes(16);
    const key = await deriveAesKey(password, salt);
    const migrated = [];
    for (const [slot, value] of legacy) {
      migrated.push([slot, await encrypt(key, owner, slot, serialize(value))]);
    }
    const newMetadata = await buildMetadata(owner, key, salt);
    try {
      await writeBatch({
        puts: [...migrated, [metaKey, newMetadata]],
        expected: legacy,
      });
    } catch (error) {
      throw new Error(`Could not migrate the existing identity store safely: ${error.message}`);
    }
    unlockedKeys.set(owner, key);
    return { migrated: legacy.length > 0, version: VAULT_VERSION };
  }

  async function get(key) {
    const owner = ownerFor(key);
    if (!owner) throw new Error('Unsupported private identity storage key');
    const stored = await read(key);
    if (stored === undefined) return undefined;
    return deserialize(await decrypt(currentKey(owner), owner, key, stored));
  }

  async function set(key, value) {
    const owner = ownerFor(key);
    if (!owner) throw new Error('Unsupported private identity storage key');
    const encrypted = await encrypt(currentKey(owner), owner, key, serialize(value));
    await writeBatch({ puts: [[key, encrypted]] });
  }

  async function deleteRecord(key) {
    const owner = ownerFor(key);
    if (!owner) throw new Error('Unsupported private identity storage key');
    currentKey(owner);
    await writeBatch({ deletes: [key] });
  }

  async function exportEncryptedBackup(owner) {
    currentKey(owner);
    const metadata = await read(getMetadataKey(owner));
    const records = (await readAll()).filter(([slot]) => ownerFor(slot) === owner);
    return backupJson({ format: BACKUP_FORMAT, version: VAULT_VERSION, owner, metadata, records });
  }

  async function hasIdentity(owner) {
    return (await read(`identity:${owner}:pqc`)) !== undefined;
  }

  async function importEncryptedBackup(owner, backup, password) {
    const value = parseBackup(backup);
    if (value?.format !== BACKUP_FORMAT || value.version !== VAULT_VERSION || value.owner !== owner
      || !Array.isArray(value.records) || value.metadata?.owner !== owner) {
      throw new Error('Backup does not match this account or has an unsupported format');
    }
    const metadata = value.metadata;
    if (metadata.format !== VAULT_FORMAT || metadata.version !== VAULT_VERSION
      || metadata.cipher !== 'AES-256-GCM' || JSON.stringify(metadata.kdf) !== JSON.stringify(KDF)
      || !(metadata.salt instanceof Uint8Array) || metadata.salt.byteLength !== 16) {
      throw new Error('Backup vault metadata is invalid');
    }
    const key = await deriveAesKey(password, metadata.salt);
    const check = await decrypt(key, owner, '__vault_check__', metadata.check);
    if (textDecoder.decode(check) !== CHECK_TEXT) throw new Error('Backup password is incorrect or backup is damaged');
    const puts = [];
    for (const [slot, record] of value.records) {
      if (typeof slot !== 'string' || ownerFor(slot) !== owner) throw new Error('Backup contains a record for a different account');
      await decrypt(key, owner, slot, record);
      puts.push([slot, record]);
    }
    const existing = (await readAll()).filter(([slot]) => ownerFor(slot) === owner);
    const activeKey = unlockedKeys.get(owner);
    if (activeKey) {
      const existingBySlot = new Map(existing);
      const merged = [];
      for (const [slot, record] of puts) {
        const backupPlaintext = await decrypt(key, owner, slot, record);
        const current = existingBySlot.get(slot);
        if (current !== undefined) {
          const currentPlaintext = await decrypt(activeKey, owner, slot, current);
          if (!equalBytes(currentPlaintext, backupPlaintext)) {
            throw new Error(`Backup identity conflicts with an existing key record (${slot.split(':')[0]})`);
          }
          continue;
        }
        merged.push([slot, await encrypt(activeKey, owner, slot, backupPlaintext)]);
      }
      if (merged.length) await writeBatch({ puts: merged });
      return { imported: merged.length, version: VAULT_VERSION };
    }
    if (existing.length || await read(getMetadataKey(owner))) {
      throw new Error('Unlock this account vault before importing a backup so existing keys can be preserved');
    }
    await writeBatch({
      puts: [...puts, [getMetadataKey(owner), metadata]],
      expected: [[getMetadataKey(owner), undefined]],
      guardEmptyOwner: owner,
    });
    unlockedKeys.set(owner, key);
    return { imported: puts.length, version: VAULT_VERSION };
  }

  return {
    get,
    set,
    delete: deleteRecord,
    async unlock(owner, password) { return unlock(owner, password); },
    lock(owner) { unlockedKeys.delete(owner); },
    isUnlocked(owner) { return unlockedKeys.has(owner); },
    hasIdentity,
    exportEncryptedBackup,
    async importEncryptedBackup(owner, backup, password) {
      const input = typeof backup === 'string' ? backup : backup?.data;
      const passphrase = typeof backup === 'string' ? password : (backup?.password || password);
      if (!input || typeof passphrase !== 'string') throw new Error('Encrypted backup data and password are required');
      return importEncryptedBackup(owner, input, passphrase);
    },
  };
}
