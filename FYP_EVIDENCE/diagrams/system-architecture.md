# Updated system architecture

```mermaid
flowchart LR
  subgraph Browser[User browser]
    UI[React application]
    SDK[QuantX PQC SDK]
    Vault[IndexedDB identity vault<br/>AES-256-GCM at rest]
    Session[sessionStorage<br/>Bearer session]
    UI --> SDK
    SDK <--> Vault
    UI --> Session
  end

  subgraph Service[Local application service]
    API[FastAPI<br/>JWT authentication and route authorization]
    Limit[Atomic shared rate counter]
    MediaAuth[Private media ownership checks]
  end

  subgraph Data[Persistence]
    DB[(PostgreSQL<br/>accounts, public bundles, encrypted direct envelopes, receipts, memberships, rate buckets)]
    Files[(Local media files<br/>opaque paths)]
  end

  UI -->|Authenticated API requests| API
  API --> DB
  API --> Limit
  API --> MediaAuth
  MediaAuth --> Files
  SDK -->|Public identity bundle / encrypted envelope| API
  API -->|Encrypted envelope and public bundle| SDK

  Boundary[Direct messages: E2EE client-to-client<br/>Groups/channels and calls: not E2EE]
  UI -. scope .-> Boundary

  subgraph Verification[Local release verification]
    Runner[Isolated test runner]
    PG[(Disposable PostgreSQL cluster)]
    A[Chromium profile A]
    B[Chromium profile B]
    Runner --> PG
    Runner --> A
    Runner --> B
  end
```
