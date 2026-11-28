# Direct-message cryptographic protocol, version 2.0

## Suite and key roles

| Purpose | Algorithm |
| --- | --- |
| Key encapsulation | ML-KEM-768 (`@noble/post-quantum` 0.6.1) |
| Identity and message signatures | ML-DSA-65 (`@noble/post-quantum` 0.6.1) |
| Key derivation | HKDF-SHA256 through Web Crypto |
| Message and key-wrap encryption | AES-256-GCM through Web Crypto |

These algorithm names describe the selected primitives. Their use does not certify the complete protocol or the package.

## Send flow

1. A device stores an ML-KEM key pair and an ML-DSA signing key pair locally. Its public bundle contains the account ID, device ID, suite/version, and public keys. The device signs the canonical bundle.
2. The sender fetches the recipient's public bundle, checks its self-signature, and compares the bundle fingerprint with its local trust pin.
3. The sender generates a random 32-byte content key. For the recipient and sender-history device, it runs ML-KEM encapsulation, derives a wrapping key with HKDF-SHA256 using the core message and wrap context, then AES-GCM wraps the content key.
4. The canonical header, including the recipient key wraps, is used as AES-GCM additional authenticated data. AES-GCM encrypts the UTF-8 message payload with a fresh 12-byte nonce.
5. The sender signs the canonical header, message nonce, and message ciphertext using ML-DSA-65. The resulting v2 envelope carries identifiers, suite labels, signed public bundle, wraps, AAD, nonce, ciphertext, and signature.
6. The authenticated backend checks the direct conversation participants and selected envelope fields, then stores the envelope. It cannot decrypt the message.
7. On receipt, the SDK validates field sizes, version, suite, identities, device/thread context, public-bundle signature, local trust pin, AAD, message signature, the recipient's matching wrap, KEM decapsulation, key-wrap tag, and message tag before returning plaintext.

The sender has a separate content-key wrap so its own sent-message history can be decrypted. Secret byte arrays are cleared where the implementation controls them; JavaScript garbage collection and runtime copies prevent a guarantee of physical zeroization.

## Serialization and limits

`canonical()` sorts object keys recursively and then JSON-encodes the values. It is shared by the frontend and SDK copies, but is not an implementation of RFC 8785. Arrays preserve order; accepted values are expected to be JSON data. Base64 decoding rejects non-canonical encodings. Envelope validation checks supported labels, required fields, key/signature/nonce/wrap lengths, identifiers, recipient count, and ciphertext limits.

The Node integration test covers two independent identities, Unicode, sender history, attachments, and tamper rejection. This is not an authoritative NIST known-answer suite, a formal interoperability vector set, or a proof of the composition's security.

## Properties not provided

Per-message encapsulation to static recipient keys does not provide forward secrecy. There is no ratchet or post-compromise recovery. The current two-wrap design is for one sender device and one recipient device, not arbitrary multi-device or group encryption. Group/channel content and WebRTC media are not protected by this protocol.
