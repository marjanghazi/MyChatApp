import React, { useState } from 'react';
import { createMemoryIdentityStore, createQuantxPqcSdk } from '@quantx/pqc-sdk';
import './DevelopersPage.css';
const DEMO = 'QuantX SDK demo: confidential text stays in this browser. 🔐';
function localRegistry() {
  const bundles = new Map();
  return async (path, options = {}) => {
    if (path === '/api/keys/v2/devices/register' && options.method === 'POST') {
      for (const bundle of JSON.parse(options.body || '{}').bundles || []) bundles.set(`${bundle.user_id}:${bundle.suite_id}`, bundle);
      return { ok: true };
    }
    const match = path.match(/^\/api\/keys\/v2\/bundle\/([^/]+)\/([^/]+)$/);
    if (match) {
      const bundle = bundles.get(`${decodeURIComponent(match[1])}:${decodeURIComponent(match[2])}`);
      if (!bundle) throw new Error('Demo identity is not registered.');
      return bundle;
    }
    throw new Error('This local demo makes no network requests.');
  };
}
export default function DevelopersPage() {
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const runDemo = async () => {
    setRunning(true); setResult(null); setError('');
    try {
      if (!window.crypto?.getRandomValues || !window.crypto?.subtle) throw new Error('A modern browser with Web Crypto is required.');
      const apiRequest = localRegistry();
      const alice = createQuantxPqcSdk({ apiRequest, store: createMemoryIdentityStore() });
      const bob = createQuantxPqcSdk({ apiRequest, store: createMemoryIdentityStore() });
      await Promise.all([alice.registerIdentity('demo-alice'), bob.registerIdentity('demo-bob')]);
      const threadId = 'sdk-demo-alice_bob';
      const envelope = await alice.encryptMessage({ threadId, senderUserId: 'demo-alice', recipientUserId: 'demo-bob', plaintext: DEMO });
      const decrypt = (sdk, userId, value = envelope) => sdk.decryptMessage({ threadId, envelope: value, userId, senderUserId: 'demo-alice', recipientUserId: 'demo-bob' });
      const [aliceText, bobText] = await Promise.all([decrypt(alice, 'demo-alice'), decrypt(bob, 'demo-bob')]);
      const original = new TextEncoder().encode('Synthetic document; no personal data.');
      const attachment = await alice.encryptAttachmentBytes(original);
      const recovered = await bob.decryptAttachmentBytes(attachment.ciphertext, attachment.descriptor);
      const documentMatches = new TextDecoder().decode(recovered) === new TextDecoder().decode(original);
      const modified = structuredClone(envelope);
      modified.signature_b64 = `${modified.signature_b64[0] === 'A' ? 'B' : 'A'}${modified.signature_b64.slice(1)}`;
      let tamperRejected = false;
      try { await decrypt(bob, 'demo-bob', modified); } catch { tamperRejected = true; }
      if (bobText !== DEMO || aliceText !== DEMO || !documentMatches || !tamperRejected) throw new Error('The browser SDK checks did not all pass.');
      setResult({ aliceText, bobText, messageId: envelope.message_id, ciphertextBytes: atob(envelope.ciphertext_b64).length, attachmentBytes: attachment.ciphertext.length, documentMatches, tamperRejected });
    } catch (e) { setError(e?.message || 'SDK demonstration failed.'); }
    finally { setRunning(false); }
  };
  return <main className="dev-portal"><header className="dev-hero"><a className="dev-brand" href="/">QUANTX <span>DEVELOPERS</span></a><p className="dev-kicker">SDK 0.2.1 · local cryptography</p><h1>Build with the QuantX PQC SDK</h1><p className="dev-lede">Client-side signed messaging and attachment encryption for research and development applications.</p><div className="dev-actions"><a className="dev-button dev-button-primary" href="/downloads/quantx-pqc-sdk-0.2.1.tgz" download>Download SDK package</a><a className="dev-button" href="https://github.com/marjanghazi/MyChatApp/blob/main/sdk/quantx-pqc/README.md">SDK README</a><a className="dev-button" href="/">QuantX home</a></div><p className="dev-note">Research prototype. The composed protocol is unaudited and not FIPS validated.</p></header>
    <section className="dev-section"><div><p className="dev-kicker">QUICK START</p><h2>Keep private keys in the client</h2><p>Install the local tarball, pass an authenticated public-key transport, and keep message delivery in your application. The SDK does not send plaintext or private key bytes to the registry callback.</p></div><pre><code>{"npm install ./quantx-pqc-sdk-0.2.1.tgz\n\nimport { createQuantxPqcSdk } from '@quantx/pqc-sdk';\nconst sdk = createQuantxPqcSdk({ apiRequest });\nawait sdk.registerIdentity(userId);\nconst envelope = await sdk.encryptMessage({\n  threadId, senderUserId: userId, recipientUserId: peerId,\n  plaintext: JSON.stringify({ type: 'text', text: 'Hello 👋' }),\n});"}</code></pre></section>
    <section className="dev-section"><div><p className="dev-kicker">LIVE BROWSER DEMO</p><h2>Run the SDK locally</h2><p>Creates two disposable identities in memory, registers only public bundles in a local adapter, encrypts and verifies a message, encrypts a synthetic document, and checks that a modified signature is rejected. Nothing is sent over the network or saved in IndexedDB.</p><button className="dev-button dev-button-primary" type="button" disabled={running} onClick={runDemo}>{running ? 'Running cryptographic operations…' : 'Run local SDK demonstration'}</button>{error && <p className="dev-error" role="alert">{error}</p>}</div><div className="dev-result" aria-live="polite">{result ? <><p className="dev-success">All local checks passed</p><dl><dt>Sender history</dt><dd>{result.aliceText}</dd><dt>Recipient plaintext</dt><dd>{result.bobText}</dd><dt>Message ID</dt><dd><code>{result.messageId}</code></dd><dt>Encrypted message bytes</dt><dd>{result.ciphertextBytes}</dd><dt>Encrypted document bytes</dt><dd>{result.attachmentBytes}</dd><dt>Document integrity</dt><dd>{result.documentMatches ? 'verified' : 'failed'}</dd><dt>Modified signature</dt><dd>{result.tamperRejected ? 'rejected' : 'not rejected'}</dd></dl></> : <p>Run the demo to create temporary keys and view results here.</p>}</div></section>
    <section className="dev-section dev-cards"><article><p className="dev-kicker">SUITE</p><h2>Supported algorithms</h2><p>ML-KEM-768 · ML-DSA-65 · HKDF-SHA256 · AES-256-GCM</p><p>Only the `pqc` suite is currently accepted.</p></article><article><p className="dev-kicker">EXAMPLES</p><h2>Runnable integrations</h2><p><a href="https://github.com/marjanghazi/MyChatApp/tree/main/sdk/quantx-pqc/examples">Node messaging, encrypted document, and synthetic records examples</a></p></article><article><p className="dev-kicker">LIMITS</p><h2>Know the boundary</h2><p>No ratchet, forward secrecy, post-compromise recovery, multi-device synchronization, group E2EE, or post-quantum call media is provided.</p></article></section><footer className="dev-footer">QuantX · SDK 0.2.1 · Browser keys remain exposed to malicious same-origin scripts while in use.</footer></main>;
}
