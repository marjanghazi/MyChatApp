# QuantX FYP evidence — SDK 0.2.0 release candidate

This directory consolidates the existing verified release-candidate artifacts, test summaries, source documentation, diagrams, screenshots, benchmark data, runnable SDK examples, package tarball, and checksum. It is evidence for the defined local research-prototype scope; it does not establish production readiness, an independent audit, formal NIST validation, or complete security.

## Contents

- [Final remediation matrix](SECURITY_REMEDIATION_MATRIX.md) — all 21 original findings and explicit control status.
- [Test results](TEST_RESULTS.md) and [scan results](SCAN_RESULTS.md) — actual completed test outcomes and limits of fresh scanning.
- [Verified implementation changes](IMPLEMENTATION_CHANGES.md) and [remaining limitations](LIMITATIONS.md).
- [Abstract and Chapters 1–7 update map](FYP_IMPLEMENTATION_UPDATE.md).
- [Setup and reproduction commands](SETUP_AND_REPRODUCTION.md).
- `benchmarks/` — SDK and real-browser CSV/JSON data, existing scientific figure, and an additional browser-latency figure.
- `screenshots/` — genuine two-profile application, vault, and developer-portal captures from the completed Chromium runs.
- `diagrams/` — Markdown-renderable Mermaid diagrams and source files for system architecture, SDK architecture, and the direct-message cryptographic workflow.
- `source/` — reviewable snapshots of the security-sensitive routes, schemas, SDK implementation, migration, and tests.
- `sdk/` — `@quantx/pqc-sdk` 0.2.0 tarball, SHA-256 manifest, README, runnable examples, and independent-install transcript.
- `references/` — copies of the security, test, protocol, key-management, deployment, and integration records.

## Report availability

The academic report itself was not in the workspace. The only matching document found was `QUANTX_Project_Handbook.docx`; it was not modified. The implementation update gives explicit replacement guidance for the abstract and each of Chapters 1–7.

## Release identity

- Package: `@quantx/pqc-sdk@0.2.0`
- Archive: [SDK tarball](sdk/quantx-pqc-sdk-0.2.0.tgz)
- SHA-256: `0e0e5af5c39bee57f39f08005dbd08d2a33f42f9cb0cdad0873248c352f2e2d2`
- The repository artifact, portal-served download, checksum, docs, and screenshot refer to the same 0.2.0 package. It remains unpublished.
