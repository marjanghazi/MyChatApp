# QuantX PQC SDK changelog

## 0.2.0 — development release

- Added a versioned IndexedDB private identity vault using scrypt and AES-256-GCM.
- Added account-scoped atomic migration from the prior plaintext store, explicit lock/unlock, and authenticated encrypted backup export/import.
- Backup import merges matching records and refuses conflicting identity replacement.
- Added typed storage APIs and migration, password, backup, and tampering regression tests.
- Kept the message envelope and attachment APIs backward-compatible with 0.1.0.

## 0.1.0 — initial development release

- Extracted direct-message envelope and attachment encryption from QuantX Chat.
- Added ML-KEM-768, ML-DSA-65, HKDF-SHA256, AES-256-GCM, trust fingerprints, and examples.
