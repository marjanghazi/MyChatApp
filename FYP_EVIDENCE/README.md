# QuantX final-year project evidence

This directory preserves genuine results from the 2026-11-28 SDK 0.2.0 research run. The current SDK 0.2.1 release refreshes documentation and removes an unused commented provider; the active protocol is unchanged. Historic results retain their measured version and must not be relabeled as a new run.

| Evidence | Canonical location |
| --- | --- |
| Security remediation matrix | [SECURITY_REMEDIATION_MATRIX.md](SECURITY_REMEDIATION_MATRIX.md) |
| Backend, browser, SDK, and vector results | [TEST_RESULTS.md](TEST_RESULTS.md) |
| Scan attempts and limitations | [SCAN_RESULTS.md](SCAN_RESULTS.md) |
| Verified implementation changes | [IMPLEMENTATION_CHANGES.md](IMPLEMENTATION_CHANGES.md) |
| Genuine application and developer portal screenshots, including the current 0.2.1 portal | [screenshots/](screenshots/) |
| Raw SDK and browser benchmarks | [docs/benchmarks/](../docs/benchmarks/) |
| Editable architecture and cryptographic workflow diagrams | [diagrams/](diagrams/) |
| Independent SDK install transcript | [sdk/independent-install-execution.txt](sdk/independent-install-execution.txt) |
| Current SDK tarball and checksum | [sdk/artifacts/](../sdk/artifacts/) |
| Official seven-chapter FYP update map | [docs/FYP_IMPLEMENTATION_UPDATE.md](../docs/FYP_IMPLEMENTATION_UPDATE.md) |
| Reproduction commands | [SETUP_AND_REPRODUCTION.md](SETUP_AND_REPRODUCTION.md) |
| Versioned file checksums and source commit | [EVIDENCE_MANIFEST.json](EVIDENCE_MANIFEST.json) |
| Remaining limitations | [LIMITATIONS.md](LIMITATIONS.md) |

The academic report itself is not in this repository. `QUANTX_Project_Handbook.docx` is preserved unchanged. The evidence is for a research prototype; it does not establish production readiness, independent audit, or formal NIST certification.

## Source provenance

The duplicated `source/` snapshots and `references/` copies were removed. The authoritative implementation is the repository source at baseline commit `a5899ef1fb2b50abd27d31e2a6ac2de343d0bfb7` plus the current review changes. `docs/` contains the authoritative technical records; Git history retains the original frozen copies. Run [the reproduction commands](SETUP_AND_REPRODUCTION.md) from a checkout of the corresponding commit, not from copied source files.

## Release provenance

The original 0.2.0 archive remains in `sdk/artifacts/` and `frontend/public/downloads/` to reproduce the recorded portal/download evidence. The current 0.2.1 archive is in the same locations and covered by `sdk/artifacts/SHA256SUMS.txt`. Both remain unpublished. See [the SDK changelog](../sdk/quantx-pqc/CHANGELOG.md).
