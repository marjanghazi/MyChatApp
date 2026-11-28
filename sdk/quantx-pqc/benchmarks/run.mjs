import { cpus, arch, platform, release } from 'node:os';
import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFile, stat, writeFile, mkdir } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { webcrypto } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { createMemoryIdentityStore, createQuantxPqcSdk } from '../src/index.js';

if (!globalThis.crypto) globalThis.crypto = webcrypto;
const outputDirectory = process.env.QUANTX_BENCHMARK_DIR
  ? pathToFileURL(resolve(process.env.QUANTX_BENCHMARK_DIR) + sep)
  : new URL('../../../docs/benchmarks/', import.meta.url);
await mkdir(outputDirectory, { recursive: true });
const sdkPackage = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const noblePq = JSON.parse(await readFile(new URL('../../../node_modules/@noble/post-quantum/package.json', import.meta.url), 'utf8'));
const nobleHashes = JSON.parse(await readFile(new URL('../../../node_modules/@noble/hashes/package.json', import.meta.url), 'utf8'));
const bundlePath = new URL('../../../frontend/build/static/js/', import.meta.url);
const bundleFiles = (await import('node:fs/promises')).readdir;
let frontendMinifiedBundleBytes = null;
let frontendGzipBundleBytes = null;
try {
  const files = await bundleFiles(bundlePath);
  const js = files.find((name) => /^main\..*\.js$/.test(name));
  if (js) {
    const bundle = await readFile(new URL(js, bundlePath));
    frontendMinifiedBundleBytes = bundle.length;
    frontendGzipBundleBytes = gzipSync(bundle, { level: 9 }).length;
  }
} catch {}

const cpuList = cpus();
const environment = {
  timestampUtc: new Date().toISOString(),
  node: process.version,
  v8: process.versions.v8,
  platform: `${platform()} ${release()}`,
  architecture: arch(),
  cpuModel: cpuList[0]?.model || 'unknown',
  logicalCpuCount: cpuList.length,
  sdkVersion: sdkPackage.version,
  noblePostQuantum: noblePq.version,
  nobleHashes: nobleHashes.version,
  frontendMinifiedBundleBytes,
  frontendGzipBundleBytes,
  notes: 'Node.js microbenchmarks on this host; not browser/device benchmarks. Warm-up is excluded; no contention control.' ,
};

const measurements = [];
function summary(name, payloadBytes, samplesMs, iterations, warmupIterations) {
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const mean = samplesMs.reduce((sum, value) => sum + value, 0) / samplesMs.length;
  const variance = samplesMs.reduce((sum, value) => sum + ((value - mean) ** 2), 0) / samplesMs.length;
  const p95Index = Math.max(0, Math.ceil(sorted.length * 0.95) - 1);
  return {
    name,
    payloadBytes,
    iterations,
    warmupIterations,
    meanMs: mean,
    medianMs: sorted.length % 2
      ? sorted[(sorted.length - 1) / 2]
      : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2,
    minMs: sorted[0],
    maxMs: sorted.at(-1),
    standardDeviationMs: Math.sqrt(variance),
    p95Ms: sorted[p95Index],
    samplesMs,
  };
}

async function measure(name, operation, { payloadBytes = 0, iterations = 12, warmupIterations = 2 } = {}) {
  for (let i = 0; i < warmupIterations; i += 1) await operation(i);
  const samples = [];
  for (let i = 0; i < iterations; i += 1) {
    const started = performance.now();
    await operation(i + warmupIterations);
    samples.push(performance.now() - started);
  }
  measurements.push(summary(name, payloadBytes, samples, iterations, warmupIterations));
}

const randomBytes = (length) => {
  const output = new Uint8Array(length);
  for (let offset = 0; offset < length; offset += 65536) {
    crypto.getRandomValues(output.subarray(offset, Math.min(offset + 65536, length)));
  }
  return output;
};
const kemSeed = () => randomBytes(64);
const kemKey = ml_kem768.keygen(kemSeed());
const kemMessage = randomBytes(32);
const kemEncapsulation = ml_kem768.encapsulate(kemKey.publicKey, kemMessage);
const dsaKey = ml_dsa65.keygen(randomBytes(32));
const dsaMessage = new TextEncoder().encode('QuantX benchmark message signing');
const dsaSignature = ml_dsa65.sign(dsaMessage, dsaKey.secretKey);

await measure('ML-KEM-768 key generation', () => ml_kem768.keygen(kemSeed()), { iterations: 12 });
await measure('ML-KEM-768 encapsulation', () => ml_kem768.encapsulate(kemKey.publicKey, randomBytes(32)), { iterations: 20 });
await measure('ML-KEM-768 decapsulation', () => ml_kem768.decapsulate(kemEncapsulation.cipherText, kemKey.secretKey), { iterations: 20 });
await measure('ML-DSA-65 key generation', () => ml_dsa65.keygen(randomBytes(32)), { iterations: 12 });
await measure('ML-DSA-65 signing', () => ml_dsa65.sign(dsaMessage, dsaKey.secretKey), { payloadBytes: dsaMessage.length, iterations: 12 });
await measure('ML-DSA-65 verification', () => ml_dsa65.verify(dsaSignature, dsaMessage, dsaKey.publicKey), { payloadBytes: dsaMessage.length, iterations: 20 });

