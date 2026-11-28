# QuantX PQC SDK

`@quantx/pqc-sdk@0.2.1` is an ESM package extracted from the QuantX browser messenger. It provides a browser-side message envelope implementation using ML-KEM-768, ML-DSA-65, HKDF-SHA256, and AES-256-GCM.

This is a research and development package. The combined protocol has not received an independent security audit. It is not FIPS validated and does not provide a ratchet, post-compromise recovery, multi-device key synchronization, or quantum-resistant voice/video transport.

The source/package does not declare a redistribution license. Confirm the project's licensing decision before redistributing it.

## Install

From the QuantX repository:

```sh
npm install ./sdk/artifacts/quantx-pqc-sdk-0.2.1.tgz
```

The package is ESM and supports Node.js 20.19+ and modern browsers with Web Crypto and IndexedDB. It depends on pinned `@noble/post-quantum` 0.6.1 and `@noble/hashes` 2.2.0 packages. A standalone project can also install the generated tarball with `npm install /path/to/quantx-pqc-sdk-0.2.1.tgz`.

## Quick start (executable Node.js example)

The public-bundle directory below is an in-memory test adapter. Replace it with an authenticated transport for real integrations, then verify contact safety numbers through an independent channel. Run this after installing the tarball in a separate Node.js project:

```js
import assert from 'node:assert/strict';
import { createMemoryIdentityStore, createQuantxPqcSdk } from '@quantx/pqc-sdk';

const directory = new Map();
function client() {
  const apiRequest = async (path, options = {}) => {
    if (path === '/api/keys/v2/devices/register') {
      for (const bundle of JSON.parse(options.body).bundles) {
        directory.set(bundle.user_id, structuredClone(bundle));
      }
      return { ok: true };
    }
    const match = path.match(/^\/api\/keys\/v2\/bundle\/([^/]+)\/pqc$/);
    if (match) return structuredClone(directory.get(decodeURIComponent(match[1])));
    throw new Error(`Unexpected registry path: ${path}`);
  };
  return createQuantxPqcSdk({ apiRequest, store: createMemoryIdentityStore() });
}

const alice = client();
const bob = client();
await alice.registerIdentity('alice');
await bob.registerIdentity('bob');
const envelope = await alice.encryptMessage({
  threadId: 'alice_bob', senderUserId: 'alice', recipientUserId: 'bob',
  plaintext: 'Hello from QuantX',
});
const plaintext = await bob.decryptMessage({
  threadId: 'alice_bob', envelope, userId: 'bob',
  senderUserId: 'alice', recipientUserId: 'bob',
});
assert.equal(plaintext, 'Hello from QuantX');
console.log(plaintext);
```

Save the snippet as `example.mjs` and run `node example.mjs`. The [packaged round-trip example](examples/node-roundtrip.mjs) also demonstrates both sender and recipient recovery. Production applications must reject unexpected public-key replacement; use `safetyNumber()` and `trustContactIdentity()` only after the users compare identities outside the untrusted directory.

## Attachments

Attachments use a fresh random AES-256-GCM key and return a descriptor that must be carried inside the encrypted message envelope. Upload only the returned ciphertext; do not send the descriptor, original filename, or plaintext metadata alongside the upload.

```js
import assert from 'node:assert/strict';
import { encryptAttachment, decryptAttachment } from '@quantx/pqc-sdk';

const original = new TextEncoder().encode('Synthetic document');
const { ciphertext, descriptor } = await encryptAttachment(original);
const recovered = await decryptAttachment(ciphertext, descriptor);
assert.deepEqual(recovered, original);
console.log('Encrypted attachment round trip passed');
```

Save as `attachment.mjs` and run `node attachment.mjs`. In a real chat, upload only `ciphertext`, place `descriptor` and the storage reference inside a signed encrypted message envelope, then decrypt the descriptor at the recipient before calling `decryptAttachmentBytes`. The [packaged document example](examples/encrypted-document.mjs) executes that full flow with two identities and synthetic bytes. The server cannot inspect encrypted attachment contents without breaking end-to-end encryption.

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

## Protocol and error boundaries

The package emits versioned signed direct-message envelopes and encrypted attachment descriptors. Both endpoints must use compatible suite and envelope versions; the relay is responsible for authenticated routing, membership checks, replay rejection, and durable storage. `decryptMessage()` checks recipient, thread context, signature, and AEAD authentication and throws with a stable `.code` category on protocol failures. Callers should treat failures as untrusted content and avoid showing raw exception details to users. See the [protocol specification](https://github.com/marjanghazi/MyChatApp/blob/main/docs/CRYPTOGRAPHIC_PROTOCOL.md) and [vector provenance](https://github.com/marjanghazi/MyChatApp/blob/main/docs/CRYPTOGRAPHIC_TEST_VECTORS.md).

## Release verification

From a fresh checkout, run `npm ci`, `npm run test:sdk`, `npm run benchmark --workspace @quantx/pqc-sdk`, and `sha256sum -c sdk/artifacts/SHA256SUMS.txt`. The tarball is unpublished and built from the package manifest. The checksum covers the canonical archive in `sdk/artifacts/`; the in-app portal serves a byte-identical copy. Independent installation requires npm access to the package's pinned dependencies or a trusted local cache. Selected vectors are test evidence, not formal algorithm certification or a review of the composed protocol.
