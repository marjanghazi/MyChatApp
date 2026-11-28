from __future__ import annotations

import hashlib
import os
from contextlib import contextmanager
from pathlib import Path

import psycopg2
import psycopg2.extras
from psycopg2 import OperationalError
from psycopg2.pool import ThreadedConnectionPool


_POOL: ThreadedConnectionPool | None = None


def _dsn() -> str:
    database_url = os.getenv('DATABASE_URL', '').strip()
    if database_url:
        return database_url
    host = os.getenv('POSTGRES_HOST', 'localhost')
    port = os.getenv('POSTGRES_PORT', '5432')
    db = os.getenv('POSTGRES_DB', 'quantx_db')
    user = os.getenv('POSTGRES_USER', 'postgres')
    password = os.getenv('POSTGRES_PASSWORD', '')
    return f"host={host} port={port} dbname={db} user={user} password={password}"


def _pool() -> ThreadedConnectionPool:
    global _POOL
    if _POOL is None:
        min_conn = int(os.getenv('POSTGRES_POOL_MIN', '1'))
        max_conn = int(os.getenv('POSTGRES_POOL_MAX', '12'))
        # FastAPI runs synchronous route handlers in a worker thread pool.
        # SimpleConnectionPool is not thread-safe and can stall or hand the
        # same PostgreSQL connection to concurrent polling/send requests.
        _POOL = ThreadedConnectionPool(min_conn, max_conn, dsn=_dsn())
    return _POOL


@contextmanager
def get_conn():
    pool = _pool()
    conn = None
    try:
        conn = pool.getconn()
        with conn.cursor() as cur:
            cur.execute('SELECT 1')
        yield conn
    except OperationalError as exc:
        if conn is not None:
            pool.putconn(conn, close=True)
            conn = None
        raise RuntimeError('Database connection error. Check POSTGRES_* or DATABASE_URL settings.') from exc
    finally:
        if conn is not None:
            conn.rollback()  # Clear failed/unfinished transactions before reusing the connection.
            pool.putconn(conn)




def _apply_migrations() -> None:
    app_dir = Path(__file__).resolve().parent
    schema_path = app_dir / 'schema.sql'
    migration_dir = app_dir.parent / 'migrations'
    schema = schema_path.read_text(encoding='utf-8')
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute('''CREATE TABLE IF NOT EXISTS schema_migrations (
                version INTEGER PRIMARY KEY,
                name TEXT NOT NULL,
                checksum TEXT NOT NULL,
                applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )''')
            cur.execute('SELECT version,name,checksum FROM schema_migrations ORDER BY version')
            rows = cur.fetchall()
            applied = {row[0]: (row[1], row[2]) for row in rows}

            # The checked-in schema is the version 1 bootstrap snapshot. Apply
            # it once to an empty or previously unversioned database. Existing
            # databases are not dropped or truncated; the schema is idempotent.
            if not applied:
                cur.execute(schema)
                checksum = hashlib.sha256(schema.encode('utf-8')).hexdigest()
                cur.execute(
                    'INSERT INTO schema_migrations(version,name,checksum) VALUES (%s,%s,%s)',
                    (1, 'baseline_schema', checksum),
                )
                applied[1] = ('baseline_schema', checksum)
            elif 1 not in applied:
                raise RuntimeError('Database migration history is missing baseline version 1')
            elif applied[1] != ('baseline_schema', hashlib.sha256(schema.encode('utf-8')).hexdigest()):
                raise RuntimeError('Database baseline schema checksum does not match this release')

            expected_next = max(applied) + 1
            for migration_path in sorted(migration_dir.glob('[0-9][0-9][0-9][0-9]_*.sql')):
                version = int(migration_path.name[:4])
                migration_sql = migration_path.read_text(encoding='utf-8')
                checksum = hashlib.sha256(migration_sql.encode('utf-8')).hexdigest()
                if version in applied:
                    if applied[version] != (migration_path.stem, checksum):
                        raise RuntimeError(f'Database migration {version} checksum or name does not match this release')
                    continue
                if version != expected_next:
                    raise RuntimeError(f'Database migration sequence is missing version {expected_next}')
                cur.execute(migration_sql)
                cur.execute(
                    'INSERT INTO schema_migrations(version,name,checksum) VALUES (%s,%s,%s)',
                    (version, migration_path.stem, checksum),
                )
                applied[version] = (migration_path.stem, checksum)
                expected_next += 1
        conn.commit()


def init_db() -> None:
    _apply_migrations()


def _adapt_param(value):
    if isinstance(value, dict):
        return psycopg2.extras.Json(value)
    return value


def _adapt_params(params: tuple) -> tuple:
    return tuple(_adapt_param(v) for v in params)


def q(query: str, params: tuple = (), fetch: str | None = None):
    with get_conn() as conn:
        with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
            cur.execute(query, _adapt_params(params))
            rows = None
            if fetch == 'one':
                rows = cur.fetchone()
            elif fetch == 'all':
                rows = cur.fetchall()
        conn.commit()
    return rows


def db_healthcheck() -> dict:
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute('SELECT current_database(), current_user')
            db_name, db_user = cur.fetchone()
    return {'ok': True, 'database': db_name, 'user': db_user}
