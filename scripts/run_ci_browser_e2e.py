"""Run the existing two-profile browser test against CI's disposable PostgreSQL service."""

import http.client
import os
import subprocess
import sys
import time
from contextlib import closing
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
BASE_URL = os.environ.get('QUANTX_BASE_URL', 'http://127.0.0.1:4001').rstrip('/')


def main():
    required = ('QUANTX_TEST_DATABASE_URL', 'DATABASE_URL', 'JWT_SECRET',
                'QUANTX_CHROMIUM', 'QUANTX_CHROMEDRIVER')
    missing = [name for name in required if not os.environ.get(name)]
    if missing:
        raise RuntimeError('Missing CI test configuration: ' + ', '.join(missing))
    if os.environ['DATABASE_URL'] != os.environ['QUANTX_TEST_DATABASE_URL']:
        raise RuntimeError('Browser test must use the disposable CI test database')
    if BASE_URL != 'http://127.0.0.1:4001':
        raise RuntimeError('CI browser test must target its loopback backend')

    server = subprocess.Popen(
        [sys.executable, '-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '4001'],
        cwd=ROOT / 'py_backend', env=os.environ.copy(),
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    try:
        for _ in range(120):
            if server.poll() is not None:
                raise RuntimeError('CI backend exited before becoming healthy')
            try:
                with closing(http.client.HTTPConnection('127.0.0.1', 4001, timeout=2)) as connection:
                    connection.request('GET', '/api/health/db')
                    response = connection.getresponse()
                    if response.status == 200:
                        break
            except (OSError, http.client.HTTPException):
                pass
            time.sleep(0.5)
        else:
            raise RuntimeError('CI backend did not become healthy')
        subprocess.run([sys.executable, 'frontend/tests/app_e2e_chromium.py'],
                       cwd=ROOT, env=os.environ.copy(), check=True, timeout=900)
    finally:
        server.terminate()
        try:
            server.wait(timeout=10)
        except subprocess.TimeoutExpired:
            server.kill()
            server.wait(timeout=5)


if __name__ == '__main__':
    main()
