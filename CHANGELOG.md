# Changelog

## 0.2.0 — 2026-11-28

- Stabilized authentication, route-level authorization, constrained media access, call-session validation, and privacy-minimized administration; added explicit route policy tests.
- Added PostgreSQL-backed shared rate-limit counters and migration 4, with live concurrent-request coverage.
- Built the local, unpublished `@quantx/pqc-sdk` 0.2.0 tarball with encrypted identity vault, legacy migration, backup/import, safety numbers, three runnable examples, tests, and selected cryptographic vectors.
- Refactored direct-message and attachment operations to use the SDK; added the local browser demo and downloadable package to `/developers`.
- Added restrictive CSP/security headers, direct-message E2EE labeling, and clear group/channel encryption warnings.
- Added isolated PostgreSQL/two-profile Chromium verification, SDK and browser benchmarks, reproducible evidence, and FYP implementation notes.
- Added GitHub Actions checks for Python/PostgreSQL, SDK/frontend policy tests, production build, and an unpublished SDK artifact. The hosted workflow has not yet been run.
- Production deployment, full group/channel E2EE, a deployed multi-worker rate-limit test, independent security review, fresh online scans, and full Chromium E2E in CI remain open; see `docs/SECURITY_REMEDIATION.md`.
