# Testing and verification

## Reproducible commands

```sh
./.venv/bin/python -m unittest discover -s py_backend/tests -v
./.venv/bin/python -m compileall -q py_backend/app py_backend/tests
npm run test:sdk
npm run test:crypto --workspace frontend
npm run test:ui-security --workspace frontend
npm run build --workspace frontend
npm run test:browser-sdk
/usr/bin/python3 scripts/phase2_live_test_runner.py
npm run pack:sdk
npm run benchmark --workspace @quantx/pqc-sdk
python3 scripts/plot_sdk_benchmarks.py
```

`test:browser-sdk` and the live runner launch local listeners, so their browser checks may require permission to bind loopback ports. The live runner creates a new PostgreSQL cluster under `/tmp`, applies migrations 1–4, uses synthetic credentials, starts the app on an ephemeral loopback port, runs the backend suite and two-profile Chromium scenario, and removes only its own temporary cluster. It does not read project `.env` credentials or alter the default PostgreSQL cluster. Required tools are PostgreSQL 18 binaries at `/usr/lib/postgresql/18/bin`, the project `.venv`, system Chromium/chromedriver, Selenium, and system Python PostgreSQL bindings.

For direct live-test execution, set `QUANTX_TEST_DATABASE_URL` to a disposable database whose name includes `test`. The live tests refuse other database names and create only synthetic, uniquely named records; they do not truncate tables. The browser scenario expects the built frontend and FastAPI at `QUANTX_BASE_URL` and uses two distinct Chromium profiles.

## Verified results for this worktree

- **Backend and PostgreSQL:** 39 tests passed in the final isolated run. Coverage includes route authorization, expired tokens, admin minimization, migrations 1–4 and idempotence, legacy media ownership, group membership, and a 12-thread shared-rate-limit test. At a configured limit of five, five concurrent requests succeeded and seven returned HTTP 429.
- **Real application flow:** Two separate Chromium profiles registered synthetic users, registered signed public bundles, exchanged signed Unicode direct messages, and verified that PostgreSQL stored ciphertext rather than the message text. Replay returned 409. A modified signature was rejected. The direct-thread badge now says new messages are E2EE and notes that older messages may predate encryption; the UI policy test checks that group/channel warnings remain explicit.
- **Attachment and CSP:** Sender uploaded a generated valid 2,056-byte PDF as ciphertext. The recipient retrieved it through the authenticated route, decrypted it locally to a blob URL, downloaded it under the app CSP, and the browser verified byte-for-byte equality. CSP remains `script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`; only local `blob:` fetch/media use is allowed for decrypted attachments.
- **Session and vault:** Browser tests confirmed the bearer session is stored in `sessionStorage`, absent from `localStorage`, and cleared at logout. Reload locks the vault; incorrect password is rejected; correct unlock restores history; IndexedDB identity records are authenticated ciphertext. SDK tests cover legacy migration, account isolation, backup/import, conflict refusal, and tampering.
- **SDK 0.2.0:** All SDK tests passed, including exact selected NIST ACVP ML-KEM-768 and ML-DSA-65 outputs, RFC 5869 HKDF-SHA256, and NIST CAVP AES-256-GCM vectors. A fresh independent Node project installed the final tarball from local offline dependency tarballs; all three packaged examples and the package test script ran successfully.
- **Portal and download:** Headless Chromium ran the real two-identity `/developers` demo, verified message history/decryption, document integrity, signature-tamper rejection, zero API calls, and HTTP 200 for the 55,151-byte SDK tarball at `/downloads/quantx-pqc-sdk-0.2.0.tgz`.
- **Build:** The optimized React production build completed. The current JavaScript bundle is 1,136,890 bytes minified and 270,310 bytes gzipped. The SDK tarball is 55,151 bytes (53.9 KiB).
- **Dependency advisory check:** `npm audit --offline --json` reported zero known advisories across 1,310 dependency entries using cached metadata. A fresh `npm audit --json` attempt failed because DNS could not resolve `registry.npmjs.org` (`EAI_AGAIN`). Python/security scanner tools (`pip-audit`, Bandit, Semgrep, Gitleaks, Trivy, and OSV-Scanner) are unavailable, so no fresh scan or finding-free claim is made.

