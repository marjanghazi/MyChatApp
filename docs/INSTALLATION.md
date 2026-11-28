# Local installation

QuantX requires Node.js 20.19+ and npm, Python 3.11+ with virtual environments, PostgreSQL, and a browser with Web Crypto and IndexedDB. Node 24 and Python 3.14 are used by CI. PostgreSQL must permit the configured role to create schema objects and the `uuid-ossp` extension.

## Fresh checkout

From the repository root on Linux or macOS:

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

On Windows PowerShell, use `py -m venv .venv`, `.venv\Scripts\Activate.ps1`, and `Copy-Item` for the two `.env.example` files. Use `python -m pip install -r py_backend/requirements.txt` after activating the environment.

Edit `py_backend/.env` before starting. Set the database name, role, and password; generate a random `JWT_SECRET` of at least 32 characters; replace the admin email/password placeholders. Keep this file private. `frontend/.env` defaults to the React development proxy, so its `REACT_APP_API_BASE_URL` can remain empty for local work. Browser `REACT_APP_` variables are public build inputs and must not hold secrets.

Create only the database named in your configuration. For the template's default name, after PostgreSQL is running:

```sh
createdb -h localhost -U postgres quantx_db
```

Use your configured role instead of `postgres` if different. If the database already exists, keep it; never drop it to run an upgrade. The backend applies the baseline and numbered additive migrations on startup and checks their recorded hashes. Back up persistent data before upgrades; see [migration guidance](MIGRATION.md).

## Run the app

Start the backend in one terminal from the repository root:

```sh
npm run backend
```

On Windows, activate the virtual environment, run `cd py_backend`, then `python -m uvicorn app.main:app --host 127.0.0.1 --port 4000 --reload` instead of the Bash launcher.

Start the frontend in another terminal from the repository root:

```sh
npm run frontend
```

Open [http://localhost:3000](http://localhost:3000) for QuantX Chat and [http://localhost:3000/developers](http://localhost:3000/developers) for the local SDK demonstration. The API and health route are at `http://localhost:4000` and `http://localhost:4000/api/health/db`. Build the static frontend with `npm run build --workspace frontend` to let FastAPI serve it directly at port 4000. Microphone/camera access and browser cryptography require a secure context: use `localhost` locally and HTTPS when deployed.

## Verify a new checkout

Install test dependencies with `python -m pip install -r py_backend/requirements-dev.txt`. Then follow [the test commands](TESTING.md), including the isolated PostgreSQL/browser runner. The live runner creates a disposable cluster and synthetic accounts; it does not read your `.env` or touch your configured database.

The current SDK is an unpublished local tarball. Its [independent install instructions](../sdk/quantx-pqc/README.md) and [SHA-256 manifest](../sdk/artifacts/SHA256SUMS.txt) are separate from application setup. See [deployment guidance](DEPLOYMENT.md) for proxy, storage, and operations notes.
