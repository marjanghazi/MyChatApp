import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { webcrypto } from 'node:crypto';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';

if (!globalThis.crypto) globalThis.crypto = webcrypto;
const readJson = async (name) => JSON.parse(await readFile(new URL(`./vectors/${name}`, import.meta.url), 'utf8'));
const fromHex = (value) => Uint8Array.from(value.match(/.{2}/g) || [], (byte) => Number.parseInt(byte, 16));
const toHex = (value) => Buffer.from(value).toString('hex').toUpperCase();
const concat = (...arrays) => {
  const output = new Uint8Array(arrays.reduce((sum, array) => sum + array.length, 0));
  let offset = 0;
  for (const array of arrays) { output.set(array, offset); offset += array.length; }
  return output;
};

const pqc = await readJson('nist-acvp-mlkem-mldsa.json');
assert.equal(pqc.provenance.repository, 'https://github.com/usnistgov/ACVP-Server');
assert.equal(pqc.provenance.commit, '975de31eb83d87039ec88934fdc47d8c312b892d');

const kemKeyVector = pqc.mlKem768KeyGen;
const kemPair = ml_kem768.keygen(concat(fromHex(kemKeyVector.d), fromHex(kemKeyVector.z)));
assert.equal(toHex(kemPair.publicKey), kemKeyVector.ek, 'NIST ML-KEM-768 key generation public key');
assert.equal(toHex(kemPair.secretKey), kemKeyVector.dk, 'NIST ML-KEM-768 key generation secret key');

const kemVector = pqc.mlKem768Encapsulation;
const kemEncapsulation = ml_kem768.encapsulate(fromHex(kemVector.ek), fromHex(kemVector.m));
assert.equal(toHex(kemEncapsulation.cipherText), kemVector.c, 'NIST ML-KEM-768 encapsulation ciphertext');
assert.equal(toHex(kemEncapsulation.sharedSecret), kemVector.k, 'NIST ML-KEM-768 encapsulated shared secret');
assert.equal(toHex(ml_kem768.decapsulate(fromHex(kemVector.c), fromHex(kemVector.dk))), kemVector.k,
  'NIST ML-KEM-768 decapsulation shared secret');

const dsaKeyVector = pqc.mlDsa65KeyGen;
const dsaPair = ml_dsa65.keygen(fromHex(dsaKeyVector.seed));
assert.equal(toHex(dsaPair.publicKey), dsaKeyVector.pk, 'NIST ML-DSA-65 key generation public key');
assert.equal(toHex(dsaPair.secretKey), dsaKeyVector.sk, 'NIST ML-DSA-65 key generation secret key');

const dsaVector = pqc.mlDsa65SigGen;
const message = fromHex(dsaVector.message);
const context = fromHex(dsaVector.context);
const publicKey = fromHex(dsaVector.pk);
const secretKey = fromHex(dsaVector.sk);
// ACVP's vector omits rnd and therefore exercises deterministic ML-DSA signing.
const signature = ml_dsa65.sign(message, secretKey, { context, extraEntropy: false });
assert.equal(toHex(signature), dsaVector.signature, 'NIST ML-DSA-65 signature generation');
assert.equal(ml_dsa65.verify(signature, message, publicKey, { context }), true, 'NIST ML-DSA-65 signature verification');
assert.equal(ml_dsa65.verify(signature, concat(message, Uint8Array.of(1)), publicKey, { context }), false,
  'ML-DSA-65 must reject a modified message');

const hkdfIkm = fromHex('0b'.repeat(22));
const hkdfOutput = hkdf(
  sha256,
  hkdfIkm,
  fromHex('000102030405060708090a0b0c'),
  fromHex('f0f1f2f3f4f5f6f7f8f9'),
  42,
);
assert.equal(toHex(hkdfOutput),
  '3CB25F25FAACD57A90434F64D0362F2A2D2D0A90CF1A5A4C5DB02D56ECC4C5BF34007208D5B887185865',
  'RFC 5869 Appendix A.1 HKDF-SHA256');

const gcmFixture = await readJson('nist-aes256-gcm.json');
const gcmVector = gcmFixture.vector;
const aesKey = await crypto.subtle.importKey('raw', fromHex(gcmVector.Key), 'AES-GCM', false, ['encrypt', 'decrypt']);
const encrypted = new Uint8Array(await crypto.subtle.encrypt(
  { name: 'AES-GCM', iv: fromHex(gcmVector.IV), tagLength: 128 }, aesKey, fromHex(gcmVector.PT),
));
assert.equal(toHex(encrypted.slice(0, -16)), gcmVector.CT.toUpperCase(), 'NIST AES-256-GCM ciphertext');
assert.equal(toHex(encrypted.slice(-16)), gcmVector.Tag.toUpperCase(), 'NIST AES-256-GCM authentication tag');
assert.deepEqual(new Uint8Array(await crypto.subtle.decrypt(
  { name: 'AES-GCM', iv: fromHex(gcmVector.IV), tagLength: 128 }, aesKey, encrypted,
)), fromHex(gcmVector.PT), 'NIST AES-256-GCM decryption');
const modifiedTag = encrypted.slice();
modifiedTag[modifiedTag.length - 1] ^= 1;
await assert.rejects(crypto.subtle.decrypt(
  { name: 'AES-GCM', iv: fromHex(gcmVector.IV), tagLength: 128 }, aesKey, modifiedTag,
), undefined, 'AES-GCM must reject a modified tag');

console.log('PASS: NIST ACVP ML-KEM-768 keygen/encap/decap and ML-DSA-65 keygen/sign/verify vectors');
console.log('PASS: RFC 5869 HKDF-SHA256 and NIST CAVP AES-256-GCM encrypt/decrypt vectors');
