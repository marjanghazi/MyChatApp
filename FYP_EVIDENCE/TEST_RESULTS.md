# Actual test and browser results

This report consolidates the completed local runs recorded in the worktree. The live backend and browser suite was rerun after the final direct-message status clarification.

## Backend and PostgreSQL

The final isolated run used a temporary PostgreSQL 18 cluster and passed **39 tests**. Captured unittest summary:

```text
Ran 39 tests in 0.790s
OK
```

Coverage included authorization and token expiry, admin-field minimization, migrations 1–4 and idempotence, private-media ownership, group membership/removal, call-signal rejection, and shared PostgreSQL rate limiting. In the 12-thread test with a limit of five, exactly five calls succeeded and seven received HTTP 429. The runner removed only its own temporary cluster under `/tmp` and did not touch the configured/default PostgreSQL cluster.

## Genuine two-profile application workflow

The same completed run used two isolated system Chromium profiles against the live app and disposable PostgreSQL. The direct-thread status now scopes E2EE to new messages and warns that older messages may predate encryption. The captured result summary was:

```json
{
  "status": "passed",
  "workflow": "two isolated system Chromium profiles",
  "accounts": 2,
  "messages": 2,
  "unicode": true,
  "encryptedAttachmentBytes": 2056,
  "encryptedAtRest": true,
  "replayRejected": true,
  "reloadAndLoginHistory": true,
  "vaultLockedOnReload": true,
  "wrongVaultPasswordRejected": true,
  "noExternalPlaintextRequests": true,
  "modifiedSignatureRejected": true
}
```

The recipient decrypted the authenticated PDF locally and matched it byte-for-byte against the generated source. PostgreSQL stored ciphertext, replay returned HTTP 409, and a modified message signature was rejected. Genuine sender and recipient captures are in `screenshots/two-user-browser-a.png` and `screenshots/two-user-browser-b.png`.

## SDK, portal, and artifacts

- SDK 0.2.0 tests passed, including vault migration/account isolation, backup/import, tamper/conflict cases, selected NIST ACVP ML-KEM-768 / ML-DSA-65 vectors, RFC 5869 HKDF-SHA256, and NIST CAVP AES-256-GCM vectors.
- A clean independent Node project installed the final tarball from locally available dependencies; all three packaged examples and the package test script passed. Transcript: `sdk/independent-install-execution.txt`.
- Headless Chromium ran the actual two-identity `/developers` demo, checked signed message decryption, document integrity and signature-tamper rejection, observed zero key-registry API requests, and fetched HTTP 200 for the 55,151-byte `/downloads/quantx-pqc-sdk-0.2.0.tgz` asset.
- The production frontend build passed. Its JavaScript bundle is 1,136,890 bytes minified and 270,310 bytes gzipped.
- `npm run test:crypto --workspace frontend`, `npm run test:ui-security --workspace frontend`, Python compilation, and `git diff --check` passed.

The original verbose unittest stdout was not separately archived; this file records the captured summary and the referenced screenshots, benchmark data, independent-install transcript, and test documentation. No test output here is fabricated as a raw log.

## Current stabilization addendum — 2026-11-28

After the SDK 0.2.1 documentation/package update and Python dependency remediation, a fresh isolated PostgreSQL run passed **42 backend tests** and the same genuine two-profile Chromium workflow, including encrypted PDF integrity, vault recovery, replay/signature rejection, and ciphertext-at-rest. SDK/frontend tests, a new production build, and independent 0.2.1 tarball installation with all packaged examples and README snippets also passed. Current scan findings are in [SCAN_RESULTS.md](SCAN_RESULTS.md). Earlier 0.2.0 benchmarks and screenshots above remain frozen historical evidence; the new browser run wrote temporary outputs and did not overwrite them. Hosted CI remains unverified.
