# Key and session management

## Private identity vault

The browser SDK persists private identity records and contact fingerprint pins in IndexedDB database `quantx-crypto-v2`. Since SDK 0.2.0, the application store encrypts each record with AES-256-GCM under a non-extractable Web Crypto key derived from the user's vault password with the pinned `@noble/hashes` scrypt implementation (N=2^15, r=8, p=1, 32-byte output). Each account has a random 16-byte salt. Each record uses a fresh 12-byte nonce and associated data binds the ciphertext to the vault version, account ID, and record key. A small authenticated check value detects incorrect passwords and damaged metadata.

The first successful unlock atomically migrates that account's existing plaintext IndexedDB records in place. A failed migration aborts the transaction and leaves the legacy records intact. Account records are migrated separately, so unlocking one account does not rewrite another. New identities are generated only after successful authentication and vault unlock. The vault starts locked after a page reload, can be locked from profile settings, and locks when the user signs out. The password and raw derived key are not stored; the raw KDF output is cleared after importing the key into Web Crypto.

Use **Download encrypted backup** in profile settings to export a JSON file containing the encrypted records, salt, and authenticated vault metadata. Keep it offline and protected. Import validates the format, account ID, password, AEAD tags, and all record owners before writing. For an already unlocked vault, matching records are merged while conflicting identity records are rejected; import never silently replaces an established key. On a new SDK store, import installs the encrypted backup and leaves it unlocked for that session.

SDK tests cover migration, account isolation, locked reads, wrong-password rejection, backup restore, ciphertext tampering, and conflict refusal. The real browser test confirms wrong-password rejection, locked reload, successful unlock, and ciphertext-only IndexedDB identity records.

The vault protects persisted bytes when the browser profile is closed or the page is reloaded. It does not protect keys while unlocked from malicious same-origin JavaScript, browser extensions, malware, or a compromised operating system. Browser bearer credentials use tab-scoped `sessionStorage`; an older `localStorage` session is migrated and removed when the app initializes. This shortens persistence across browser restarts but does not prevent same-origin script access or revoke a copied token. Forgotten vault passwords cannot be reset by the server; loss of both password and encrypted backup makes that local private identity unrecoverable. This implementation does not use platform-backed non-exportable wrapping keys or provide cross-device key synchronization.

## Identity verification and lifecycle

The SDK checks the self-signature on fetched public bundles and stores a local SHA-256 fingerprint pin on first use. A changed identity is rejected until the application performs explicit safety-number verification and trust confirmation. This trust-on-first-use model does not stop a malicious directory from presenting different valid identities to different users; compare fingerprints through an independent channel.

Per-device identity versions, key rotation and revocation, historical private-key retention policy, and multi-device synchronization are not implemented. Replacing browser storage without an encrypted backup may make prior messages unreadable.

## Account sessions

- User sessions use HS256 bearer JWTs with required `sub`, `iat`, `exp`, and `chat:access` scope. The configured TTL comes from `JWT_TTL_MINUTES`; the sample file sets one hour. There is no refresh-token or server-side revocation endpoint.
- The browser stores its returned user object and bearer token in tab-scoped `sessionStorage`; same-origin script compromise can steal it while the tab is open.
- Passwords are hashed with the existing Argon2id helper. Registration and login use atomic shared PostgreSQL counters when `RATE_LIMIT_BACKEND=postgres` (the example configuration); process-local mode is intended only for single-process development. Production configuration rejects process-local mode.
- Admin credentials are supplied as backend environment values and compared without ordinary string equality. Use unique secrets and restrict environment-file access. The sample environment file contains placeholders only.

Cookie-based sessions, CSRF controls, refresh rotation, server-side session revocation, email verification, and administrator-specific session policies are not implemented.
