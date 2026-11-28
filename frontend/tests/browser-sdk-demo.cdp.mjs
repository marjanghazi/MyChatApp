import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const buildRoot = path.join(repoRoot, 'frontend', 'build');
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.tgz': 'application/gzip' };
const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    let target = path.resolve(buildRoot, `.${pathname}`);
    if (!target.startsWith(`${buildRoot}${path.sep}`) && target !== buildRoot) throw new Error('Invalid path');
    if (pathname === '/' || pathname === '/developers' || !path.extname(target)) target = path.join(buildRoot, 'index.html');
    const body = await readFile(target);
    response.writeHead(200, { 'content-type': mime[path.extname(target)] || 'application/octet-stream' });
    response.end(body);
  } catch {
    response.writeHead(404); response.end('Not found');
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
const baseUrl = `http://127.0.0.1:${address.port}`;
const chromium = process.env.CHROMIUM_BIN || '/usr/bin/chromium';
const profileDir = await mkdtemp(path.join(tmpdir(), 'quantx-chromium-'));
let browser;
let socket;

function waitForSocket(ws) {
  return new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
}
function createCdpClient(ws) {
  let nextId = 0;
  const pending = new Map();
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (!message.id || !pending.has(message.id)) return;
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(message.error.message));
    else resolve(message.result);
  });
  return (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function waitFor(condition, timeoutMs, description) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await condition();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`Timed out waiting for ${description}`);
}

try {
  await access(buildRoot);
  await access(chromium);
  browser = spawn(chromium, ['--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--remote-debugging-port=0', '--remote-allow-origins=*', `--user-data-dir=${profileDir}`, 'about:blank'], { stdio: 'ignore' });
  browser.once('error', (error) => { throw error; });
  const activePortFile = path.join(profileDir, 'DevToolsActivePort');
  const activePort = await waitFor(async () => {
    try { return Number((await readFile(activePortFile, 'utf8')).split('\n')[0]); } catch { return null; }
  }, 15000, 'Chromium DevTools startup');
  const created = await fetch(`http://127.0.0.1:${activePort}/json/new?${encodeURIComponent(`${baseUrl}/developers`)}`, { method: 'PUT' });
  assert.equal(created.status, 200, 'Chromium should open the developer portal');
  const target = await created.json();
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await waitForSocket(socket);
  const cdp = createCdpClient(socket);
  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Page.navigate', { url: `${baseUrl}/developers` });
  await waitFor(async () => {
    const result = await cdp('Runtime.evaluate', { expression: 'document.querySelector(".dev-portal") !== null', returnByValue: true });
    return result.result.value;
  }, 20000, 'developer portal render');
  const downloadResult = await cdp('Runtime.evaluate', {
    expression: `fetch('/downloads/quantx-pqc-sdk-0.2.1.tgz').then(async response => { const bytes = new Uint8Array(await response.arrayBuffer()); return { status: response.status, bytes: bytes.length, gzip: bytes[0] === 31 && bytes[1] === 139, href: document.querySelector('.dev-actions a[download]')?.getAttribute('href') }; })`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (downloadResult.exceptionDetails) throw new Error(downloadResult.exceptionDetails.exception?.description || 'SDK download request failed in Chromium');
  const download = downloadResult.result?.value;
  assert.equal(download?.status, 200, 'the portal must serve the SDK tarball over HTTP');
  assert.ok(download.bytes > 0 && download.gzip, 'the served SDK package must be a gzip tarball');
  assert.equal(download.href, '/downloads/quantx-pqc-sdk-0.2.1.tgz');
  await cdp('Runtime.evaluate', { expression: 'document.querySelector(".dev-section button").click()' });
  const outcome = await waitFor(async () => {
    const evaluation = await cdp('Runtime.evaluate', {
      expression: `(() => ({ success: document.querySelector('.dev-success')?.innerText || '', error: document.querySelector('.dev-error')?.innerText || '', result: document.querySelector('.dev-result')?.innerText || '', apiRequests: performance.getEntriesByType('resource').filter((entry) => entry.name.includes('/api/keys/')).length }))()`,
      returnByValue: true,
    });
    if (evaluation.exceptionDetails) throw new Error(evaluation.exceptionDetails.exception?.description || evaluation.exceptionDetails.text || 'Browser evaluation failed');
    const value = evaluation.result?.value;
    if (!value) return null;
    if (value.error) throw new Error(value.error);
    return value.success ? value : null;
  }, 120000, 'two-identity browser SDK round trip');
  assert.match(outcome.success, /All local checks passed/);
  assert.match(outcome.result, /Document integrity\s+verified/);
  assert.match(outcome.result, /Modified signature\s+rejected/);
  assert.equal(outcome.apiRequests, 0, 'the local crypto demo must not call a backend');
  const screenshotPath = process.env.QUANTX_PORTAL_SCREENSHOT || path.join(tmpdir(), 'quantx-developer-portal-sdk.png');
  await mkdir(path.dirname(screenshotPath), { recursive: true });
  const screenshot = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  await writeFile(screenshotPath, Buffer.from(screenshot.data, 'base64'));
  console.log(`PASS: Chromium verified the SDK download (${download.bytes} bytes), sender history, recipient decryption, encrypted attachment integrity, signature tamper rejection, and zero API requests.`);
  console.log(`Screenshot saved: ${screenshotPath}`);
} finally {
  socket?.close();
  if (browser && browser.exitCode === null) {
    browser.kill('SIGTERM');
    await new Promise((resolve) => browser.once('exit', resolve));
  }
  await new Promise((resolve) => server.close(resolve));
  await rm(profileDir, { recursive: true, force: true });
}
