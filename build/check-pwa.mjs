// Comprueba con Chrome sin ventana que la app se puede instalar y funciona sin conexión.
//   node build/check-pwa.mjs [url]   (con el servidor local en marcha)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const URL_ = process.argv[2] || 'http://localhost:4330/';
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => fs.existsSync(p));
const PORT = 9333;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radares-chrome-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${dir}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 40 && !target; i++) {
  await sleep(250);
  try { target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent('about:blank')}`, { method: 'PUT' })).json(); } catch {}
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evalJs = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;

await send('Page.enable');
await send('Page.navigate', { url: URL_ });
await sleep(5000);
const out = {};
out.sw = await evalJs(`navigator.serviceWorker.getRegistration().then(r => r ? (r.active ? 'activo' : r.installing ? 'instalándose' : 'esperando') : 'sin registrar')`);
out.caches = await evalJs(`caches.keys().then(async ks => Promise.all(ks.map(async k => k + ': ' + (await (await caches.open(k)).keys()).length)))`);
const inst = await send('Page.getInstallabilityErrors');
out.installable = inst.result ? (inst.result.installabilityErrors.length ? inst.result.installabilityErrors.map((e) => e.errorId) : 'sí') : inst.error?.message;
const man = await send('Page.getAppManifest');
out.manifestErrors = man.result ? man.result.errors.map((e) => e.message) : man.error?.message;
// sin conexión
await send('Network.enable');
await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
await send('Page.reload', { ignoreCache: false });
await sleep(3000);
out.offlineTitle = await evalJs('document.title');
out.offlineData = await evalJs(`document.getElementById('dataInfo').textContent`);
const errs = await evalJs('JSON.stringify(window.__radares ? "estado ok" : "sin estado")');
out.offlineApp = errs;
console.log(JSON.stringify(out, null, 2));
ws.close();
chrome.kill();
await sleep(500);
try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
process.exit(0);
