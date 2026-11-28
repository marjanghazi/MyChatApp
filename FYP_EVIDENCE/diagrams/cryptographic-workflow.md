# Direct-message cryptographic workflow

```mermaid
sequenceDiagram
  autonumber
  participant A as Alice browser / SDK
  participant API as Authenticated FastAPI relay
  participant DB as PostgreSQL
  participant B as Bob browser / SDK

  A->>API: Fetch Bob's public identity bundle
  API->>DB: Read registered public bundle
  DB-->>API: Signed public bundle
  API-->>A: Bundle (no private keys)
  A->>A: Verify bundle signature and pinned fingerprint
  A->>A: Generate fresh 32-byte content key
  A->>A: ML-KEM encapsulate to Bob and sender-history identity
  A->>A: HKDF-SHA256 and AES-256-GCM wrap content key per identity
  A->>A: AES-256-GCM encrypt plaintext with context-bound header as AAD
  A->>A: ML-DSA-65 sign canonical header, nonce, and ciphertext
  A->>API: Authenticated protocol-v2 envelope
  API->>API: Check caller, participants, registered sender bundle, recipient device, and envelope shape
  API->>DB: Store ciphertext envelope and replay receipt
  DB-->>API: Stored
  API-->>A: Accepted (plaintext is not returned to server)

  B->>API: Authenticated history poll
  API->>DB: Read authorized conversation envelope
  DB-->>API: Ciphertext envelope
  API-->>B: Envelope
  B->>B: Check context, recipient wrap, fingerprint, bundle signature, and ML-DSA signature
  B->>B: ML-KEM decapsulate and AES-GCM unwrap content key
  B->>B: AES-GCM authenticate AAD and decrypt locally
  B-->>B: Display verified plaintext

  Note over A,B: Static identity keys provide no forward secrecy. Group/channel content and call media are outside this workflow.
```
