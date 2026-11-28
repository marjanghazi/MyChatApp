# Testing and verification

## Reproducible checks

From a fresh checkout, install Node dependencies with `npm ci`, create a Python 3.11+ virtual environment, and run `python -m pip install -r py_backend/requirements-dev.txt`. Configure only a disposable PostgreSQL test database for live tests.

```sh
python -m compileall -q py_backend/app py_backend/tests
python -m unittest discover -s py_backend/tests -v
npm run test:sdk
npm run test:crypto --workspace frontend
npm run test:ui-security --workspace frontend
npm run build --workspace frontend
npm run test:browser-sdk
python3 scripts/phase2_live_test_runner.py
npm run pack:sdk
sha256sum -c sdk/artifacts/SHA256SUMS.txt
```

The live runner needs local PostgreSQL 18 binaries, system Chromium/ChromeDriver, Selenium, and Python PostgreSQL bindings. It creates and removes its own temporary PostgreSQL cluster and browser profiles, runs migrations 1–4, and uses synthetic accounts. It does not read the repository `.env` or touch the configured/default database. The latest run wrote browser outputs to temporary paths so the frozen 0.2.0 evidence remains intact. In hosted CI, the Python job builds the frontend, runs the 42-test suite against the PostgreSQL service, and then executes the same two-profile browser scenario. That hosted workflow has not yet been observed passing after these changes.

To verify the benchmark programs without replacing recorded measurements:

```sh
QUANTX_BENCHMARK_DIR=/tmp/quantx-benchmark npm run benchmark --workspace @quantx/pqc-sdk
QUANTX_SDK_BENCHMARK_FIGURE=/tmp/quantx-sdk-figure.png python3 scripts/plot_sdk_benchmarks.py
QUANTX_BROWSER_BENCHMARK_FIGURE=/tmp/quantx-browser-figure.png python3 scripts/plot_live_browser_benchmark.py
```

## Current local results — 2026-11-28

- **Fresh install and build:** `npm ci` completed from the lockfile. Python runtime/development requirements installed; `compileall` and the production React build passed.
- **Backend/PostgreSQL:** **42 tests passed** against an isolated live PostgreSQL 18 cluster, including authentication, ownership, membership, private media, migrations, shared rate-limit concurrency, and the new admin API limit. An ordinary unit run without `QUANTX_TEST_DATABASE_URL` runs 36 tests and skips the live class.
- **Two-profile application browser flow:** passed with two synthetic accounts, signed Unicode messaging, PostgreSQL ciphertext-at-rest, 2,056-byte PDF decryption and exact-byte recovery, vault lock/wrong-password/unlock, history recovery, replay rejection, modified-signature rejection, and no external plaintext requests.
- **SDK and frontend:** SDK round trip, attachment, vault, selected NIST/RFC vectors, frontend crypto tests, and E2EE label policy passed. The `/developers` Chromium test passed its local demo and downloaded the 0.2.1 tarball. The final package is **55,304 bytes** and byte-matches the portal copy. The final artifact was installed into an independent Node project; all three packaged examples and both README snippets passed.
- **Release:** `sha256sum -c` passed for 0.2.1; its portal-served copy is byte-identical. The 0.2.0 package is retained for historical experiment reproduction.
- **Security scans:** Fresh online npm audit improved from 52 advisories (3 critical) to **26 (0 critical, 13 high, 4 moderate, 9 low)** after safe lockfile fixes. Fresh `pip-audit` of development requirements reported **no known vulnerabilities** after upgrading FastAPI, python-multipart and python-dotenv and moving from python-jose to PyJWT. Bandit found three SQL-construction warnings involving server-selected query fragments; [scan results](../FYP_EVIDENCE/SCAN_RESULTS.md) explain the review. Semgrep and Gitleaks results are recorded there.

### Evidence files

- Two-user direct messaging and encrypted PDF: [sender](../FYP_EVIDENCE/screenshots/two-user-browser-a.png), [recipient](../FYP_EVIDENCE/screenshots/two-user-browser-b.png)
- Locked vault and backup settings: [locked vault](../FYP_EVIDENCE/screenshots/private-key-vault-locked.png), [vault settings](../FYP_EVIDENCE/screenshots/private-key-vault-settings.png)
- Portal and real browser SDK demo: [developer portal](../FYP_EVIDENCE/screenshots/developer-portal-sdk-0.2.1.png)
- Node benchmark raw data: [JSON](benchmarks/quantx-sdk-benchmark.json), [CSV](benchmarks/quantx-sdk-benchmark.csv)
- Live browser benchmark raw data: [JSON](benchmarks/quantx-live-browser-benchmark.json), [CSV](benchmarks/quantx-live-browser-benchmark.csv)
- Scientific overview graph: [benchmark figure](benchmarks/quantx-sdk-benchmark.png)
- Clean independent npm installation and example/test output: [execution transcript](../FYP_EVIDENCE/sdk/independent-install-execution.txt)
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

The CI browser job and downloadable artifact have not yet been observed in a hosted run; publishing or pushing requires authorization. The remaining npm advisories belong to the `react-scripts` toolchain and need a separate build-tool migration or carefully tested overrides. The composed cryptographic protocol lacks independent audit. Groups/channels and calls remain outside direct-message E2EE; old direct history may remain plaintext. Session revocation, key rotation/history retention, forward secrecy, deployed multi-worker tests, and production proxy validation remain open. Historical 0.2.0 benchmark samples are single-host research measurements, not production service-level evidence. Selected standards vectors are not certification.
