# QuantX PQC SDK architecture

```mermaid
flowchart TB
  Consumers[React browser application / Node application] --> Facade[createQuantxPqcSdk API]

  subgraph Package[QuantX PQC SDK 0.2.0]
    Identity[Identity and signed public bundle]
    Message[Message envelope protocol]
    Attachments[Attachment encryption]
    Trust[Fingerprint pins and safety numbers]
    Vault[Identity store adapter]
    Walkthrough[Opt-in local walkthrough]
    Identity --> Message
    Trust --> Message
    Vault --> Identity
    Attachments --> Crypto
    Message --> Crypto
  end

  Facade --> Identity
  Facade --> Message
  Facade --> Attachments
  Facade --> Trust
  Facade --> Vault
  Consumers --> Walkthrough
  Facade -. types .-> Types
  Facade -. regression coverage .-> Tests
  Examples --> Facade

  subgraph Providers[Primitive providers]
    PQ[ML-KEM-768 / ML-DSA-65<br/>@noble/post-quantum provider]
    Crypto[HKDF-SHA256 / AES-256-GCM<br/>Web Crypto]
    Encode[Canonical encoding / strict base64]
  end
  Message --> PQ
  Message --> Crypto
  Message --> Encode
  Identity --> PQ
  Vault --> Crypto

  subgraph Storage[Application-provided storage and transport]
    IDB[Browser IndexedDB vault]
    Adapter[Node or custom store adapter]
    API[Authenticated public-bundle and ciphertext transport]
  end
  Vault --> IDB
  Vault --> Adapter
  Message --> API

  subgraph Release[Included release material]
    Tests[Tests and selected NIST/RFC vectors]
    Examples[Three runnable Node examples]
    Types[TypeScript declarations]
  end
```
