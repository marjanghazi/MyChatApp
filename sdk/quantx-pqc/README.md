# QuantX PQC SDK

`@quantx/pqc-sdk` is a small ESM package extracted from the QuantX browser messenger. It provides a browser-side message envelope implementation using ML-KEM-768, ML-DSA-65, HKDF-SHA256, and AES-256-GCM.

This is a research and development package. The combined protocol has not received an independent security audit. It is not FIPS validated and does not provide a ratchet, post-compromise recovery, multi-device key synchronization, or quantum-resistant voice/video transport.

The source/package does not declare a redistribution license. Confirm the project's licensing decision before redistributing it.

## Install

From the QuantX repository:

```sh
npm install ./sdk/artifacts/quantx-pqc-sdk-0.2.0.tgz
```

The package is ESM and supports Node.js 20.19+ and modern browsers with Web Crypto and IndexedDB. It depends on pinned `@noble/post-quantum` 0.6.1 and `@noble/hashes` 2.2.0 packages. A standalone project can also install the generated tarball with `npm install /path/to/quantx-pqc-sdk-0.2.0.tgz`.

## Quick start

Provide an authenticated transport for the public identity registry. The SDK calls the transport only for signed public bundles; it never uploads private keys.

```js
import { createQuantxPqcSdk } from '@quantx/pqc-sdk';

const sdk = createQuantxPqcSdk({
  apiRequest: async (path, options = {}) => {
    const response = await fetch(`https://chat.example${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
        ...options.headers,
      },
    });
    if (!response.ok) throw new Error(`PQC registry request failed (${response.status})`);
    return response.json();
  },
});

// In a browser this stores private identity material in IndexedDB.
await sdk.registerIdentity(currentUserId);

const envelope = await sdk.encryptMessage({
  threadId: 'alice_bob',
  senderUserId: currentUserId,
  recipientUserId: peerUserId,
  plaintext: JSON.stringify({ type: 'text', text: 'Hello 👋' }),
});

// Send `envelope` to your authenticated relay. The relay should store it
// unchanged and return it unchanged to authorized conversation members.
const plaintext = await sdk.decryptMessage({
  threadId: 'alice_bob',
  envelope,
  userId: currentUserId,
  senderUserId: senderId,
  recipientUserId: recipientId,
});
```

The first use of a peer bundle follows trust on first use. Applications that need stronger identity verification should display and compare `sdk.safetyNumber(userId, peerUserId)` through an independent trusted channel, then call `sdk.trustContactIdentity(userId, peerUserId, verifiedNumber)` after explicit user confirmation.

## Attachments

Attachments use a fresh random AES-256-GCM key and return a descriptor that must be carried inside the encrypted message envelope. Upload only the returned ciphertext; do not send the descriptor, original filename, or plaintext metadata alongside the upload.

```js
const bytes = new Uint8Array(await file.arrayBuffer());
const { ciphertext, descriptor } = await sdk.encryptAttachmentBytes(bytes);
const uploaded = await uploadAuthorizedCiphertext(ciphertext);
const envelope = await sdk.encryptMessage({
  threadId,
  senderUserId,
  recipientUserId,
  plaintext: JSON.stringify({ fileURL: uploaded.url, fileEncryption: descriptor }),
});
```

After decrypting the message locally, pass the downloaded bytes and descriptor to `sdk.decryptAttachmentBytes(ciphertext, descriptor)`. The server cannot inspect encrypted attachment contents without breaking end-to-end encryption.

## Storage

- `createIdentityStore()` uses IndexedDB database `quantx-crypto-v2` and exposes `unlock(userId, password)`, `lock(userId)`, `isUnlocked(userId)`, `hasIdentity(userId)`, `exportEncryptedBackup(userId)`, and `importEncryptedBackup(userId, backup, password)`.
- Private identity records are stored using a versioned AES-256-GCM vault with scrypt from pinned `@noble/hashes`. First unlock atomically migrates legacy plaintext records for that account. Unlock the vault before SDK operations that read or write identity material.
- Encrypted backups include the authenticated ciphertext and vault metadata. Import validates every record, merges matching data into an unlocked identity, and refuses to replace conflicting key records. Store backups offline and keep the vault password; there is no server reset for a lost vault password.
- The vault protects persisted bytes while locked. It does not protect against malicious same-origin scripts, browser extensions, or a compromised device while unlocked.
- Node.js defaults to an in-memory store. Supply your own `store` adapter if persistence is needed; protect that adapter's data and backups.
- For tests, examples, and ephemeral sessions, `createMemoryIdentityStore()` provides an in-memory adapter.
- Never place secrets in `apiRequest`, logs, URLs, analytics, or exception messages.

## API

| Method | Purpose |
| --- | --- |
| `registerIdentity(userId, onProgress?)` | Create/load a local identity and publish its signed public bundle. |
| `encryptMessage({ threadId, senderUserId, recipientUserId, plaintext, onProgress? })` | Create a signed protocol v2 envelope. |
| `decryptMessage({ threadId, envelope, userId, senderUserId, recipientUserId, onProgress? })` | Validate context/signature and decrypt locally. Errors expose stable `.code` categories. |
| `safetyNumber(userId, peerUserId)` | Return a comparison fingerprint string. |
| `trustContactIdentity(userId, peerUserId, verifiedNumber)` | Pin the current fetched peer bundle after external verification. |
| `encryptAttachmentBytes(bytes)` | Encrypt a byte array and return `{ ciphertext, descriptor }`. |
| `decryptAttachmentBytes(ciphertext, descriptor)` | Authenticate and decrypt attachment bytes. |
| `getIdentity(userId)` | Read the current browser/adapter identity record. |
| `createIdentityStore().unlock(userId, password)` | Derive the vault key and migrate the account's legacy local records on first unlock. |
| `createIdentityStore().lock(userId)` | Drop the in-memory wrapping key for this account. |
| `createIdentityStore().exportEncryptedBackup(userId)` | Export encrypted vault data as a JSON string. |
| `createIdentityStore().importEncryptedBackup(userId, backup, password)` | Validate and safely merge or restore encrypted vault data. |

`createQuantxPqcSdk` accepts `{ apiRequest, store?, suiteId? }`. Only the `pqc` suite is currently supported. `apiRequest(path, options)` must return parsed JSON or throw on non-2xx responses.

## Development

```sh
npm run test:sdk
npm run build --workspace frontend
npm run pack:sdk
```

Runnable examples from the repository root:

```sh
node sdk/quantx-pqc/examples/node-roundtrip.mjs
node sdk/quantx-pqc/examples/encrypted-document.mjs
node sdk/quantx-pqc/examples/synthetic-enterprise-record.mjs
```

The document example uses synthetic bytes and protects the descriptor inside an encrypted message. The fictional-record example shows a relay receiving only an envelope. Both use an in-memory public-key adapter; they demonstrate SDK usage rather than a production directory or enterprise deployment. The in-product browser portal at `/developers` runs two ephemeral identities and the actual SDK entirely in page memory without a backend request.

The Node integration check uses two isolated in-memory stores and a mock public-key registry. It is not a substitute for testing two real browser profiles through a running QuantX backend.