const hkdfIkm = randomBytes(32);
const hkdfSalt = randomBytes(32);
const hkdfInfo = new TextEncoder().encode('quantx/benchmark');
await measure('HKDF-SHA256 derivation', () => hkdf(sha256, hkdfIkm, hkdfSalt, hkdfInfo, 32), { iterations: 100 });

const aesRawKey = randomBytes(32);
const aesKey = await crypto.subtle.importKey('raw', aesRawKey, 'AES-GCM', false, ['encrypt', 'decrypt']);
for (const payloadBytes of [1024, 65536, 1048576]) {
  const payload = randomBytes(payloadBytes);
  let ciphertext;
  let nonce;
  await measure(`AES-256-GCM encryption ${payloadBytes} B`, async () => {
    nonce = randomBytes(12);
    ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, aesKey, payload);
  }, { payloadBytes, iterations: payloadBytes === 1048576 ? 15 : 30 });
  await measure(`AES-256-GCM decryption ${payloadBytes} B`, async () => {
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, aesKey, ciphertext);
  }, { payloadBytes, iterations: payloadBytes === 1048576 ? 15 : 30 });
}

const attachment = await import('../src/protocol/attachmentEncryption.js');
for (const payloadBytes of [1024, 65536, 1048576]) {
  const payload = randomBytes(payloadBytes);
  const encrypted = await attachment.encryptAttachment(payload);
  await measure(`Encrypted attachment encryption ${payloadBytes} B`, () => attachment.encryptAttachment(payload), {
    payloadBytes, iterations: payloadBytes === 1048576 ? 12 : 25,
  });
  await measure(`Encrypted attachment decryption ${payloadBytes} B`, () => attachment.decryptAttachment(encrypted.ciphertext, encrypted.descriptor), {
    payloadBytes, iterations: payloadBytes === 1048576 ? 12 : 25,
  });
}

const bundles = new Map();
function client(userId) {
  const apiRequest = async (path, options = {}) => {
    if (path === '/api/keys/v2/devices/register') {
      const body = JSON.parse(options.body);
      for (const bundle of body.bundles) bundles.set(bundle.user_id, structuredClone(bundle));
      return { ok: true };
    }
    const match = path.match(/^\/api\/keys\/v2\/bundle\/([^/]+)\/pqc$/);
    if (match && bundles.has(decodeURIComponent(match[1]))) return structuredClone(bundles.get(decodeURIComponent(match[1])));
    throw new Error(`Unexpected benchmark public-key operation for ${userId}`);
  };
  return createQuantxPqcSdk({ apiRequest, store: createMemoryIdentityStore() });
}
const aliceId = 'benchmark-alice';
const bobId = 'benchmark-bob';
const alice = client(aliceId);
const bob = client(bobId);
await alice.registerIdentity(aliceId);
await bob.registerIdentity(bobId);
for (const payloadBytes of [32, 1024]) {
  const text = 'Q'.repeat(payloadBytes);
  let envelope;
  await measure(`Full SDK message encryption ${payloadBytes} B`, async () => {
    envelope = await alice.encryptMessage({ threadId: 'benchmark-alice_benchmark-bob', senderUserId: aliceId, recipientUserId: bobId, plaintext: text });
  }, { payloadBytes, iterations: 5, warmupIterations: 1 });
  await measure(`Full SDK message decryption ${payloadBytes} B`, async () => {
    await bob.decryptMessage({ threadId: 'benchmark-alice_benchmark-bob', envelope, userId: bobId, senderUserId: aliceId, recipientUserId: bobId });
  }, { payloadBytes, iterations: 8, warmupIterations: 1 });
}

const tarballPath = new URL(`../../../sdk/artifacts/quantx-pqc-sdk-${sdkPackage.version}.tgz`, import.meta.url);
let tarballBytes = null;
try { tarballBytes = (await stat(tarballPath)).size; } catch {}
const output = {
  schemaVersion: 1,
  environment: { ...environment, sdkTarballBytes: tarballBytes },
  methodology: {
    timer: 'node:perf_hooks performance.now()',
    iterations: 'Each operation is timed sequentially after explicit warm-up; the measured samples are saved unchanged in JSON.',
    p95: 'Nearest-rank empirical percentile, ceil(0.95*N).',
    limits: 'Single local run on a shared host; no claims about browser/mobile/production hardware. Full-message cases use an in-memory key registry; they do not measure network delivery.',
  },
  measurements,
};
await writeFile(new URL('quantx-sdk-benchmark.json', outputDirectory), `${JSON.stringify(output, null, 2)}\n`);
const columns = ['name', 'payloadBytes', 'iterations', 'warmupIterations', 'meanMs', 'medianMs', 'minMs', 'maxMs', 'standardDeviationMs', 'p95Ms'];
const csv = [columns.join(','), ...measurements.map((item) => columns.map((column) => {
  const value = item[column];
  return typeof value === 'string' ? `"${value.replaceAll('"', '""')}"` : value;
}).join(','))].join('\n') + '\n';
await writeFile(new URL('quantx-sdk-benchmark.csv', outputDirectory), csv);
console.log(JSON.stringify({ status: 'passed', metricCount: measurements.length, sdkTarballBytes: tarballBytes,
  json: new URL('quantx-sdk-benchmark.json', outputDirectory).pathname,
  csv: new URL('quantx-sdk-benchmark.csv', outputDirectory).pathname }, null, 2));
