# Repository cleanup record — 2026-11-28

## Removed and consolidated

- Removed `FYP_EVIDENCE/source/` (19 copied source/workflow/test files). Each was either byte-identical to a live file or an outdated CI snapshot. Canonical source is in `frontend/`, `py_backend/`, `sdk/`, and `scripts/`; baseline commit `a5899ef1fb2b50abd27d31e2a6ac2de343d0bfb7` preserves the original snapshot.
- Removed `FYP_EVIDENCE/references/` (13 copied Markdown files). Technical records live in `docs/` and the repository root; the earlier README/progress snapshots remain in Git history.
- Removed five copied screenshots and a duplicate SDK install transcript from `docs/evidence/`. `FYP_EVIDENCE/screenshots/` holds the genuine images, and documentation links now point there. The checked images show synthetic E2E names and local demo content; no credentials or private keys were visible.
- Removed five duplicated raw benchmark/figure files from `FYP_EVIDENCE/benchmarks/`. `docs/benchmarks/` is authoritative. Moved the unique browser-latency figure there and moved its plotting script to `scripts/`.
- Removed the duplicate SDK archive, checksum, README, and three runnable examples from `FYP_EVIDENCE/sdk/`. The package source and examples are in `sdk/quantx-pqc/`; canonical archives and checksum are in `sdk/artifacts/`. The genuine independent-install transcript remains in the evidence directory.
- Moved the completed root task checkpoint to `docs/history/TASK_PROGRESS_0.2.0.md` so the landing page is not surrounded by temporary progress notes.
- Replaced the second FYP implementation memo with a link to the corrected canonical `docs/FYP_IMPLEMENTATION_UPDATE.md`.
- Removed two unused, commented-out classical provider modules and their commented registry entries after confirming no source import. The supported `pqc` suite and legacy database records were left intact.

## Deliberate retained copies and data

- `sdk/artifacts/quantx-pqc-sdk-0.2.0.tgz` and its portal download remain for the recorded 0.2.0 experiments and backward-compatible download links. Version 0.2.1 is the current unpublished package; the public download copy is byte-identical to its canonical artifact.
- Historical results, raw benchmark data, authentic screenshots, editable diagrams, the Word handbook, migrations, runtime media, database data, and local user configuration remain untouched.
- `scripts/build_fyp_evidence_archive.py` packages curated evidence with file hashes on demand. Its archive is ignored; no second permanent bundle is committed.

## Validation

See [testing](TESTING.md) and [scan results](../FYP_EVIDENCE/SCAN_RESULTS.md) for actual outcomes. Link checks, package checksums, and `git diff --check` are part of final verification. The hosted CI result remains unverified until the changes are authorized and pushed.
