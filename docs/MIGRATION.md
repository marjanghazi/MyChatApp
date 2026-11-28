# PostgreSQL migrations

`py_backend/app/schema.sql` is the version 1 bootstrap snapshot. It runs once when an empty or previously unversioned application database first starts. Applied versions and SHA-256 checksums are stored in `schema_migrations`.

Numbered incremental migrations live in `py_backend/migrations/` and run in ascending order after the baseline:

| Version | Purpose |
| --- | --- |
| 1 | Baseline bootstrap from `app/schema.sql` |
| 2 | Compatibility column and E2EE replay-index objects for older schemas |
| 3 | `private_media_bindings` for sender-authorized legacy attachment recovery |
| 4 | Shared PostgreSQL rate-limit buckets for multi-worker deployments |

`app.db.init_db()` checks migration names, versions, and file checksums on startup. It rejects gaps or changed applied migrations. To evolve the schema, add the next numbered SQL file; do not edit a migration already applied to a database. Statements should be additive and rerunnable where practical. The initial unversioned upgrade runs the existing idempotent schema bootstrap once, then records and applies incremental migrations. Every migration runs in one PostgreSQL transaction with its version record.

## Safe development and integration setup

The reproducible live-test runner creates a brand-new temporary cluster and test database, runs all migrations, and removes only that cluster after the test process exits:

```sh
python3 scripts/phase2_live_test_runner.py
```

It does not use project `.env` credentials or touch the configured/default PostgreSQL cluster. For an existing database, keep using the application's normal `DATABASE_URL`; take a verified backup before the first startup that introduces a migration. The normal startup never drops or truncates application data.

## Backup and restore

Before upgrading a persistent database, create a logical backup and verify it can be listed or restored into a separate database:

```sh
pg_dump --format=custom --file=quantx-before-upgrade.dump "$DATABASE_URL"
pg_restore --list quantx-before-upgrade.dump
```

Protect the backup because it contains account records, metadata, ciphertext, and key-directory material. Store it outside the web root with restricted access and a retention policy. Test restore into an isolated database before relying on it.

## Rollback guidance

There is no automatic down-migration. Roll back application code while retaining additive tables and columns unless a reviewed data migration explicitly proves removal is safe. `private_media_bindings` maps preserved files to authorized message threads; dropping that table removes the explicit recovery associations and is not a safe default rollback. Keep it and the uploaded files during application rollback. Restore a pre-upgrade backup only as an operator-controlled recovery action after evaluating writes made since the backup.
