# QuantX PQC SDK changelog

## 0.2.1 — documentation and packaging release

- Replaced the quick start with an executable independent Node.js example and clarified transport, trust, errors, and release verification.
- Added an executable attachment round trip and a temporary benchmark-output option so new runs do not overwrite frozen academic measurements.
- Removed an unused commented classical provider; the active `pqc` suite and protocol v2 wire format are unchanged.
- Retained the 0.2.0 archive for reproduction of the recorded benchmark and browser evidence.

## 0.2.0 — development release

- Added a versioned IndexedDB private identity vault using scrypt and AES-256-GCM.
- Added account-scoped atomic migration from the prior plaintext store, explicit lock/unlock, and authenticated encrypted backup export/import.
- Backup import merges matching records and refuses conflicting identity replacement.
- Added typed storage APIs and migration, password, backup, and tampering regression tests.
- Kept the message envelope and attachment APIs backward-compatible with 0.1.0.

## 0.1.0 — initial development release

- Extracted direct-message envelope and attachment encryption from QuantX Chat.
- Added ML-KEM-768, ML-DSA-65, HKDF-SHA256, AES-256-GCM, trust fingerprints, and examples.
