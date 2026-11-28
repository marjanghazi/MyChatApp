# FYP implementation update

**Official title:** QuantX: Secure Communication Application

This is an evidence update for targeted inclusion in the existing final-year project report. It is not a replacement report and does not change the title or the required 8,000–10,000-word limit.

## Verified implementation changes

The current worktree adds authenticated route and resource authorization, role and membership checks, bounded call sessions, protected media paths, sender-authorized recovery bindings for legacy files, generic API errors, browser security headers, reduced user/admin data exposure, and numbered PostgreSQL migrations. Migration 4 provides atomic shared PostgreSQL rate-limit counters for registration, login, admin login, message send, call signalling, and media. Production mode requires the shared backend and does not silently fall back to process-local counters.

QuantX Chat uses the independent `@quantx/pqc-sdk` workspace (current package 0.2.1; recorded experiment 0.2.0). For direct messages, the client generates a fresh AES-256-GCM content key, wraps it for each registered recipient identity using ML-KEM-768 plus HKDF-SHA256, authenticates protocol context, and signs the encrypted envelope with ML-DSA-65. PostgreSQL stores the direct-message envelope as ciphertext. The SDK also provides authenticated attachment encryption, a password-unlocked IndexedDB vault, encrypted backup/import, safety numbers, and an explicit identity-replacement trust step. The current public directory stores one PQC bundle per account; separate device registry, rotation, and revocation are not implemented.

The browser stores account bearer sessions in tab-scoped `sessionStorage`. Legacy auth data is migrated out of `localStorage`. The vault encrypts persisted key records, locks on reload/logout, and requires a password for unlock; same-origin scripts can still access keys while unlocked.

The chat status indicator scopes end-to-end encryption to new direct messages and labels group/channel posts as not end-to-end encrypted. Older direct-message history may predate the encrypted protocol and remain plaintext; it is not retroactively encrypted or deleted. Group/channel E2EE, call-media E2EE, forward secrecy, and post-compromise recovery remain unimplemented.

## Reproducible evaluation evidence

The latest isolated live run passed **42 backend tests**, then two real system-Chromium profiles completed registration, signed public-bundle setup, bidirectional Unicode messaging, ciphertext-at-rest inspection, replay rejection, message history after reload/login, wrong-vault-password rejection, tampered-signature rejection, and encrypted attachment retrieval/decryption. The sender uploaded a generated valid **2,056-byte PDF**. The recipient fetched the authorized ciphertext, decrypted it locally to a blob URL under the configured CSP, downloaded it, and matched the original bytes exactly. The test also confirmed no message text, email, or password was sent to an external origin. The PostgreSQL cluster and profiles were temporary; the default PostgreSQL cluster was not touched.

The SDK suite passed exact selected NIST ACVP ML-KEM-768 key-generation/encapsulation/decapsulation outputs and ML-DSA-65 key-generation/signature outputs, RFC 5869 HKDF-SHA256 Appendix A.1, and a NIST CAVP AES-256-GCM encrypt/decrypt case. The vector source commit, case identifiers, archive hash, and limitations are recorded in [cryptographic vector provenance](CRYPTOGRAPHIC_TEST_VECTORS.md). These are selected tests, not formal NIST validation.

A clean independent Node project installed the recorded local tarball `@quantx/pqc-sdk@0.2.0`; all three packaged examples and the package tests ran from that installation. Headless Chromium ran the `/developers` two-identity local demo, validated document integrity and signature-tamper rejection, observed zero key-registry API requests, and fetched the **55,151-byte** SDK tarball from `/downloads/quantx-pqc-sdk-0.2.0.tgz`. The portal remains local and no npm publication occurred.

## Performance measurements

Measurements used Node.js v24.19.0, V8 13.6, Linux 6.19.14 x86_64, Intel Core i5-1235U, 12 logical CPUs, SDK 0.2.0, `@noble/post-quantum` 0.6.1, and `@noble/hashes` 2.2.0. Each Node operation was timed sequentially after warm-up; sample arrays, iteration counts, payload sizes, means, medians, p95, and environment are saved in [SDK benchmark JSON](benchmarks/quantx-sdk-benchmark.json) and [CSV](benchmarks/quantx-sdk-benchmark.csv). A publication-style graph is at [benchmark figure](benchmarks/quantx-sdk-benchmark.png).

