# Dependency and security scan results

## npm audit

- Cached/offline `npm audit --offline --json`: **0 reported advisories** across 1,310 dependency entries in cached metadata.
- Fresh `npm audit --json`, attempted 2026-11-28: **not completed**. The npm registry request failed DNS resolution with `EAI_AGAIN registry.npmjs.org`; no updated advisory database was obtained.

## Other scanners

`pip-audit`, Bandit, Semgrep, Gitleaks, Trivy, and OSV-Scanner were not installed. No installation was attempted because network access was unavailable and adding unrelated tooling would alter the environment without enabling a scan.

These results do not support a finding-free claim. A fresh online audit and Python/source/secret scans remain release follow-up items when network access and scanner tooling are available.
