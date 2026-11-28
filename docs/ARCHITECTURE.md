# QuantX architecture

## Runtime components

- **React client:** account UI, contacts, conversations, media selection, WebRTC UI, and polling. Direct message cryptography is imported from `@quantx/pqc-sdk`.
- **PQC SDK:** browser/Node cryptographic envelope construction, signature/context verification, attachment encryption, identity store interface, and signed public bundle handling.
- **FastAPI service:** account and JWT endpoints, authorization, public bundle directory, encrypted direct-message relay, call signaling, group/channel services, and local media access.
- **PostgreSQL:** accounts, contacts, conversations, messages, public crypto identities, replay receipts, groups, channels, and call-session state.
- **Local media directory:** opaque uploaded objects, with authorization performed by FastAPI before private files are returned.

## Direct-message data flow

```mermaid
sequenceDiagram
    participant A as Sender browser
    participant API as FastAPI
    participant DB as PostgreSQL
    participant B as Recipient browser
    A->>API: Fetch signed public key bundle
    API->>DB: Read public bundle
    API-->>A: Public identity only
    A->>A: SDK creates envelope and signature
    A->>API: Authenticated encrypted envelope
    API->>DB: Check participant, deduplicate, store envelope
    B->>API: Authenticated history poll
    API-->>B: Encrypted envelope
    B->>B: SDK verifies signature and decrypts locally
```

The server sees account and device identifiers, conversation metadata, envelope sizes, timestamps, and traffic patterns. It should not receive direct-message plaintext, private identity keys, message content keys, or plaintext attachment bytes.

## Trust boundaries and scope

The public key directory and message relay are trusted for availability and account authentication, but the v2 message signature and local trust pin detect some bundle/message substitutions. This design does not provide key transparency against a malicious directory. Groups, channels, signaling, call logs, and WebRTC media are not covered by this direct-message E2EE flow. Polling remains the delivery mechanism; the app does not implement authenticated WebSockets.

See [data flow](PROJECT_DATA_FLOW.md), [protocol](CRYPTOGRAPHIC_PROTOCOL.md), and [threat model](THREAT_MODEL.md).
