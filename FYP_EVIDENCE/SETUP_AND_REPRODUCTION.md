# Setup and reproduction

Run application commands from the repository root. The evidence directory is a handoff bundle, not a replacement source checkout. Do not copy private `.env` files into the evidence bundle.

## Local application setup

Prerequisites: Node.js 20.19+ and npm, Python 3.10+ with `venv`, PostgreSQL with `uuid-ossp`, and a modern browser with Web Crypto and IndexedDB.

```sh
npm ci
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r py_backend/requirements.txt
cp py_backend/.env.example py_backend/.env
cp frontend/.env.example frontend/.env
```

Set a unique local database password, an administrator account, and a random backend-only `JWT_SECRET` of at least 32 characters in `py_backend/.env`. Keep both `.env` files private and out of version control. Create the database configured there (the example name is `quantx_db`) and ensure the PostgreSQL role can use `uuid-ossp`.

Build and start the app:

```sh
npm run build --workspace frontend
npm run backend
```

In a second terminal from the repository root:

```sh
npm run frontend
```

Open `http://localhost:3000`. The backend is at `http://localhost:4000`; migrations 1–4 apply on startup. The built React app is served by the backend when using the production/static app flow. See [deployment setup](references/DEPLOYMENT.md) and the repository [README](../README.md).

## Reproduce the recorded checks

```sh
./.venv/bin/python -m compileall -q py_backend/app py_backend/tests
./.venv/bin/python -m unittest discover -s py_backend/tests -v
npm run test:sdk
npm run test:crypto --workspace frontend
npm run test:ui-security --workspace frontend
npm run build --workspace frontend
npm run test:browser-sdk
/usr/bin/python3 scripts/phase2_live_test_runner.py
```

The live runner creates and removes its own temporary PostgreSQL cluster under `/tmp` and uses two isolated Chromium profiles; it does not need the project's `.env` or touch the configured/default database. It requires the documented PostgreSQL 18 binaries, system Chromium/chromedriver, Selenium, and system Python PostgreSQL bindings. A prior complete run passed 39 backend tests and the real two-profile flow; this packaging pass reuses that evidence instead of rerunning it.

## SDK package verification and examples

Verify the delivered archive from the repository root:

```sh
sha256sum -c sdk/artifacts/SHA256SUMS.txt
```

When verifying the consolidated evidence copy instead, run from `FYP_EVIDENCE/sdk/`:

```sh
sha256sum -c SHA256SUMS.txt
```

The portal serves `/downloads/quantx-pqc-sdk-0.2.0.tgz`; the browser smoke check is `npm run test:browser-sdk`. To install in a clean Node project, use the supplied archive path:

```sh
mkdir -p /tmp/quantx-sdk-independent
cd /tmp/quantx-sdk-independent
npm init -y
npm install /path/to/MyChatApp/FYP_EVIDENCE/sdk/quantx-pqc-sdk-0.2.0.tgz
node node_modules/@quantx/pqc-sdk/examples/node-roundtrip.mjs
node node_modules/@quantx/pqc-sdk/examples/encrypted-document.mjs
node node_modules/@quantx/pqc-sdk/examples/synthetic-enterprise-record.mjs
```

The independent install, three examples, and package tests already passed using local offline dependency archives. Initial dependency installation for a new checkout requires the package sources/cache available to npm and pip.

## Rebuild benchmark artifacts

```sh
npm run benchmark --workspace @quantx/pqc-sdk
python3 scripts/plot_sdk_benchmarks.py
```

The real-browser data is recorded by `scripts/phase2_live_test_runner.py`; do not overwrite it with synthetic measurements. Benchmark sample counts and methods are described in [testing results](references/TESTING.md).
