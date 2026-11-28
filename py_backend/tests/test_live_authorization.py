"""PostgreSQL-backed route regressions for the isolated QuantX test database.

Run only with QUANTX_TEST_DATABASE_URL pointing at a disposable database whose
name contains ``test``. The suite creates uniquely named synthetic accounts
and never truncates or resets database contents.
"""

from __future__ import annotations

import os
import sys
import tempfile
import unittest
import hashlib
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4


class LiveAuthorizationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        dsn = os.environ.get('QUANTX_TEST_DATABASE_URL', '').strip()
        if not dsn:
            raise unittest.SkipTest('Set QUANTX_TEST_DATABASE_URL to an isolated disposable PostgreSQL database')

        sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
        import psycopg2

        with psycopg2.connect(dsn) as conn, conn.cursor() as cur:
            cur.execute('SELECT current_database()')
            database_name = cur.fetchone()[0]
        if 'test' not in database_name.lower():
            raise unittest.SkipTest('Refusing live authorization tests unless the database name contains "test"')

        os.environ['DATABASE_URL'] = dsn
        os.environ['JWT_SECRET'] = 'quantx-phase2-live-test-secret-9f1b736a'
        os.environ['JWT_TTL_MINUTES'] = '15'
        os.environ['ADMIN_EMAIL'] = 'phase2-admin@example.invalid'
        os.environ['ADMIN_PASSWORD'] = 'phase2-only-admin-password-9f1b736a'

        from fastapi.testclient import TestClient
        from app.main import app
        from app.db import init_db, q
        from app.routes import auth as auth_routes, media
        from app.security.jwt_service import JwtService

        # The unit suite imports app.main under a mocked init_db before this
        # class runs. Force the real bootstrap against this explicitly guarded
        # test database and refresh auth's import-time JWT service config.
        init_db()
        auth_routes.jwt_service = JwtService(secret=os.environ['JWT_SECRET'], ttl_minutes=15)
        cls.client = TestClient(app)
        cls.q = staticmethod(q)
        cls.media = media
        cls.JwtService = JwtService
        cls.secret = os.environ['JWT_SECRET']
        cls.users = {}
        run_id = uuid4().hex[:12]
        phone_suffix = str(uuid4().int)[:7]
        for key, label, suffix in (('a', 'Alice', '1'), ('b', 'Bob', '2'), ('c', 'Casey', '3')):
            response = cls.client.post('/api/auth/register', json={
                'email': f'{key}-{run_id}@example.invalid',
                'password': 'temporary-test-password',
                'displayName': f'{label} Phase2',
                'phoneNumber': f'+92300{phone_suffix[:-1]}{suffix}',
            })
            if response.status_code != 201:
                raise AssertionError(f'Synthetic account setup failed with HTTP {response.status_code}')
            cls.users[key] = response.json()['user']

    def setUp(self):
        self.media_dir = tempfile.TemporaryDirectory(prefix='quantx-live-media-')
        self.media_patch = patch.object(self.media, 'LOCAL_MEDIA_ROOT', Path(self.media_dir.name))
        self.media_patch.start()

    def tearDown(self):
        self.media_patch.stop()
        self.media_dir.cleanup()

    @classmethod
    def auth(cls, key):
        return {'Authorization': f"Bearer {cls.users[key]['idToken']}"}

    @classmethod
    def pair_id(cls, left, right):
        return '_'.join(sorted((cls.users[left]['uid'], cls.users[right]['uid'])))

    def ensure_conversation(self, left, right):
        participants = [self.users[left]['uid'], self.users[right]['uid']]
        conversation_id = '_'.join(sorted(participants))
        self.q(
            '''INSERT INTO conversations(id,participants,participant_phones)
               VALUES (%s,%s,%s) ON CONFLICT(id) DO UPDATE SET participants=EXCLUDED.participants''',
            (conversation_id, participants, ['', '']),
        )
        return conversation_id

    def insert_message(self, thread_type, thread_id, sender_key, recipient_key=None):
        sender = self.users[sender_key]['uid']
        recipient = self.users[recipient_key]['uid'] if recipient_key else None
        return self.q(
            '''INSERT INTO messages(thread_type,thread_id,sender_id,receiver_id,body)
               VALUES (%s,%s,%s,%s,%s) RETURNING id''',
            (thread_type, thread_id, sender, recipient, {'authorization_test_record': True}), fetch='one',
        )['id']

    def test_authentication_expiry_ownership_and_admin_authorization_are_live(self):
        alice = self.users['a']['uid']
        bob = self.users['b']['uid']
        self.assertEqual(self.client.get(f'/api/users/{alice}/profile').status_code, 401)
        self.assertEqual(self.client.get(f'/api/users/{alice}/profile', headers=self.auth('a')).status_code, 200)
        self.assertEqual(self.client.get(f'/api/users/{bob}/profile', headers=self.auth('a')).status_code, 403)

        expired = self.JwtService(self.secret, ttl_minutes=-1).issue_access_token(user_id=alice, device_id='expired-device')
        self.assertEqual(self.client.get(f'/api/users/{alice}/profile', headers={'Authorization': f'Bearer {expired}'}).status_code, 401)
        self.assertEqual(self.client.get('/api/admin/users', headers=self.auth('a')).status_code, 401)
        admin_login = self.client.post('/api/admin/login', json={
            'email': os.environ['ADMIN_EMAIL'], 'password': os.environ['ADMIN_PASSWORD'],
        })
        self.assertEqual(admin_login.status_code, 200)
        self.assertEqual(self.client.get('/api/admin/users', headers={'Authorization': f"Bearer {admin_login.json()['token']}"}).status_code, 200)

    def test_numbered_migrations_are_recorded_and_idempotent(self):
        from app.db import init_db

        first = self.q('SELECT version,name,checksum FROM schema_migrations ORDER BY version', fetch='all')
        init_db()
        second = self.q('SELECT version,name,checksum FROM schema_migrations ORDER BY version', fetch='all')
        self.assertEqual(first, second)
        self.assertEqual([row['version'] for row in second], [1, 2, 3, 4])
        self.assertIn('private_media_bindings', self.q(
            "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name='private_media_bindings'",
            fetch='one',
        )['table_name'])
        self.assertIn('rate_limit_buckets', self.q(
            "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name='rate_limit_buckets'",
            fetch='one',
        )['table_name'])

    def test_postgres_rate_limit_is_shared_and_atomic_across_threads(self):
        from fastapi import HTTPException
        from app.security.rate_limit import enforce_rate_limit

        key = f'live-concurrency:{uuid4().hex}'
        workers = 12
        start = Barrier(workers)

        def attempt():
            start.wait(timeout=10)
            try:
                enforce_rate_limit(key, limit=5, window_seconds=60, detail='test limit')
                return 200
            except HTTPException as error:
                return error.status_code

        with patch.dict(os.environ, {'RATE_LIMIT_BACKEND': 'postgres'}):
            with ThreadPoolExecutor(max_workers=workers) as pool:
                statuses = list(pool.map(lambda _: attempt(), range(workers)))

        self.assertEqual(statuses.count(200), 5)
        self.assertEqual(statuses.count(429), workers - 5)
        self.assertEqual(self.q(
            'SELECT hits FROM rate_limit_buckets WHERE bucket_key=%s',
            (hashlib.sha256(key.encode('utf-8')).hexdigest(),), fetch='one',
        )['hits'], 5)
        self.assertIsNone(self.q(
            'SELECT bucket_key FROM rate_limit_buckets WHERE bucket_key=%s', (key,), fetch='one',
        ))

    def test_media_binding_limits_access_to_the_exact_live_thread(self):
        direct_ab = self.ensure_conversation('a', 'b')
        # Casey shares a different conversation with the attachment owner.
        self.ensure_conversation('a', 'c')
        message_id = self.insert_message('direct', direct_ab, 'a', 'b')
        storage_path = f"attachments/{self.users['a']['uid']}/legacy.jpg"
        file_path = Path(self.media_dir.name) / storage_path
        file_path.parent.mkdir(parents=True)
        file_path.write_bytes(b'old encrypted attachment bytes')

        unbound = self.client.get(f'/api/media/local/{storage_path}', headers=self.auth('b'))
        self.assertEqual(unbound.status_code, 404)
        binding = self.client.post('/api/media/legacy-bindings', json={
            'storagePath': storage_path, 'messageId': str(message_id),
        }, headers=self.auth('a'))
        self.assertEqual(binding.status_code, 200)

        allowed = self.client.get(f'/api/media/local/{storage_path}', headers=self.auth('b'))
        self.assertEqual((allowed.status_code, allowed.content), (200, b'old encrypted attachment bytes'))
        self.assertEqual(self.client.get(f'/api/media/local/{storage_path}', headers=self.auth('c')).status_code, 404)
        self.assertEqual(self.client.get(f'/api/media/local/{storage_path}').status_code, 401)

        traversal = self.client.get('/api/media/local/attachments%2F..%2F..%2Fsecret.jpg', headers=self.auth('b'))
        self.assertEqual(traversal.status_code, 403)

    def test_group_member_removal_and_admin_role_are_enforced_against_postgres(self):
        alice, bob, casey = (self.users[key]['uid'] for key in ('a', 'b', 'c'))
        group = self.q(
            '''INSERT INTO groups(name,member_ids,admins,created_by)
               VALUES (%s,%s,%s,%s) RETURNING id''',
            (f'Phase2 {uuid4().hex[:8]}', [alice, bob, casey], [alice], alice), fetch='one',
        )['id']
        group_id = str(group)
        original_name = self.q('SELECT name FROM groups WHERE id=%s', (group_id,), fetch='one')['name']
        denied_admin = self.client.patch(
            f'/api/community/groups/{group_id}/profile', json={'name': 'unauthorized'}, headers=self.auth('b'),
        )
        self.assertEqual(denied_admin.status_code, 403)
        self.assertEqual(self.q('SELECT name FROM groups WHERE id=%s', (group_id,), fetch='one')['name'], original_name)

        group_message = self.insert_message('group', group_id, 'a')
        storage_path = f'attachments/{alice}/group-legacy.jpg'
        file_path = Path(self.media_dir.name) / storage_path
        file_path.parent.mkdir(parents=True, exist_ok=True)
        file_path.write_bytes(b'group attachment')
        self.assertEqual(self.client.post('/api/media/legacy-bindings', json={
            'storagePath': storage_path, 'messageId': str(group_message),
        }, headers=self.auth('a')).status_code, 200)
        self.assertEqual(self.client.get(f'/api/media/local/{storage_path}', headers=self.auth('c')).status_code, 200)

        self.q('UPDATE groups SET member_ids=%s WHERE id=%s', ([alice, bob], group_id))
        self.assertEqual(self.client.get(f'/api/media/local/{storage_path}', headers=self.auth('c')).status_code, 404)
        denied_history = self.client.get(
            f'/api/chat/messages?threadType=group&threadId={group_id}', headers=self.auth('c'),
        )
        self.assertEqual(denied_history.status_code, 404)

    def test_unauthorized_message_deletion_and_call_signal_leave_no_rows_or_changes(self):
        conversation_id = self.ensure_conversation('a', 'b')
        message_id = self.insert_message('direct', conversation_id, 'a', 'b')
        before = self.q('SELECT body,deleted_for_everyone FROM messages WHERE id=%s', (message_id,), fetch='one')
        response = self.client.patch('/api/chat/messages/delete-for-everyone', json={'messageId': str(message_id)}, headers=self.auth('c'))
        self.assertEqual(response.status_code, 404)
        after = self.q('SELECT body,deleted_for_everyone FROM messages WHERE id=%s', (message_id,), fetch='one')
        self.assertEqual(after, before)

        signals_before = self.q('SELECT count(*) AS count FROM signals', fetch='one')['count']
        signal = self.client.post('/api/chat/conversations/signals', json={
            'conversationId': conversation_id,
            'signal': {'type': 'offer', 'from': self.users['a']['uid'], 'to': self.users['b']['uid'], 'sdp': {'type': 'offer'}},
        }, headers=self.auth('c'))
        self.assertEqual(signal.status_code, 403)
        signals_after = self.q('SELECT count(*) AS count FROM signals', fetch='one')['count']
        self.assertEqual(signals_after, signals_before)


if __name__ == '__main__':
    unittest.main()
