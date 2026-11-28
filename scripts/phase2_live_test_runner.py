"""Run live PostgreSQL authorization tests and two-context Chromium E2E safely.

This runner creates a new temporary PostgreSQL cluster under the OS temp
directory, gives the application synthetic test configuration, and stops and
removes that cluster when the run ends. It never reads the repository .env or
connects to an existing database.
"""

from __future__ import annotations

import os
import http.client
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from contextlib import closing
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
PG_BIN = Path('/usr/lib/postgresql/18/bin')
PYTHON = ROOT / '.venv' / 'bin' / 'python'


def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as candidate:
        candidate.bind(('127.0.0.1', 0))
        return candidate.getsockname()[1]


def run(command: list[str], *, cwd: Path = ROOT, env=None, timeout=900) -> subprocess.CompletedProcess:
    result = subprocess.run(command, cwd=cwd, env=env, text=True, capture_output=True, timeout=timeout)
    if result.stdout:
        print(result.stdout, end='')
    if result.stderr:
        print(result.stderr, end='', file=sys.stderr)
    if result.returncode:
        raise RuntimeError(f'Command failed with exit code {result.returncode}: {Path(command[0]).name}')
    return result


def main() -> int:
    if not PYTHON.is_file():
        raise RuntimeError('Project .venv Python is missing')
    if not PG_BIN.joinpath('initdb').is_file():
        raise RuntimeError('PostgreSQL 18 initdb was not found at the configured system path')

    temp_root = Path(tempfile.mkdtemp(prefix='quantx-phase2-live-'))
    data_dir = temp_root / 'postgres-data'
    socket_dir = temp_root / 'postgres-socket'
    media_dir = temp_root / 'media'
    socket_dir.mkdir()
    media_dir.mkdir()
    pg_port = free_port()
    app_port = free_port()
    database_url = f'host=127.0.0.1 port={pg_port} dbname=quantx_live_test user={os.getenv("USER", "marjan")}'
    pg_started = False
    backend: subprocess.Popen | None = None
    backend_log_path = temp_root / 'backend.log'

    try:
        run([str(PG_BIN / 'initdb'), '-D', str(data_dir), '-U', os.getenv('USER', 'marjan'), '--auth=trust'], timeout=120)
        run([
            str(PG_BIN / 'pg_ctl'), '-D', str(data_dir), '-l', str(temp_root / 'postgres.log'),
            '-o', f"-h 127.0.0.1 -p {pg_port} -c unix_socket_directories={socket_dir}", 'start',
        ], timeout=60)
        pg_started = True
        run([
            str(PG_BIN / 'createdb'), '-h', '127.0.0.1', '-p', str(pg_port),
            '-U', os.getenv('USER', 'marjan'), 'quantx_live_test',
        ], timeout=30)

        test_env = os.environ.copy()
        test_env['QUANTX_TEST_DATABASE_URL'] = database_url
        run([str(PYTHON), '-m', 'unittest', 'discover', '-s', 'py_backend/tests', '-v'], env=test_env, timeout=900)

        server_env = os.environ.copy()
        server_env.update({
            'DATABASE_URL': database_url,
            'JWT_SECRET': secrets.token_urlsafe(48),
            'JWT_TTL_MINUTES': '15',
            'ADMIN_EMAIL': 'quantx-phase2-admin@example.invalid',
            'ADMIN_PASSWORD': secrets.token_urlsafe(24),
            'CORS_ORIGINS': f'http://127.0.0.1:{app_port}',
            'LOCAL_MEDIA_ROOT': str(media_dir),
            'POSTGRES_POOL_MIN': '1',
            'POSTGRES_POOL_MAX': '8',
            'ENVIRONMENT': 'development',
            'RATE_LIMIT_BACKEND': 'postgres',
        })
        backend_log = backend_log_path.open('w', encoding='utf-8')
        backend = subprocess.Popen(
            [str(PYTHON), '-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', str(app_port)],
            cwd=ROOT / 'py_backend', env=server_env, stdout=backend_log, stderr=subprocess.STDOUT,
        )
        base_url = f'http://127.0.0.1:{app_port}'
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            if backend.poll() is not None:
                lines = backend_log_path.read_text(encoding='utf-8', errors='replace').splitlines()
                safe_tail = []
                for line in lines[-16:]:
                    for secret_key in ('JWT_SECRET', 'ADMIN_PASSWORD'):
                        line = line.replace(server_env[secret_key], '[redacted]')
                    line = line.replace(database_url, '[isolated test database]')
                    safe_tail.append(line)
                raise RuntimeError('FastAPI exited before becoming healthy. Safe log tail:\n' + '\n'.join(safe_tail))
            try:
                with closing(http.client.HTTPConnection('127.0.0.1', app_port, timeout=2)) as connection:
                    connection.request('GET', '/api/health/db')
                    response = connection.getresponse()
                    if response.status == 200:
                        break
            except (OSError, http.client.HTTPException):
                pass
            time.sleep(0.25)
        else:
            raise RuntimeError('FastAPI did not become healthy with the isolated PostgreSQL database')

        browser_env = os.environ.copy()
        browser_env['QUANTX_TEST_DATABASE_URL'] = database_url
        browser_env['QUANTX_BASE_URL'] = base_url
        browser_env['QUANTX_EVIDENCE_DIR'] = str(temp_root / 'screenshots')
        browser_env['QUANTX_BENCHMARK_DIR'] = str(temp_root / 'benchmarks')
        run(['/usr/bin/python3', 'frontend/tests/app_e2e_chromium.py'], env=browser_env, timeout=900)
        print('Live PostgreSQL and two-context browser integration run completed.')
        return 0
    finally:
        if backend is not None:
            backend.terminate()
            try:
                backend.wait(timeout=10)
            except subprocess.TimeoutExpired:
                backend.kill()
                backend.wait(timeout=5)
        if pg_started:
            subprocess.run([str(PG_BIN / 'pg_ctl'), '-D', str(data_dir), 'stop', '-m', 'fast'],
                           capture_output=True, text=True, timeout=30)
        shutil.rmtree(temp_root, ignore_errors=True)


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except Exception as error:
        # Do not dump subprocess environments or backend logs. The test DB is
        # synthetic and temporary, but failures only need a short summary here.
        print(f'Live test runner failed: {error}', file=sys.stderr)
        raise SystemExit(1)