### Evidence files

- Two-user direct messaging and encrypted PDF: [sender](evidence/two-user-browser-a.png), [recipient](evidence/two-user-browser-b.png)
- Locked vault and backup settings: [locked vault](evidence/private-key-vault-locked.png), [vault settings](evidence/private-key-vault-settings.png)
- Portal and real browser SDK demo: [developer portal](evidence/developer-portal-sdk.png)
- Node benchmark raw data: [JSON](benchmarks/quantx-sdk-benchmark.json), [CSV](benchmarks/quantx-sdk-benchmark.csv)
- Live browser benchmark raw data: [JSON](benchmarks/quantx-live-browser-benchmark.json), [CSV](benchmarks/quantx-live-browser-benchmark.csv)
- Scientific overview graph: [benchmark figure](benchmarks/quantx-sdk-benchmark.png)
- Clean independent npm installation and example/test output: [execution transcript](evidence/independent-sdk-execution.txt)
- Standards vector provenance: [selected vectors and sources](CRYPTOGRAPHIC_TEST_VECTORS.md)

## Performance snapshot

Node.js v24.19.0, V8 13.6, Linux 6.19.14, x86_64, 12th Gen Intel Core i5-1235U, 12 logical CPUs; SDK 0.2.0, `@noble/post-quantum` 0.6.1, `@noble/hashes` 2.2.0. Each operation ran after warm-up and retained every sample. `p95` is nearest-rank empirical percentile. Values below are milliseconds; the JSON/CSV contain all payload sizes and samples.

| Operation | n | Mean | Median | p95 |
| --- | ---: | ---: | ---: | ---: |
| ML-KEM-768 key generation | 12 | 1.157 | 1.277 | 1.624 |
| ML-KEM-768 encapsulation | 20 | 1.051 | 1.083 | 1.494 |
| ML-KEM-768 decapsulation | 20 | 0.883 | 0.813 | 1.075 |
| ML-DSA-65 key generation | 12 | 1.813 | 1.711 | 2.635 |
| ML-DSA-65 signing, 32-byte message | 12 | 7.649 | 5.636 | 17.023 |
| ML-DSA-65 verification, 32-byte message | 20 | 1.949 | 1.905 | 2.155 |
| HKDF-SHA256 derivation | 100 | 0.039 | 0.027 | 0.140 |
| AES-256-GCM encrypt, 1 KiB | 30 | 0.104 | 0.077 | 0.267 |
| AES-256-GCM decrypt, 1 KiB | 30 | 0.071 | 0.047 | 0.126 |
| Full SDK message encryption, 32-byte payload | 5 | 16.655 | 14.559 | 25.917 |
| Full SDK message decryption, 32-byte payload | 8 | 11.044 | 11.492 | 12.667 |
| Real browser message delivery | 2 | 1,616.339 | 1,616.339 | 2,008.480 |
| Real browser vault unlock | 3 | 439.979 | 335.542 | 654.724 |

The real-browser measurements span a local PostgreSQL/API, polling, verification, decryption, and DOM rendering. Their small sample counts make them smoke evidence only, not a device comparison or a service-level guarantee. SDK cryptographic measurements are sequential local microbenchmarks, not network timings.

## Remaining limitations

Group/channel posts and call media are not end-to-end encrypted; the UI now states this. Pre-v2 direct-message history may remain plaintext in the database and is not retroactively encrypted or deleted; the direct-thread badge scopes its claim to new messages and warns about older history. There is no key rotation/revocation registry, historical-key retention system, session revocation/refresh, ratchet/forward secrecy, or post-compromise recovery. Same-origin JavaScript can access browser session tokens and unlocked keys. Shared rate limiting was tested with concurrent threads and PostgreSQL, not a deployed multi-process cluster; read-only admin APIs have no dedicated limiter. A GitHub Actions workflow is configured for backend/PostgreSQL, SDK, frontend policy, build, and package artifact checks, but has not yet been observed running on GitHub; it omits the full Chromium application E2E and security scans. No production HTTPS proxy, container stack, independent security audit, or fresh online dependency/secret scan was completed. Selected NIST vectors are not formal validation or certification.
