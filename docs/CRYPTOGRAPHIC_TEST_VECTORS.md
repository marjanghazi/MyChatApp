# Cryptographic test-vector provenance

The SDK 0.2.0 test suite contains frozen, byte-exact known-answer cases. The fixture files retain the public test inputs, expected outputs, source revision, and selected test-group/case numbers. They are test vectors, not credentials.

## Post-quantum vectors

ML-KEM-768 and ML-DSA-65 vectors were selected from NIST's public ACVP-Server `internalProjection.json` files at commit `975de31eb83d87039ec88934fdc47d8c312b892d`:

- [ML-KEM key generation, FIPS 203](https://github.com/usnistgov/ACVP-Server/blob/975de31eb83d87039ec88934fdc47d8c312b892d/gen-val/json-files/ML-KEM-keyGen-FIPS203/internalProjection.json)
- [ML-KEM encapsulation/decapsulation, FIPS 203](https://github.com/usnistgov/ACVP-Server/blob/975de31eb83d87039ec88934fdc47d8c312b892d/gen-val/json-files/ML-KEM-encapDecap-FIPS203/internalProjection.json)
- [ML-DSA key generation, FIPS 204](https://github.com/usnistgov/ACVP-Server/blob/975de31eb83d87039ec88934fdc47d8c312b892d/gen-val/json-files/ML-DSA-keyGen-FIPS204/internalProjection.json)
- [ML-DSA signature generation, FIPS 204](https://github.com/usnistgov/ACVP-Server/blob/975de31eb83d87039ec88934fdc47d8c312b892d/gen-val/json-files/ML-DSA-sigGen-FIPS204/internalProjection.json)

Selected ACVP test groups/cases are recorded in `sdk/quantx-pqc/tests/vectors/nist-acvp-mlkem-mldsa.json`. Assertions compare complete public keys, secret test-vector keys, encapsulation ciphertext/shared secret, and deterministic signature bytes; signature verification also rejects a changed message. `@noble/post-quantum` 0.6.1 is the implementation under test.

## HKDF-SHA256

The HKDF test uses RFC 5869 Appendix A.1, Test Case 1. It verifies the 42-byte OKM exactly with the published IKM, salt, and info. See [RFC 5869](https://www.rfc-editor.org/rfc/rfc5869.html).

## AES-256-GCM

The AES-GCM test uses Count 0 in the `gcmEncryptExtIV256.rsp` file from the [NIST CAVP GCM vector archive](https://csrc.nist.gov/CSRC/media/Projects/Cryptographic-Algorithm-Validation-Program/documents/mac/gcmtestvectors.zip). The fixture stores the archive SHA-256 and the AES-256 key, 96-bit IV, plaintext, ciphertext, and tag. The test verifies encryption, decryption, and tag-tamper rejection through the Node Web Crypto implementation.

## Scope

Run `npm run test:sdk`. These vectors are informal conformance regression checks for selected cases. Their passing does not establish CAVP validation, FIPS certification, complete algorithm coverage, an independent implementation review, constant-time behavior in JavaScript, or security of QuantX's composed protocol.
