# QuantX endpoint authorization matrix

The active HTTP API is mounted by `py_backend/app/main.py`. Protected routes derive the caller from a validated bearer JWT; request body identifiers are checked against that identity or ignored. Resource checks use current PostgreSQL membership and role records. Unknown or unauthorized private resources generally return 404 to avoid revealing their existence.

## Application routes

| Method | Endpoint | Access rule |
| --- | --- | --- |
| POST | `/api/auth/register` | Public registration; server assigns the account identifier; IP rate limited. |
| POST | `/api/auth/login` | Public credential exchange; IP rate limited. |
| POST | `/api/auth/update-profile` | Authenticated account owner. |
| POST | `/api/admin/login` | Public credential exchange for the configured system administrator. |
| GET | `/api/admin/users` | System administrator JWT. |
| PATCH | `/api/admin/users/{uid}` | System administrator JWT. |
| GET | `/api/admin/crypto/overview` | System administrator JWT. |
| GET | `/api/admin/crypto/identities` | System administrator JWT. |
| GET | `/api/admin/crypto/messages` | System administrator JWT; stored encrypted envelope metadata only. |
| GET | `/api/admin/crypto/logins` | System administrator JWT. |
| POST | `/api/admin/live/{uid}/start` | System administrator JWT. |
| POST | `/api/admin/live/{uid}/stop` | System administrator JWT. |
| GET | `/api/admin/live/{uid}` | System administrator JWT. |
| POST | `/api/admin/registration-live/start` | System administrator JWT. |
| POST | `/api/admin/registration-live/stop` | System administrator JWT. |
| GET | `/api/admin/registration-live` | System administrator JWT. |
| POST | `/api/chat/messages/send` | Authenticated sender; direct recipient must exist and match the canonical pair; group sender must be a member; channel sender must follow the channel. Direct content must be a valid protocol v2 envelope. |
| PATCH | `/api/chat/messages/edit` | Authenticated original sender and current thread member; direct edits require a replacement signed envelope. |
| PATCH | `/api/chat/messages/delete-for-me` | Authenticated current thread member; server derives the deleting user. |
| PATCH | `/api/chat/messages/delete-for-everyone` | Authenticated original sender and current thread member. |
| PATCH | `/api/chat/messages/toggle-flag` | Authenticated current thread member; server derives the flag owner. |
| GET | `/api/chat/messages` | Authenticated current conversation participant, group member, or channel follower; a supplied `uid` must equal the caller. |
| GET | `/api/chat/call-logs` | Authenticated conversation participant. |
| GET | `/api/chat/signals` | Authenticated conversation participant; `to` must equal the caller. |
| DELETE | `/api/chat/signals/{signal_id}` | Authenticated conversation participant and signal recipient. |
| PATCH | `/api/chat/conversations/seen` | Authenticated conversation participant; read receipt applies to the caller only. |
| PATCH | `/api/chat/conversations/meta` | Authenticated conversation participant; only caller-scoped typing and unread fields are writable. |
| POST | `/api/chat/conversations/call-logs` | Authenticated conversation participant; bounded log payload. |
| POST | `/api/chat/conversations/messages` | Authenticated participant; forwarded to the same direct-message validation as `/messages/send`. |
| POST | `/api/chat/conversations/signals` | Authenticated conversation participant; server binds caller, receiver, pair, signal type, and short-lived call-session state. |
| POST | `/api/chat/conversations/clear` | Authenticated conversation participant; deletion applies to the caller only. |
| POST | `/api/community/groups` | Authenticated creator; creator identity is token-derived; every other listed member must be an existing contact of the creator. |
| PATCH | `/api/community/groups/{group_id}/profile` | Current group administrator. |
| POST | `/api/community/groups/{group_id}/leave` | Authenticated group member; creator ownership is transferred before leaving. |
| POST | `/api/community/groups/{group_id}/members/add` | Current group administrator; target account must be an existing contact of the administrator. |
| POST | `/api/community/groups/{group_id}/members/remove` | Current group administrator; creator cannot be removed. |
| POST | `/api/community/groups/{group_id}/admins/toggle` | Current group administrator; target must be a member and creator remains administrator. |
| POST | `/api/community/channels` | Authenticated channel creator; creator identity is token-derived. |
| POST | `/api/community/channels/{channel_id}/follow` | Authenticated user; caller identity is token-derived. |
| POST | `/api/community/channels/{channel_id}/unfollow` | Authenticated follower; channel owner cannot unfollow. |
| POST | `/api/crypto/activity` | Authenticated account; schema restricts activity fields and metrics. |
| POST | `/api/keys/v2/devices/register` | Authenticated account may register only its own signed public bundle. |
| GET | `/api/keys/v2/bundle/{user_id}/{suite_id}` | Authenticated user; only supported public suite bundles are returned. |
| GET, POST, PUT, PATCH, DELETE | `/api/keys/{path:path}` | Intentionally retired; returns HTTP 410. |
| GET | `/api/media/local/{encoded_path:path}` | Profile avatar/logo objects are public. Direct, group, channel, and group/channel attachment files require a valid bearer token and current membership. An unbound legacy `attachments/{owner}/{file}` is owner-only; a bound legacy file checks the exact message's thread membership. |
| POST | `/api/media/upload` | Authenticated owner; direct attachments require conversation membership; group profile media requires administrator; channel profile media requires owner; size, MIME allowlist, quota, and configured rate limits apply. |
| POST | `/api/media/upload-by-path` | Authenticated owner and resource role; filename is replaced with a server-generated identifier. |
| POST | `/api/media/legacy-bindings` | Authenticated original sender binds a preserved owner-scoped file to one message they authored; each later download checks current membership in that message's exact thread. |
| POST | `/api/media/delete-by-path` | Authenticated uploader or resource administrator/owner as applicable; path is constrained under the media root. |
| GET | `/api/thread/users` | Authenticated caller; results are limited to known contacts and conversation peers. |
| GET | `/api/thread/conversations` | Authenticated caller; supplied `uid` must equal the caller. |
| PATCH | `/api/thread/conversations/{conversation_id}/delivered` | Authenticated conversation participant; receipt is recorded for caller only. |
| GET | `/api/thread/groups` | Authenticated caller; supplied `uid` must equal the caller; results include only groups where caller is a member. |
| GET | `/api/thread/channels` | Authenticated user; channel discovery metadata is visible, but channel messages and files require following membership. |
| POST | `/api/users/profile` | Authenticated profile owner. |
| GET | `/api/users/{uid}/profile` | Authenticated profile owner only. |
| POST | `/api/users/{uid}/presence` | Authenticated profile owner only. |
| PATCH | `/api/users/{uid}/profile` | Authenticated profile owner only. |
| PATCH | `/api/users/me/phone` | Authenticated caller. |
| POST | `/api/users/{uid}/contacts` | Authenticated profile owner only. |

