# Security remediation record

This record covers the current working tree and tests actually run. It is not a production audit. Status values use the requested vocabulary: **Verified fixed**, **Partially fixed**, **Open**, **Not reproduced**, or **Not applicable**. "Verified fixed" is limited to the specific finding and coverage described.

## Findings and evidence

### QX-SEC-01 — Chat route authentication and ownership checks

- **Severity / component:** Critical · FastAPI chat, thread, and key routes.
- **Correction / files:** Added JWT authentication, derives actor identity from claims, checks current thread membership, restricts edit/delete-for-everyone to the author, and scopes delete-for-me, receipts, flags, history, and clear operations. See `py_backend/app/routes/chat.py`, `thread.py`, `users.py`, and `app/security/authorization.py`.
- **Test evidence / actual result:** Unit route-policy tests and live PostgreSQL tests cover self/cross-account access, expired credentials, unauthorized message deletion without row changes, and spoofed call signal without inserted rows. The full backend run passed.
- **Status:** Partially fixed.
- **Remaining limitation:** Live database tests do not exercise every chat mutation and receipt route independently; no formal endpoint penetration test has been performed.

### QX-SEC-02 — Group and channel membership enforcement

- **Severity / component:** Critical · FastAPI community routes and frontend.
- **Correction / files:** Added current membership checks, creator/admin enforcement, contact-only invitations, channel owner publishing, ownership transfer on leave, member removal, and the missing group profile endpoint. See `py_backend/app/routes/community.py`, `frontend/src/services/communityService.js`, and `docs/ENDPOINT_AUTHORIZATION.md`.
- **Test evidence / actual result:** Live PostgreSQL tests confirm admin-only profile changes, non-member history denial, and denial of bound group media after member removal. The browser flow is direct-message-only.
- **Status:** Partially fixed.
- **Remaining limitation:** No full browser group or channel workflow has been run; channel policies have route-level rather than live database coverage.

### QX-SEC-03 — Legacy media over-sharing and path traversal

- **Severity / component:** Critical · FastAPI media routes and stored attachments.
- **Correction / files:** Unindexed paths are owner-only by default. An authenticated original sender can explicitly bind a preserved file to one authored message; recipients need current access to that exact message thread. Upload names are server-generated, paths are constrained, MIME/extension types and size/quota limits are enforced. See `py_backend/app/routes/media.py`, `py_backend/migrations/0003_private_media_bindings.sql`, and `docs/ENDPOINT_AUTHORIZATION.md`.
- **Test evidence / actual result:** Live PostgreSQL checks prove exact-thread access, denial to an unrelated user who shares another conversation with the owner, denial after group member removal, and traversal rejection. The browser test uploaded encrypted PDF bytes and verified recipient decryption matches the source bytes.
- **Status:** Verified fixed.
- **Remaining limitation:** The backend cannot prove an encrypted message body references a recovered legacy path. Files without a safe binding remain owner-only; files are preserved.

### QX-SEC-04 — Call signalling participant and state validation

- **Severity / component:** Critical · FastAPI call/session routes and browser WebRTC.
- **Correction / files:** Bound call logs and signals to authenticated participants and short-lived server-created call sessions; bounded request rates and expiry; queued ICE until offer/answer setup. See `py_backend/app/routes/chat.py` and `frontend/src/components/chatwindow/`.
- **Test evidence / actual result:** Unit tests cover offer/session/participant/state rules. A live PostgreSQL test confirms a spoofed signal is rejected without inserting a row.
- **Status:** Partially fixed.
- **Remaining limitation:** No two-device audio/video negotiation or network reconnection flow has been tested. Call media is not post-quantum encrypted.

### QX-SEC-05 — Browser message decryption failure

