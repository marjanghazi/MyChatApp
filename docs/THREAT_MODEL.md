# QuantX threat model

## Assets

- Account credentials and active bearer tokens.
- Browser-held ML-KEM/ML-DSA private key bytes and contact trust pins.
- Direct-message plaintext, attachment plaintext, and message content keys.
- Encrypted envelopes, public identities, conversation membership, call records, and traffic metadata.
- Group/channel posts and uploaded media stored by the application.

## Adversaries considered

- An unauthenticated caller probing HTTP APIs or uploading arbitrary files.
- An authenticated user attempting to impersonate another user or access a conversation, group, channel, call, or media object they do not belong to.
- A network or database observer who can read stored traffic but not compromise an endpoint.
- A modified relay attempting to alter or replay a direct-message envelope.

## Controls present in this worktree

- Validated bearer JWT dependencies and role/resource checks on protected routes.
- Signed v2 direct-message envelopes with context binding, recipient wraps, and AES-GCM authentication.
- Client-side direct attachment encryption and private media authorization.
- Path containment, generated object names, MIME/size/quota checks, and bounded request limits. PostgreSQL-backed counters coordinate supported limits across workers when configured.
- A short-lived server-bound WebRTC signaling session and participant checks.

## Assumptions and exclusions

- A compromised endpoint or malicious same-origin script can access keys and plaintext while the user is active. The password-unlocked vault encrypts persisted identity records but cannot isolate keys from same-origin code while unlocked.
- A malicious key directory can equivocate about public identities; users need out-of-band safety-number comparison, and there is no transparency log.
- No independent security audit, formal protocol proof, FIPS validation, Double Ratchet, forward secrecy, post-compromise recovery, or multi-device key management is claimed.
- Group/channel content, call signaling, call logs, and call media are outside direct-message E2EE. Server authorization does not make those data end-to-end encrypted.
- Process-local rate limiting is not reliable across multiple workers; production configuration requires the PostgreSQL backend for auth, admin login, authenticated admin API, message, call-signal, and media limits. Admin API calls share a 240-per-minute limit per administrator and client IP. Legacy unindexed attachment files remain owner-only until the original sender explicitly binds a file to an authored message; the server cannot verify that encrypted message content names the file. See [the endpoint matrix](ENDPOINT_AUTHORIZATION.md).

This is a research and development prototype threat model, not a production security assurance.