## Public infrastructure routes

`GET /`, `GET /api/health`, `GET /api/health/db`, and FastAPI's generated schema/docs routes are public. `/api/health/db` reports only readiness and does not return database/user names. Static frontend assets are public by design.

## Regression coverage

`py_backend/tests/test_authorization.py` verifies that every application route has an explicit route policy (public, conditional media policy, user JWT, or admin JWT), rejects missing/invalid/expired JWTs, exercises user/resource mismatch cases, tests caller-scoped media access, checks group administrator and contact-invitation enforcement, and validates call-session gating. `py_backend/tests/test_live_authorization.py` adds real PostgreSQL account, admin, group, membership, legacy-media, message-deletion, and signalling checks. The live browser case is in `frontend/tests/app_e2e_chromium.py`.

Auth, admin sign-in, authenticated admin API, message send, call signalling, and media limits use the configured shared PostgreSQL counter backend in multi-worker/production deployments. Process mode is for single-process development only; production rejects it. Authenticated admin API calls share a 240-per-minute limit per administrator and client IP. Legacy files stay on disk and remain private to their owner until explicitly bound to an authored message. The server cannot inspect encrypted message contents to prove the message references a specific legacy path; binding is the authenticated sender's recovery action, and the exact message-thread membership is rechecked at download time. Files with no safe binding remain owner-only.
