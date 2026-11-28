import os
import sys
import tempfile
import unittest
import base64
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.routes import admin, auth, chat, community, crypto_activity, crypto_keys, keys, media, thread, users  # noqa: E402
from app.security import authorization  # noqa: E402
from app.security.jwt_service import JwtService  # noqa: E402
from app.security.request_auth import authenticated_user  # noqa: E402


class AuthorizationTests(unittest.TestCase):
    def test_every_application_route_has_an_explicit_auth_policy(self):
        routers = (auth.router, admin.router, chat.router, community.router, crypto_activity.router,
                   crypto_keys.router, keys.router, media.router, thread.router, users.router)
        public = {
            ('/api/auth/register', 'POST'),
            ('/api/auth/login', 'POST'),
            ('/api/admin/login', 'POST'),
            ('/api/keys/{path:path}', 'GET'),
            ('/api/keys/{path:path}', 'POST'),
            ('/api/keys/{path:path}', 'PUT'),
            ('/api/keys/{path:path}', 'PATCH'),
            ('/api/keys/{path:path}', 'DELETE'),
        }
        conditional = {('/api/media/local/{encoded_path:path}', 'GET')}
        found = set()
        for router in routers:
            for route in router.routes:
                for method in route.methods:
                    key = (route.path, method)
                    found.add(key)
                    dependencies = {getattr(dependency.call, '__name__', '') for dependency in route.dependant.dependencies}
                    if key in public:
                        self.assertFalse(dependencies, key)
                    elif key in conditional:
                        header_names = {parameter.name for parameter in route.dependant.header_params}
                        self.assertIn('authorization', header_names, key)
                    else:
                        self.assertTrue({'authenticated_user', 'authenticated_admin'} & dependencies, key)
        self.assertTrue(public <= found)
        self.assertTrue(conditional <= found)

    def test_bearer_auth_rejects_missing_invalid_and_expired_tokens(self):
        secret = 'authorization-test-secret-that-is-long-enough'
        with patch.dict(os.environ, {'JWT_SECRET': secret}):
            for token in ('', 'Basic abc', 'Bearer not-a-token'):
                with self.subTest(token=token), self.assertRaises(HTTPException) as error:
                    authenticated_user(token)
                self.assertEqual(error.exception.status_code, 401)
            expired = JwtService(secret, ttl_minutes=-1).issue_access_token(user_id='alice', device_id='device')
            with self.assertRaises(HTTPException) as error:
                authenticated_user(f'Bearer {expired}')
            self.assertEqual(error.exception.status_code, 401)

    def test_bearer_auth_requires_signed_session_claims_and_device(self):
        import jwt
        from datetime import datetime, timedelta, timezone

        secret = 'authorization-test-secret-that-is-long-enough'
        now = datetime.now(timezone.utc)
        valid = {
            'sub': 'alice', 'did': 'browser-device', 'scope': 'chat:access',
            'iat': int(now.timestamp()), 'exp': int((now + timedelta(minutes=5)).timestamp()),
        }
        with patch.dict(os.environ, {'JWT_SECRET': secret}):
            self.assertEqual(authenticated_user('Bearer ' + jwt.encode(valid, secret, algorithm='HS256')), 'alice')
            for omitted in ('sub', 'did', 'iat', 'exp', 'scope'):
                with self.subTest(omitted=omitted):
                    token = jwt.encode({key: value for key, value in valid.items() if key != omitted}, secret, algorithm='HS256')
                    with self.assertRaises(HTTPException) as error:
                        authenticated_user('Bearer ' + token)
                    self.assertEqual(error.exception.status_code, 401)
            unsigned = jwt.encode(valid, key='', algorithm='none')
            with self.assertRaises(HTTPException) as error:
                authenticated_user('Bearer ' + unsigned)
            self.assertEqual(error.exception.status_code, 401)

    def test_direct_message_operations_reject_spoofed_identity_and_other_authors(self):
        with self.assertRaises(HTTPException) as spoof:
            chat.send({'threadType': 'direct', 'threadId': 'alice_bob', 'actorUid': 'bob'}, 'alice')
        self.assertEqual(spoof.exception.status_code, 403)

        with patch.object(chat, 'q', return_value={
            'sender_id': 'bob', 'thread_type': 'direct', 'thread_id': 'alice_bob',
        }) as query, patch.object(authorization, 'q', return_value={'participants': ['alice', 'bob']}):
            with self.assertRaises(HTTPException) as error:
                chat.delall({'messageId': 'message-1'}, 'alice')
        self.assertEqual(error.exception.status_code, 403)
        self.assertEqual(query.call_count, 1)

    def test_conversation_and_group_checks_hide_resources_from_nonmembers(self):
        with patch.object(authorization, 'q', return_value={'participants': ['alice', 'bob']}):
            with self.assertRaises(HTTPException) as error:
                authorization.require_conversation_participant('alice_bob', 'mallory')
        self.assertEqual(error.exception.status_code, 404)
        with patch.object(authorization, 'q', return_value={'member_ids': ['alice'], 'admins': ['alice'], 'created_by': 'alice'}):
            with self.assertRaises(HTTPException) as error:
                authorization.require_group_member('group-1', 'mallory')
        self.assertEqual(error.exception.status_code, 404)

    def test_admin_routes_reject_body_claimed_admin_identity(self):
        with patch.object(authorization, 'q', return_value={'member_ids': ['alice', 'bob'], 'admins': ['bob'], 'created_by': 'bob'}):
            with self.assertRaises(HTTPException) as error:
                community.add_member('group-1', {'requesterId': 'bob', 'memberUid': 'mallory'}, 'alice')
        self.assertEqual(error.exception.status_code, 403)

    def test_group_admin_can_invite_only_existing_contacts(self):
        with patch.object(authorization, 'q', side_effect=[
            {'member_ids': ['alice'], 'admins': ['alice'], 'created_by': 'alice'},
            {'contacts': []}, {'phone_number': '923001234567'},
        ]):
            with self.assertRaises(HTTPException) as error:
                community.add_member('group-1', {'requesterId': 'alice', 'memberUid': 'bob'}, 'alice')
        self.assertEqual(error.exception.status_code, 403)

    def test_call_signalling_is_bound_to_the_authenticated_pair_and_live_session(self):
        body = {'conversationId': 'alice_bob', 'signal': {'type': 'offer', 'from': 'bob', 'to': 'alice'}}
        with patch.object(authorization, 'q', return_value={'participants': ['alice', 'bob']}):
            with self.assertRaises(HTTPException) as error:
                chat.addsig(body, 'alice')
        self.assertEqual(error.exception.status_code, 403)

        answer = {'conversationId': 'alice_bob', 'signal': {'type': 'answer', 'from': 'bob', 'to': 'alice'}}
        with patch.object(authorization, 'q', return_value={'participants': ['alice', 'bob']}), \
                patch.object(chat, 'q', return_value=None), patch.object(chat, 'enforce_rate_limit') as limiter:
            with self.assertRaises(HTTPException) as error:
                chat.addsig(answer, 'bob')
        self.assertEqual(error.exception.status_code, 409)
        self.assertEqual(limiter.call_args.args[0], 'call-signals:bob')

    def test_call_offer_creates_a_short_lived_server_bound_session(self):
        body = {'conversationId': 'alice_bob', 'signal': {'type': 'offer', 'from': 'alice', 'to': 'bob', 'sdp': {'type': 'offer'}}}
        with patch.object(authorization, 'q', return_value={'participants': ['alice', 'bob']}), \
                patch.object(chat, 'q', side_effect=[{'phone_number': 'bob-phone'}, {'phone_number': 'alice-phone'}, None,
                                                     {'conversation_id': 'alice_bob'}, None, None]) as query, \
                patch.object(chat, 'enforce_rate_limit'):
            self.assertEqual(chat.addsig(body, 'alice'), {'ok': True})
        self.assertIn('INSERT INTO conversations', query.call_args_list[2].args[0])
        self.assertIn('INSERT INTO call_sessions', query.call_args_list[3].args[0])
        self.assertIn('DELETE FROM signals', query.call_args_list[4].args[0])
        self.assertIn('INSERT INTO signals', query.call_args_list[5].args[0])

    def test_private_media_requires_auth_and_public_profile_media_remains_available(self):
        secret = 'authorization-test-secret-that-is-long-enough'
        with tempfile.TemporaryDirectory() as media_dir, patch.object(media, 'LOCAL_MEDIA_ROOT', Path(media_dir)), \
                patch.dict(os.environ, {'JWT_SECRET': secret}):
            private = Path(media_dir) / 'attachments' / 'bob' / 'file.jpg'
            private.parent.mkdir(parents=True)
            private.write_bytes(b'ciphertext')
            with self.assertRaises(HTTPException) as missing:
                media.get_local_file('attachments/bob/file.jpg')
            self.assertEqual(missing.exception.status_code, 401)

            public = Path(media_dir) / 'avatars' / 'bob' / 'photo.jpg'
            public.parent.mkdir(parents=True)
            public.write_bytes(b'image')
            self.assertEqual(Path(media.get_local_file('avatars/bob/photo.jpg').path), public)

            alice_token = JwtService(secret).issue_access_token(user_id='alice', device_id='browser-1')
            bob_token = JwtService(secret).issue_access_token(user_id='bob', device_id='browser-2')
            mallory_token = JwtService(secret).issue_access_token(user_id='mallory', device_id='browser-3')

            # Owner access remains available, while old files are private by
            # default even if an unrelated conversation happens to exist.
            owner_file = media.get_local_file('attachments/bob/file.jpg', f'Bearer {bob_token}')
            self.assertEqual(Path(owner_file.path), private)
            with patch.object(media, 'q', return_value=None):
                with self.assertRaises(HTTPException) as unbound:
                    media.get_local_file('attachments/bob/file.jpg', f'Bearer {alice_token}')
            self.assertEqual(unbound.exception.status_code, 404)

            # A bound file is available only to a current participant in the
            # exact message thread, not merely someone who knows its owner.
            binding = {
                'owner_id': 'bob', 'sender_id': 'bob', 'thread_type': 'direct',
                'thread_id': 'alice_bob', 'deleted_for_everyone': False,
            }
            with patch.object(media, 'q', return_value=binding), \
                    patch.object(authorization, 'q', return_value={'participants': ['alice', 'bob']}):
                protected = media.get_local_file('attachments/bob/file.jpg', f'Bearer {alice_token}')
            self.assertEqual(Path(protected.path), private)

            with patch.object(media, 'q', return_value=binding), \
                    patch.object(authorization, 'q', return_value={'participants': ['bob', 'mallory']}):
                with self.assertRaises(HTTPException) as unrelated:
                    media.get_local_file('attachments/bob/file.jpg', f'Bearer {mallory_token}')
            self.assertEqual(unrelated.exception.status_code, 404)

    def test_media_paths_and_active_content_types_are_rejected(self):
        for path in ('attachments/bob/../../secret', 'attachments/bob/%2e%2e%2fsecret', 'avatars/bob/page.html'):
            with self.subTest(path=path), self.assertRaises(HTTPException):
                media._resolve_local_file(path)
        for content_type in ('text/html', 'image/svg+xml', 'application/javascript'):
            with self.subTest(content_type=content_type), self.assertRaises(HTTPException):
                media._safe_content_type(content_type)

    def test_upload_ignores_client_filename_and_generates_an_opaque_path(self):
        body = {
            'uid': 'alice', 'folder': 'avatars', 'fileName': '../../page.html',
            'contentType': 'image/png', 'dataBase64': base64.b64encode(b'image-bytes').decode(),
        }
        with patch.object(media, '_authorize_upload', return_value='avatars/alice'), \
                patch.object(media, '_rate_limit'), patch.object(media, '_check_quota'), \
                patch.object(media, '_save_local') as save:
            result = media.upload(body, 'alice')
        self.assertRegex(result['path'], r'^avatars/alice/[0-9a-f]{32}\.png$')
        self.assertNotIn('page.html', result['path'])
        self.assertEqual(save.call_args.args[0], result['path'])


if __name__ == '__main__':
    unittest.main()