- **Severity / component:** Critical · FastAPI message normalization and frontend SDK integration.
- **Correction / files:** Preserved the server-owned `thread_id` as `threadId`; the client needs it to validate authenticated envelope context. Corrected the attachment UI to call actual SDK attachment exports. See `py_backend/app/routes/chat.py`, `frontend/src/services/mediaService.js`, and `frontend/src/services/e2eeService.js`.
- **Test evidence / actual result:** Two real Chromium profiles exchange signed Unicode/emoji messages, reload and decrypt history, transfer/decrypt a PDF, reject duplicate replay with HTTP 409, and reject a modified signature. Signature, recipient, context, and AEAD validation remain enabled. Screenshots: [sender](../FYP_EVIDENCE/screenshots/two-user-browser-a.png), [recipient](../FYP_EVIDENCE/screenshots/two-user-browser-b.png).
- **Status:** Verified fixed.
- **Remaining limitation:** This verifies the tested direct-message flow; it does not prove the protocol independently audited or establish group/call encryption.

### QX-SEC-06 — Excess profile data, error detail, and browser response headers

- **Severity / component:** High · FastAPI profile responses, exception handlers, CORS, and hosted React app.
- **Correction / files:** Reduced user fields, stopped fetching password hashes in chat queries, minimized the admin directory to fields required for account support (no phone lookup aliases, contact graph, or profile media URLs), made unexpected API errors generic, restricted default CORS, and added CSP plus nosniff, framing, referrer, and permissions headers in `py_backend/app/main.py`.
- **Test evidence / actual result:** Profile/admin regressions assert the removed fields are not queried or returned; response-header tests pass. The full Chromium app flow passes with `script-src 'self'`, and locally decrypted blob attachments work under the configured CSP.
- **Status:** Partially fixed.
- **Remaining limitation:** Inline styles remain allowed for React UI compatibility; external HTTPS images and Google Fonts are permitted. Reverse-proxy header behavior and production origin allowlists need deployment validation.

### QX-SEC-07 — Registration enumeration and request abuse

- **Severity / component:** High · FastAPI authentication and request throttles.
- **Correction / files:** Added configurable process-local or shared PostgreSQL atomic fixed-window counters. Registration, login, admin login, authenticated admin API calls, messages, call signals, and media operations use them. Public phone availability lookup was removed, duplicate-registration conflicts are generalized, and template admin credentials are rejected. See `py_backend/app/security/rate_limit.py`, route modules, migration 4, and `py_backend/.env.example`.
- **Test evidence / actual result:** The live PostgreSQL concurrency regression sent 12 simultaneous attempts through the shared counter; exactly five were admitted under a limit of five and seven returned HTTP 429. Admin API limiter regressions, auth, and phone-contact tests pass.
- **Status:** Partially fixed.
- **Remaining limitation:** Some registration conflicts can still reveal account existence; no email verification workflow exists. The live rate-limit test uses concurrent threads sharing PostgreSQL, not a separately deployed multi-process cluster.

### QX-SEC-08 — Fabricated refresh token

- **Severity / component:** Medium · Authentication response.
- **Correction / files:** Removed the unused refresh token field; access JWT expiry behavior is documented. See `py_backend/app/routes/auth.py`.
- **Test evidence / actual result:** Auth regressions and the real login/logout browser flow pass; no refresh endpoint is exposed.
- **Status:** Verified fixed.
- **Remaining limitation:** Refresh and server-side revocation are separate open session features (QX-SEC-11).

### QX-SEC-09 — Missing group profile endpoint

- **Severity / component:** Medium · FastAPI community API.
- **Correction / files:** Added the authenticated admin-only group profile route in `py_backend/app/routes/community.py`.
- **Test evidence / actual result:** Route-policy test and production frontend build pass; live DB tests verify admin restrictions on covered group operations.
- **Status:** Partially fixed.
- **Remaining limitation:** No browser group editing flow has been exercised end to end.

### QX-SEC-10 — Plaintext private keys in IndexedDB

