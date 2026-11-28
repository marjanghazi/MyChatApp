<p align="center"><img src="frontend/public/favicon.svg" alt="QuantX logo" width="72"></p>

# QuantX

**Post-quantum secure communication and developer cryptography SDK**

Official title: **QuantX: Secure Communication Application**

QuantX is a research-oriented chat application and reusable cryptography SDK. New direct messages use ML-KEM-768, ML-DSA-65, and authenticated encryption in the browser; a FastAPI/PostgreSQL service relays and stores encrypted envelopes. The project demonstrates practical post-quantum communication on current computers. It has not received an independent security audit.

[![QuantX checks](https://github.com/marjanghazi/MyChatApp/actions/workflows/ci.yml/badge.svg)](https://github.com/marjanghazi/MyChatApp/actions/workflows/ci.yml) · SDK `0.2.1` (local release candidate) · Node.js `≥20.19` · Python `≥3.11`

[Install](#quick-start) · [SDK](#sdk-quick-start) · [Architecture](docs/ARCHITECTURE.md) · [Testing](docs/TESTING.md) · [Full documentation](#documentation)

## Project components

| Component | Purpose |
| --- | --- |
| **QuantX Chat** | Browser direct messaging with signed envelopes, encrypted direct-chat attachments, contact fingerprints, and an encrypted local identity vault. Accounts, groups, channels, and calls are present with the security boundaries below. |
| **QuantX PQC SDK** | Independent ESM package `@quantx/pqc-sdk` for browser and Node.js integrations, with TypeScript declarations and runnable examples. |
| **QuantX Developers** | In-app `/developers` portal with an entirely local two-identity cryptographic demonstration and SDK download. Start the app locally to open it. |

Long-lived public-key systems face future quantum-computing risks. QuantX explores standardized post-quantum primitives in a working application and makes the client implementation available to other developers. The chat application remains the primary final-year project.

## Security architecture

| Primitive | Role |
| --- | --- |
| ML-KEM-768 | Establishes a shared secret to wrap each direct-message content key. |
| ML-DSA-65 | Signs public identity bundles and direct-message envelopes. |
| HKDF-SHA256 | Derives wrapping keys from KEM output. |
| AES-256-GCM | Authenticates message and attachment ciphertext and vault records. |
| scrypt | Derives a local vault key from the user's vault password. |

```mermaid
flowchart LR
  subgraph A[Sender browser]
    UIA[QuantX Chat] --> SDK1[QuantX SDK]
    VA[(Encrypted private-key vault)] --> SDK1
  end
  subgraph S[Relay]
    API[FastAPI authorization and relay] --> DB[(PostgreSQL envelopes and metadata)]
  end
  subgraph B[Recipient browser]
    SDK2[QuantX SDK] --> UIB[QuantX Chat]
    VB[(Encrypted private-key vault)] --> SDK2
  end
  SDK1 -- signed encrypted envelope; encrypted attachment --> API
  API -- authorized ciphertext delivery --> SDK2
```

Sensitive message and attachment cryptography occurs at browser endpoints. The relay still sees account identifiers, public bundles, timestamps, routing information, and other metadata. See the [protocol](docs/CRYPTOGRAPHIC_PROTOCOL.md), [key management](docs/KEY_MANAGEMENT.md), and [threat model](docs/THREAT_MODEL.md).

## Quick start

Prerequisites: Node.js 20.19+ with npm, Python 3.11+ with `venv`, PostgreSQL, and a modern browser with Web Crypto and IndexedDB. Node 24 and Python 3.14 are used by CI. Commands run from the repository root on Linux/macOS.

```sh
git clone https://github.com/marjanghazi/MyChatApp.git
cd MyChatApp
npm ci
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r py_backend/requirements.txt
cp py_backend/.env.example py_backend/.env
cp frontend/.env.example frontend/.env
```

Edit `py_backend/.env`: set PostgreSQL connection details, a unique 32+ character `JWT_SECRET`, and non-template admin credentials. Create the configured database (the example is `quantx_db`):

```sh
createdb -h localhost -U postgres quantx_db
```

The backend applies the schema and numbered migrations at startup. Start it in one terminal, then the frontend in another:

```sh
npm run backend
npm run frontend
```

Open **http://localhost:3000** for development; the backend listens at **http://localhost:4000**. The built frontend is also served by FastAPI after `npm run build --workspace frontend`. On Windows, use `py -m venv .venv`, `.venv\Scripts\activate`, and run `python -m uvicorn app.main:app --app-dir py_backend --host 127.0.0.1 --port 4000` in place of the Bash backend launcher. See [installation guide](docs/INSTALLATION.md) and [deployment guidance](docs/DEPLOYMENT.md) for configuration detail.

## SDK quick start

The unpublished SDK is distributed as a local tarball. Its current release candidate is `@quantx/pqc-sdk@0.2.1`; the package supports Node.js 20.19+ and modern browsers with Web Crypto. Verify the [package checksum](sdk/artifacts/SHA256SUMS.txt), then install it in a separate project:

```sh
sha256sum -c sdk/artifacts/SHA256SUMS.txt
SDK_ARCHIVE="$(pwd)/sdk/artifacts/quantx-pqc-sdk-0.2.1.tgz"
SDK_EXAMPLE_DIR="$(mktemp -d)"
cd "$SDK_EXAMPLE_DIR"
npm init -y
npm install "$SDK_ARCHIVE"
node node_modules/@quantx/pqc-sdk/examples/node-roundtrip.mjs
```

The packaged, executable [round-trip example](sdk/quantx-pqc/examples/node-roundtrip.mjs) registers two in-memory identities, encrypts a message with `createQuantxPqcSdk().encryptMessage()`, and decrypts it with `decryptMessage()`. Production integrations must authenticate the public-bundle transport and independently compare contact safety numbers before trusting identity changes. The [SDK guide](sdk/quantx-pqc/README.md) documents the complete API, encrypted attachments, vault, errors, and backup. See [integration guidance](docs/SDK_INTEGRATION.md) and the [local portal](frontend/src/pages/DevelopersPage.jsx).

## Screenshots and evidence

| Chat and encrypted PDF | Developer cryptography portal | Locked identity vault |
| --- | --- | --- |
| ![Two-profile chat](FYP_EVIDENCE/screenshots/two-user-browser-a.png) | ![Developer portal](FYP_EVIDENCE/screenshots/developer-portal-sdk-0.2.1.png) | ![Locked vault](FYP_EVIDENCE/screenshots/private-key-vault-locked.png) |

These are genuine local test captures. The [FYP evidence index](FYP_EVIDENCE/README.md) links the recipient view, full screenshots, test results, diagrams, and benchmark data.

## Verification snapshot

The recorded local release-candidate run passed **42 backend/PostgreSQL tests**, the SDK suite including selected NIST/RFC vectors, frontend crypto and UI policy tests, the production build, and a two-profile Chromium flow. The browser flow included encrypted PDF recovery, vault lock/unlock, history recovery, replay rejection, and signature tampering. [Detailed test record](docs/TESTING.md). The badge above reports the *actual hosted* CI status; local success does not establish a hosted pass.

Single-host Node 24 / Intel Core i5-1235U research measurements from [raw data](docs/benchmarks/quantx-sdk-benchmark.json): ML-KEM encapsulation **1.051 ms**, ML-DSA signing **7.649 ms**, complete message encryption **16.655 ms**, and decryption **11.044 ms** mean latency. Sample sizes and methods vary and do not predict production performance. See the [benchmark figure](docs/benchmarks/quantx-sdk-benchmark.png).

## Security scope and limitations

New direct messages and direct-chat attachments use endpoint encryption. Older direct history may contain plaintext. Groups and channels are access-controlled but **not end-to-end encrypted**. Call signaling and media are outside the direct-message PQC protocol. The server observes metadata. The encrypted browser vault protects keys while locked, but same-origin scripts can access unlocked material. Identity verification uses first-use pinning and optional safety-number comparison; rotation, revocation, historical key retention, forward secrecy, and server-side session revocation remain open. This is an academic prototype without an independent audit or production-readiness claim. [Security record](docs/SECURITY_REMEDIATION.md) · [Remaining limitations](FYP_EVIDENCE/LIMITATIONS.md).

## Technology and repository

| Layer | Implementation |
| --- | --- |
| Frontend | React 19, JavaScript, Create React App |
| Backend / data | FastAPI, Python, PostgreSQL |
| PQC / browser crypto | `@noble/post-quantum` 0.6.1, Web Crypto, `@noble/hashes` 2.2.0 |
| Identity / authentication | Encrypted IndexedDB vault, Argon2 password hashing, JWT bearer access tokens |
| Verification | Python unittest, Node tests, Selenium/Chromium, GitHub Actions |

```text
frontend/          React app, developer portal, and browser tests
py_backend/        FastAPI service, migrations, and authorization tests
sdk/quantx-pqc/    Independent package, examples, vectors, benchmarks
sdk/artifacts/     Canonical release tarball and checksum
scripts/           Local test and benchmark runners
docs/              Architecture, protocol, operations, and test records
FYP_EVIDENCE/      Academic results, genuine captures, and diagrams
.github/workflows/ Hosted verification
```

## Academic project

**QuantX: Secure Communication Application** is a BS Computer Science final-year project at the **National University of Modern Languages, Multan Campus, Department of Computer Science**. Supervisor: **Mr. Saim**. Application credits: **M. Marjan Ghazi, M. Mudassir, and Faiq Riaz**. The work studies post-quantum communication, secure application design, and reusable developer tooling. The [FYP implementation update](docs/FYP_IMPLEMENTATION_UPDATE.md) maps verified changes to the official seven-chapter report structure.

## Documentation

[Installation](docs/INSTALLATION.md) · [Architecture](docs/ARCHITECTURE.md) · [Data flow](docs/PROJECT_DATA_FLOW.md) · [Cryptographic protocol](docs/CRYPTOGRAPHIC_PROTOCOL.md) · [SDK](sdk/quantx-pqc/README.md) · [API](docs/API_REFERENCE.md) · [Key management](docs/KEY_MANAGEMENT.md) · [Security](docs/SECURITY_REMEDIATION.md) · [Testing](docs/TESTING.md) · [Benchmarks](docs/benchmarks/quantx-sdk-benchmark.json) · [Deployment](docs/DEPLOYMENT.md) · [Migrations](docs/MIGRATION.md) · [FYP evidence](FYP_EVIDENCE/README.md) · [Changelog](CHANGELOG.md)