| Operation | Samples | Mean ms | Median ms | p95 ms |
| --- | ---: | ---: | ---: | ---: |
| ML-KEM-768 key generation | 12 | 1.157 | 1.277 | 1.624 |
| ML-KEM-768 encapsulation | 20 | 1.051 | 1.083 | 1.494 |
| ML-KEM-768 decapsulation | 20 | 0.883 | 0.813 | 1.075 |
| ML-DSA-65 key generation | 12 | 1.813 | 1.711 | 2.635 |
| ML-DSA-65 signing (32-byte payload) | 12 | 7.649 | 5.636 | 17.023 |
| ML-DSA-65 verification (32-byte payload) | 20 | 1.949 | 1.905 | 2.155 |
| HKDF-SHA256 | 100 | 0.039 | 0.027 | 0.140 |
| AES-256-GCM encryption (1 KiB) | 30 | 0.104 | 0.077 | 0.267 |
| AES-256-GCM decryption (1 KiB) | 30 | 0.071 | 0.047 | 0.126 |
| Full SDK message encryption (32-byte payload) | 5 | 16.655 | 14.559 | 25.917 |
| Full SDK message decryption (32-byte payload) | 8 | 11.044 | 11.492 | 12.667 |
| Browser message delivery (backend, polling, decrypt, render) | 2 | 1,616.339 | 1,616.339 | 2,008.480 |
| Browser vault unlock | 3 | 439.979 | 335.542 | 654.724 |

The live browser sample arrays and environment are in [browser benchmark JSON](benchmarks/quantx-live-browser-benchmark.json) and [CSV](benchmarks/quantx-live-browser-benchmark.csv). Browser message delivery used 75-byte and 56-byte Unicode payloads. These small, single-host samples are exploratory measurements, not production latency guarantees or device comparisons. The SDK tarball is 55,151 bytes; the current built frontend JavaScript is 1,136,890 bytes minified and 270,310 bytes gzipped.

## Screenshots and artifacts

- Two-user direct messaging and encrypted PDF exchange: [sender](../FYP_EVIDENCE/screenshots/two-user-browser-a.png), [recipient](../FYP_EVIDENCE/screenshots/two-user-browser-b.png)
- The direct-thread status now scopes encryption to new messages and warns that pre-v2 history may remain plaintext.
- Locked private-key vault and backup/import settings: [locked screen](../FYP_EVIDENCE/screenshots/private-key-vault-locked.png), [settings](../FYP_EVIDENCE/screenshots/private-key-vault-settings.png)
- SDK portal, browser demonstration, and HTTP download: [developer portal](../FYP_EVIDENCE/screenshots/developer-portal-sdk.png)
- Installable package: `sdk/artifacts/quantx-pqc-sdk-0.2.0.tgz` (recorded run); 0.2.1 is current and served by the portal at `/downloads/quantx-pqc-sdk-0.2.1.tgz`
- Clean separate Node project install and example/test output: [execution transcript](../FYP_EVIDENCE/sdk/independent-install-execution.txt)
- Reproduction commands, detailed results, and limitations: [testing record](TESTING.md)

## Required edits to the academic report

The main academic report was not present in the workspace; only `QUANTX_Project_Handbook.docx` was found, and it was not modified. Use this chapter map when editing the report. Match its actual headings and citation style, replace superseded claims instead of appending this entire memo, and preserve the required length.

### Abstract

Update the objective and contribution to describe the implemented React/FastAPI/PostgreSQL application and the standalone SDK 0.2.1 (with 0.2.0 measurements preserved). Scope the E2EE claim to direct messages only. Summarize ML-KEM-768, ML-DSA-65, HKDF-SHA256, and AES-256-GCM at a high level, and report the 42 backend tests plus genuine two-browser result. State that group/channel messaging is not E2EE and that the work is a research prototype, not an audited or production-ready system.

### Chapter 1 — Introduction