- **Severity / component:** Critical · SDK browser storage and QuantX authentication/profile UI.
- **Correction / files:** Added versioned per-account vault storage in `sdk/quantx-pqc/src/storage/identityStore.js`; `@noble/hashes` scrypt derives an AES-256-GCM wrapping key. Records use unique 16-byte account salts, 12-byte nonces, and AAD binding version/account/slot. Added explicit unlock/lock, atomic legacy migration, encrypted export/import, a first-use identity restore/create choice, reload/logout locking, and profile controls. See `frontend/src/services/e2eeService.js`, `authService.js`, `frontend/src/App.js`, `docs/KEY_MANAGEMENT.md`, and SDK 0.2.0.
- **Test evidence / actual result:** SDK tests pass for legacy migration, account isolation, locked reads, wrong password, encrypted backup restore, ciphertext tampering, identical restore merge, and conflicting identity refusal. Real Chromium verifies wrong-password rejection, locked reload, successful unlock, and encrypted IndexedDB records; screenshots capture the locked vault and settings. The production frontend build passes.
- **Status:** Partially fixed.
- **Remaining limitation:** Same-origin malicious script can use keys while unlocked. Password loss without a valid encrypted backup is unrecoverable. Platform-backed keys and cross-device synchronization are absent; vault/backup handling has not received an independent security review.

### QX-SEC-11 — Bearer session storage, revocation, and refresh

- **Severity / component:** High · FastAPI JWT lifecycle and browser auth storage.
- **Correction / files:** Existing access JWTs require subject, issue/expiry times, and scope; default TTL is one hour. User bearer sessions now use tab-scoped `sessionStorage`, migrate and remove legacy auth data from `localStorage`, and logout clears the session and locks the private vault.
- **Test evidence / actual result:** Live database tests reject expired credentials; Chromium confirms new sessions are absent from `localStorage`, logout clears `sessionStorage`, and later login recovers the existing local identity and message history.
- **Status:** Partially fixed.
- **Remaining limitation:** Tokens remain readable by same-origin scripts while the tab is open; a copied token remains valid until expiry. There is no refresh rotation, server revocation, CSRF-protected cookie mode, or concurrent-session management.

### QX-SEC-12 — Identity verification, rotation, and recovery lifecycle

- **Severity / component:** High · SDK directory trust and browser identity UI.
- **Correction / files:** SDK verifies public bundle self-signatures, pins first-seen fingerprints, rejects silent key replacement, and supports safety-number verification and explicit trust. Vault backup/import preserves encrypted identity records. See `sdk/quantx-pqc/src/protocol/messageEncryption.js`, `frontend/src/components/crypto/ProfileKeyInspector.jsx`, and `docs/KEY_MANAGEMENT.md`.
- **Test evidence / actual result:** SDK tests cover reciprocal safety-number equality, replacement-key warning, rejection of an old safety number, and send only after explicit verification; vault tests cover encrypted export/import and conflict refusal.
- **Status:** Partially fixed.
- **Remaining limitation:** No versioned device registry, key rotation/revocation, old-key retention policy, or multi-device synchronization. TOFU cannot detect a directory that serves different valid keys to different users without an independent fingerprint comparison.

### QX-SEC-13 — Group/channel end-to-end encryption

- **Severity / component:** Critical · Community messaging protocol.
- **Correction / files:** Authorization protects group/channel membership and role operations. The chat UI now labels only direct chats as end-to-end encrypted and explicitly warns that group/channel content is not end-to-end encrypted. No multi-recipient protocol was added.
- **Test evidence / actual result:** UI policy regression checks the direct/group/channel labels; live PostgreSQL checks group role/removal and resource access only, not group ciphertext confidentiality.
- **Status:** Partially fixed.
- **Remaining limitation:** Group and channel content remains outside direct-message E2EE. MLS or another maintained group protocol and membership-change key schedule are not implemented.

### QX-SEC-14 — Standards test vectors and SDK interoperability

