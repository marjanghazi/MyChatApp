# Security scan results — 2026-11-28

These are fresh local scans. Scanner JSON reports are kept outside the repository under `/tmp` because they can contain sensitive context. Results do not replace an independent security review.

| Scan | Result | Triage |
| --- | --- | --- |
| `npm audit --json` against the original lockfile | 52 advisories: 3 critical, 30 high, 9 moderate, 10 low | The prior cached/offline report of zero was incomplete. |
| `npm audit fix`, then fresh online `npm audit --json` | **26 remain: 0 critical, 13 high, 4 moderate, 9 low** | Safe transitive updates removed all three critical reports. Remaining advisories are in the Create React App / `react-scripts` build and dev-server dependency tree. `npm audit fix --force` proposes `react-scripts@0.0.0`, which would break the build; it was not applied. A tested tooling migration or targeted overrides remain needed. |
| `pip-audit -r py_backend/requirements-dev.txt` | **No known vulnerabilities** after updates | Replaced `python-jose`/`ecdsa` with PyJWT, removed unused PyNaCl and cryptography dependencies, and upgraded FastAPI/Starlette, python-multipart, and python-dotenv. Authentication and live browser tests passed after the changes. |
| `bandit -r py_backend/app` | 3 medium warnings, all B608 in `admin.py` | Reviewed: SQL fragments in `update_user` are selected from fixed server-owned column names, while all user values use parameters. `crypto_messages` interpolates a fixed server-owned predicate and parameterizes pagination. No request text is interpolated into SQL. |
| Semgrep 1.187.0, `p/default`, telemetry off | **0 findings** | 455 rules ran on 153 application, SDK, and script source files, including untracked new scripts. One file over 1 MB was skipped. This is a scoped static scan, not a whole-repository proof. |
| Gitleaks 8.30.1, redacted full Git history | 7 matches across 203 commits | Six matches are public test vectors or code identifiers. One is a Firebase client API identifier in a retired historical file; verify its cloud restrictions and rotate/revoke it if still active. History was not rewritten. |
| Gitleaks 8.30.1, redacted working directory | 8 matches after the evidence manifest was generated | Seven are public test vectors, code identifiers, or SHA-256 checksums in the new evidence manifest. One is a JWT secret in ignored local `py_backend/.env`; the file is **not tracked** and no value was printed or changed. The curated archive was verified to exclude `.env` paths. |

The original online npm audit attempt inside the sandbox failed DNS resolution; the escalated retry succeeded. The Gitleaks release archive's SHA-256 matched the publisher's checksum before execution. No credentials, keys, or token values are included in this record. The remaining npm advisories, possible historical cloud-key exposure, and unaudited application protocol remain explicit follow-up work.