Refresh the problem statement, objectives, contribution, scope, and success criteria to match the delivered direct-message protocol, encrypted browser identity vault, access-controlled relay, local SDK, and measured evaluation. Separate goals achieved from deferred group encryption, key lifecycle, and production operations. Do not frame all chat, calls, or media as post-quantum protected.

### Chapter 2 — Background and Existing Work

Update the PQC terminology to the standardized ML-KEM/ML-DSA names and explain the roles of KEM, digital signatures, KDF, and AEAD. Cite the actual NIST/RFC vector sources listed in `CRYPTOGRAPHIC_TEST_VECTORS.md`; explain that selected known-answer tests validate selected operations, not the composed protocol, certification, or independent interoperability. Distinguish pairwise direct messaging from group protocols and identify group E2EE as future work.

### Chapter 3 — Requirements Specification

Replace stale use cases and architecture figures with the updated system architecture and cryptographic workflow in `FYP_EVIDENCE/diagrams/`. Describe the trust boundaries, server-side authorization, signed public-bundle directory, first-use fingerprint pinning/safety-number verification, sessionStorage bearer session, password-unlocked local vault, encrypted attachments, migration approach, and PostgreSQL-backed shared rate counters. State what the server can observe and what is outside E2EE.

### Chapter 4 — System Modelling

Update the system architecture, data flow, sequence and trust-boundary diagrams using the editable diagrams in `../FYP_EVIDENCE/diagrams/`. Model the direct-message envelope, encrypted attachment path, authenticated public-bundle lookup, local vault, authorization decisions, and PostgreSQL relay. Show group/channel and call boundaries explicitly; do not present them as direct-message E2EE.

### Chapter 5 — Implementation

Document the current SDK package boundary and browser/Node APIs, ML-KEM/ML-DSA message flow, vault and backup, authenticated routes, membership and message ownership checks, private-media binding, session storage, and PostgreSQL shared rate limiting. Correct stale claims about plaintext private-key persistence, localStorage tokens, or encrypted group/channel content. Explain the 0.2.1 documentation/packaging update separately from the 0.2.0 protocol implementation and recorded measurements.

### Chapter 6 — Result/Testing, Analysis and Validation

Use the latest **42 backend/PostgreSQL tests** and genuine two-profile Chromium result in `../FYP_EVIDENCE/TEST_RESULTS.md`. Include ciphertext-at-rest, replay/signature rejection, PDF byte integrity, vault reload/unlock, SDK tests, selected standards vectors, and the genuine screenshots. Report benchmark sample counts and the single-host environment from `benchmarks/`; identify those data as the 0.2.0 run. Discuss the unaudited composed protocol, remaining session and key lifecycle gaps, absent forward secrecy, group/channel/call limits, deployed-worker uncertainty, and the current dependency and source-scan findings. Do not infer production performance or certification.

### Chapter 7 — Conclusion and Future Work

Conclude only that the defined direct-message and SDK release-candidate criteria were locally verified. List key rotation/revocation and transparency, multi-device support, ratcheting/forward secrecy, group/channel protocol, post-quantum call media, broader security review, resolution of remaining npm advisories, deployed-worker tests, and production deployment/restore as future work. Retain the official project title, **QuantX: Secure Communication Application**.

## Limitations to retain in the report

The direct-message protocol has not received an independent security audit. Selected vectors do not constitute full algorithm validation or certification. Pre-v2 plaintext history may remain on the server. The public identity directory has one bundle per account and no rotation/revocation or historical-key retention policy. There is no server-side session revocation/refresh, multi-device synchronization, ratchet, forward secrecy, post-compromise recovery, MLS/group E2EE, or post-quantum call-media protection. Same-origin script compromise exposes tokens and unlocked keys. Live rate-limit concurrency covered threads sharing PostgreSQL, not separately deployed workers; authenticated admin routes now share a PostgreSQL-backed limit. A GitHub Actions workflow now covers backend/PostgreSQL and Node SDK/frontend checks and packages an unpublished SDK artifact; its hosted run is pending, and the revised workflow includes two-profile Chromium E2E, but hosted execution remains unverified and security scans are still absent. No containerized deployment, production HTTPS proxy validation, or recovery restore drill was completed. Fresh local scans and their remaining findings are recorded in `../FYP_EVIDENCE/SCAN_RESULTS.md`.
