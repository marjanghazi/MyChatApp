"""Configurable process-local sliding or PostgreSQL-shared fixed-window counters."""
import hashlib
import os
import threading
import time
from collections import defaultdict, deque

from fastapi import HTTPException

_lock = threading.Lock()
_events: dict[str, deque[float]] = defaultdict(deque)
_postgres_calls = 0


def _rate_limit_backend() -> str:
    backend = os.getenv('RATE_LIMIT_BACKEND', 'process').strip().lower()
    if backend not in {'process', 'postgres'}:
        raise RuntimeError('RATE_LIMIT_BACKEND must be either process or postgres')
    if os.getenv('ENVIRONMENT', 'development').strip().lower() == 'production' and backend != 'postgres':
        raise RuntimeError('Production requires the shared PostgreSQL rate-limit backend')
    return backend


def _reject(detail: str, retry_after: int) -> None:
    raise HTTPException(status_code=429, detail=detail, headers={'Retry-After': str(max(1, retry_after))})


def _enforce_process(key: str, *, limit: int, window_seconds: int, detail: str) -> None:
    now = time.monotonic()
    with _lock:
        events = _events[key]
        while events and now - events[0] > window_seconds:
            events.popleft()
        if len(events) >= limit:
            _reject(detail, window_seconds)
        events.append(now)


def _enforce_postgres(key: str, *, limit: int, window_seconds: int, detail: str) -> None:
    global _postgres_calls
    if len(key) > 512 or limit < 1 or window_seconds < 1:
        raise ValueError('Invalid rate-limit key or window')
    # Imported lazily so pure unit tests and process-local development do not
    # initialize database connections just by importing the app.
    from app.db import get_conn
    bucket_id = hashlib.sha256(key.encode('utf-8')).hexdigest()

    try:
        with get_conn() as conn:
            with conn.cursor() as cursor:
                cursor.execute(
                    '''INSERT INTO rate_limit_buckets(bucket_key,window_start,hits)
                       VALUES (
                         %s,
                         to_timestamp(floor(extract(epoch from statement_timestamp()) / %s) * %s),
                         1
                       )
                       ON CONFLICT(bucket_key) DO UPDATE SET
                         window_start = CASE
                           WHEN rate_limit_buckets.window_start < EXCLUDED.window_start THEN EXCLUDED.window_start
                           ELSE rate_limit_buckets.window_start
                         END,
                         hits = CASE
                           WHEN rate_limit_buckets.window_start < EXCLUDED.window_start THEN 1
                           ELSE rate_limit_buckets.hits + 1
                         END,
                         updated_at = now()
                       RETURNING hits''',
                    (bucket_id, window_seconds, window_seconds),
                )
                hits = cursor.fetchone()[0]
                if hits > limit:
                    _reject(detail, window_seconds)
                conn.commit()
                with _lock:
                    _postgres_calls += 1
                    cleanup = _postgres_calls % 128 == 0
                if cleanup:
                    cursor.execute("DELETE FROM rate_limit_buckets WHERE window_start < now() - interval '1 day'")
                    conn.commit()
    except HTTPException:
        raise
    except Exception as exc:
        # Shared-mode failure is closed: callers receive a retryable 503, and
        # production cannot silently fall back to per-worker local counters.
        raise HTTPException(
            status_code=503,
            detail='Shared request limiter is temporarily unavailable',
            headers={'Retry-After': '5'},
        ) from exc


def enforce_rate_limit(key: str, *, limit: int, window_seconds: int, detail: str = 'Request rate limit exceeded') -> None:
    backend = _rate_limit_backend()
    if backend == 'postgres':
        _enforce_postgres(key, limit=limit, window_seconds=window_seconds, detail=detail)
    else:
        _enforce_process(key, limit=limit, window_seconds=window_seconds, detail=detail)