- **Severity / component:** High · PQC SDK cryptographic suite.
- **Correction / files:** SDK delegates ML-KEM-768 and ML-DSA-65 to pinned `@noble/post-quantum` 0.6.1 and uses AES-GCM/HKDF envelope operations. Added independent SDK identity round-trip and tamper tests.
- **Test evidence / actual result:** SDK tests pass exact pinned NIST ACVP ML-KEM-768 keygen/encapsulation/decapsulation and ML-DSA-65 keygen/sign/verify outputs, RFC 5869 HKDF-SHA256 Appendix A.1, and NIST CAVP AES-256-GCM encryption/decryption outputs. Provenance and selected vector IDs are documented in `docs/CRYPTOGRAPHIC_TEST_VECTORS.md`. SDK/browser integration tests also pass two-identity messages, Unicode, attachment authentication, and modified-signature rejection.
- **Status:** Partially fixed.
- **Remaining limitation:** These selected vectors are not a complete conformance suite or formal NIST validation. No independent cross-implementation interoperability suite, side-channel review, or composed-protocol audit has been run.

### QX-SEC-15 — Distributed rate limiting

- **Severity / component:** High · Auth, media, messages, calls, and admin routes.
- **Correction / files:** Added process-local development mode and an atomic PostgreSQL shared fixed-window backend in `py_backend/app/security/rate_limit.py`. PostgreSQL stores SHA-256 bucket identifiers rather than raw account/IP rate keys. Production requires the PostgreSQL backend and returns HTTP 503 on store failure instead of falling back. Limits cover auth, admin sign-in, authenticated admin API calls, message send, call signals, and media.
- **Test evidence / actual result:** Migration 4 and idempotence pass. A 12-thread live PostgreSQL regression admitted exactly five requests at limit five and returned 429 for the other seven.
- **Status:** Partially fixed.
- **Remaining limitation:** Separate worker processes/hosts were not launched in the test; they share the same atomic PostgreSQL table by design. Admin API requests now share a 240-per-minute limit, but proxy/client-IP trust configuration still requires deployment review.

### QX-SEC-16 — Dependency and static security analysis

- **Severity / component:** High · Python/Node dependencies and repository secret hygiene.
- **Correction / files:** Updated safe npm transitive dependencies, upgraded vulnerable Python packages, replaced `python-jose` with PyJWT, removed unused Python cryptography dependencies, and ran fresh npm, pip, Bandit, Semgrep, and redacted Gitleaks scans. See [scan results](../FYP_EVIDENCE/SCAN_RESULTS.md).
- **Test evidence / actual result:** Online npm findings fell from 52 (3 critical) to 26 (0 critical). `pip-audit` found no known vulnerability in the updated pinned development requirements. Semgrep found zero issues across 153 scanned source and script files; Bandit warned on three server-owned SQL fragments that were reviewed. Gitleaks found an ignored local secret and a historical retired Firebase client identifier, plus public vector/code false positives.
- **Status:** Partially fixed.
- **Remaining limitation:** The `react-scripts` toolchain still accounts for 13 high, 4 moderate, and 9 low npm advisories. Historical cloud-key restrictions require owner verification; no Git history rewrite or independent security audit was performed.

### QX-SEC-17 — Numbered PostgreSQL migrations and deployment safety

- **Severity / component:** High · PostgreSQL schema and startup.
- **Correction / files:** Added schema version/checksum tracking, baseline version 1, and additive migrations 2–4; startup rejects gaps or changed applied migrations. Added backup/rollback guidance. See `py_backend/app/db.py`, `py_backend/migrations/`, `docs/MIGRATION.md`, and `docs/DEPLOYMENT.md`.
- **Test evidence / actual result:** Live PostgreSQL test verifies applied versions and idempotent startup. Disposable cluster is created and removed by the runner; existing cluster was not touched.
- **Status:** Partially fixed.
- **Remaining limitation:** No down-migration executable, Docker Compose stack, Redis service, production HTTPS proxy validation, or restore drill against a retained production-like database.

### QX-SEC-18 — Continuous integration

