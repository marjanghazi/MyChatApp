# Local deployment and configuration

## Development prerequisites

- Node.js 20.19 or newer and npm.
- Python with a virtual-environment module.
- PostgreSQL and the `uuid-ossp` extension required by the schema.
- A modern browser with Web Crypto and IndexedDB.

Copy `py_backend/.env.example` to `py_backend/.env`, then set a unique random `JWT_SECRET` of at least 32 characters, a unique administrator email/password, and database connection settings. Keep `.env` files out of version control. Set `CORS_ORIGINS` to exact trusted origins; development defaults are restricted to localhost. Use HTTPS and a same-origin reverse proxy in deployments.

Install and start locally using the commands in the root [README](../README.md). The backend serves the built React application and `/api` routes; the development server proxies `/api` to localhost port 4000.

## Database behavior

`app.db.init_db()` applies the version 1 bootstrap once to an empty or previously unversioned database, then executes numbered, checksummed migrations in `py_backend/migrations/`. Startup rejects migration gaps or changed checksums. The migration set is additive and does not drop or truncate application tables. Back up and verify restore before upgrading any persistent database; see [migration notes](MIGRATION.md).

## Production limitations

This repository does not include a production reverse proxy, TLS termination, container deployment, structured centralized audit pipeline, object-storage configuration, or tested backup restore. A GitHub Actions workflow runs backend tests against PostgreSQL and Node SDK/frontend checks, then uploads an unpublished SDK package artifact; its hosted run has not yet been verified, and it does not run the full Chromium application E2E or security scans. Do not expose the development configuration to the internet. PostgreSQL-backed request counters are available for multi-worker use and are required when `ENVIRONMENT=production`; they fail closed with HTTP 503 if unavailable. Review trusted-proxy handling, CSP/security headers, secret rotation, monitoring, filesystem permissions, and database least privilege before deployment.
