# API reference index

The active API is mounted from `py_backend/app/main.py`. FastAPI's generated `/docs` page is available only when the backend is running. The source route modules and request/response shapes are the implementation reference.

| Area | Route module | Contract and policy |
| --- | --- | --- |
| Accounts and admin | `py_backend/app/routes/auth.py`, `admin.py` | Bearer JWT and administrator scopes; public login/registration are rate limited. |
| Chat and signaling | `py_backend/app/routes/chat.py` | Authenticated conversation membership; direct message envelopes and call state are validated. |
| Groups and channels | `py_backend/app/routes/community.py` | Creator, member, administrator, follower, and owner checks. |
| Public-key registry | `py_backend/app/routes/crypto_keys.py` | Authenticated device registration and signed public bundle lookup. |
| Media | `py_backend/app/routes/media.py` | Authenticated upload/delete; conditional public profile assets and authorized private downloads. |
| Threads and delivery | `py_backend/app/routes/thread.py` | Caller-scoped conversation, group, and channel data. |
| Users and contacts | `py_backend/app/routes/users.py` | Owner-only profile/contact mutation; contact lookup is available only to an authenticated user. |

For the full per-method access table, see [endpoint authorization](ENDPOINT_AUTHORIZATION.md). For the SDK's JavaScript methods, inputs, and package install instructions, see [`sdk/quantx-pqc/README.md`](../sdk/quantx-pqc/README.md).