- **Severity / component:** Medium · Repository quality and release automation.
- **Correction / files:** `.github/workflows/ci.yml` installs pinned Python test dependencies including `httpx`, builds the actual frontend in the Python/PostgreSQL job, runs all backend tests and the genuine two-profile Chromium application scenario, and uploads browser evidence. The Node job checks SDK/frontend tests, builds, verifies the current unpublished tarball checksum and portal copy, and uploads the package.
- **Test evidence / actual result:** `npm ci`, the 42-test live PostgreSQL suite, two-profile Chromium flow, SDK/frontend checks, production build, portal browser demo, package checksum, and independent install passed locally. Workflow YAML parses; the hosted workflow has not been observed after these changes.
- **Status:** Partially fixed.
- **Remaining limitation:** Hosted execution and artifact download remain unverified until authorized pushing. CI does not yet run dependency/secret scans or a type checker.

### QX-SEC-19 — Reproducible performance measurements

- **Severity / component:** Medium · PQC SDK and application delivery.
- **Correction / files:** Added reproducible Node SDK microbenchmarks and a separate real-browser delivery/vault unlock measurement. Raw observations, environment, payload sizes, iterations, mean, median, p95, CSV, and a graph are recorded in `docs/benchmarks/`.
- **Test evidence / actual result:** Final datasets are generated only after the 0.2.0 tarball and the isolated Chromium/PostgreSQL scenario are verified; see `docs/TESTING.md` for the actual run and sample-count limits.
- **Status:** Partially fixed.
- **Remaining limitation:** Results are single-host research measurements, not device comparisons or production service-level guarantees. Browser delivery has two samples and vault unlock has three.

### QX-SEC-20 — Forward secrecy and post-compromise recovery

- **Severity / component:** High · Direct-message protocol and device lifecycle.
- **Correction / files:** No ratchet or post-compromise key schedule was added.
- **Test evidence / actual result:** Current E2E verifies signed static-key envelope behavior only.
- **Status:** Open.
- **Remaining limitation:** Historical compromise can expose messages protected by retained static identity keys; forward secrecy and post-compromise recovery are absent.

### QX-SEC-21 — SDK release, examples, and developer portal

- **Severity / component:** Medium · `@quantx/pqc-sdk` package and `/developers`.
- **Correction / files:** Added TypeScript declarations, package-importing Node examples, SDK docs/changelog, browser-local playground, and release 0.2.0 with vault APIs. The portal provides the built tarball download and does not claim npm registry publication. See `sdk/quantx-pqc/`, `frontend/src/pages/DevelopersPage.jsx`, and `docs/SDK_INTEGRATION.md`.
- **Test evidence / actual result:** SDK unit and browser playground tests pass. The final tarball was installed in a clean independent Node project, where all three packaged examples ran successfully.
- **Status:** Partially fixed.
- **Remaining limitation:** The composed protocol is unaudited; no public package publication is performed. Independent browser usage is exercised through the local portal, not a separately hosted consumer deployment.

## Additional direct-message history boundary

New direct-message writes require a strict protocol-v2 encrypted envelope, and the browser verifies signature, context, and AEAD before displaying new plaintext. Messages created before that enforcement may remain stored as plaintext; the application cannot retroactively encrypt them without the participants' old message/key material and does not delete them. The direct-thread badge now says that **new** messages are E2EE and warns that older messages may predate encryption. This is a retained-data limitation, not a claim that historical plaintext is cryptographically protected.

## Environment and overall verification

- PostgreSQL was unavailable on the configured `localhost:5432` port. Its existing cluster was left stopped and untouched. `/usr/bin/python3 scripts/phase2_live_test_runner.py` creates a new temporary PostgreSQL cluster under `/tmp`, uses synthetic credentials and two isolated Chromium profiles, then stops and removes only that temporary cluster.
- The test runner does not read project `.env` files and does not print test credentials. It requires PostgreSQL binaries, the project `.venv`, system Chromium/chromedriver, Selenium, and PostgreSQL Python bindings.
- The installed Python Playwright package lacks its Node driver; Selenium 4.31 and system Chromium provide genuine browser automation instead.
- No public deployment, publish, commit, push, reset, or destructive database operation was performed.
- No independent security audit, production readiness, FIPS validation, forward secrecy, post-compromise recovery, or post-quantum call-media claim is made.
