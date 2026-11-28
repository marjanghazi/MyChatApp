# QuantX PQC SDK integration

## Package location

The standalone package lives in `sdk/quantx-pqc/` as the npm workspace `@quantx/pqc-sdk`. Its entry point is `src/index.js`; TypeScript consumers can use `src/index.d.ts`. `npm run pack:sdk` creates the current `sdk/artifacts/quantx-pqc-sdk-0.2.1.tgz`. The recorded 0.2.0 experiment used its separately retained archive. The repository root workspaces include both the React application and SDK.

The tarball includes package source and declarations, its README, tests and selected vector fixtures, three runnable Node examples, and a static reference page. It is local and unpublished. The current SHA-256 digest is `1ac6500cdf8738abeb5a14dbfedb57681064653b3f160d6d44ce9f02cce5e1e1`; `sdk/artifacts/SHA256SUMS.txt` records it beside the tarball. The application portal is served at `/developers` and runs the SDK in-browser with disposable memory identities.

## QuantX Chat use

- `frontend/src/services/e2eeService.js` creates an SDK client with the existing authenticated `apiRequest` transport and the SDK IndexedDB store. Registration, message encryption/decryption, trust numbers, and contact pinning go through the package API.
- `frontend/src/services/mediaService.js` uses SDK attachment encryption and decryption. Encrypted direct attachments are uploaded under a server-generated path scoped to the conversation and uploader.
- `frontend/src/crypto/demo/runProtocolDemo.js` uses the SDK with two isolated in-memory stores and a local public-bundle relay.
- The application local key walkthrough re-exports the SDK's opt-in in-memory state so the message engine and UI observe the same activity.
- Existing IndexedDB record names remain `identity:{userId}:pqc` and `trust:{owner}:{peer}:pqc`. On first vault unlock, the SDK atomically encrypts that account's legacy plaintext records in place; failed transactions leave the old values intact.

Group/channel posts and their attachments remain outside the direct-message cryptographic protocol, as do WebRTC signalling and media. The SDK does not claim those features are end-to-end encrypted.

## Independent Node project

Build the tarball, then install it in a clean project:

```sh
npm run pack:sdk
mkdir ../quantx-sdk-check
cd ../quantx-sdk-check
npm init -y
npm install ../MyChatApp/sdk/artifacts/quantx-pqc-sdk-0.2.1.tgz
```

Run the examples with `node node_modules/@quantx/pqc-sdk/examples/node-roundtrip.mjs`, `encrypted-document.mjs`, and `synthetic-enterprise-record.mjs` under the package's `examples/` directory. They create isolated identities and a mock public-bundle registry. Applications should replace that registry with an authenticated API and use browser IndexedDB or a properly protected custom adapter for persistent keys.

## Build and regression commands

```sh
npm run test:sdk
npm run test:crypto --workspace frontend
npm run build --workspace frontend
npm run pack:sdk
npm run test:browser-sdk
```

The Chromium smoke test verifies the browser SDK demo, not two real browser profiles against a running database-backed backend. The separate Phase 2 runner performs the database-backed two-browser application workflow.
