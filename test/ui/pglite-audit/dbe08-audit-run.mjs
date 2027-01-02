import { spawn } from 'node:child_process';
import { readFile, mkdtemp } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const [browser, vendor, mode] = process.argv.slice(2);
if (!browser || !vendor) throw new Error('Usage: node dbe08-audit-run.mjs browser-executable pglite-dist-directory');
const local = name => new URL(name, import.meta.url);
const types = { js: 'text/javascript', wasm: 'application/wasm', data: 'application/octet-stream' };
const policy = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'";
let crossOriginHits = 0;
let auditUrl;
const other = createServer((req, res) => {
  if (req.url === '/game') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end('<script type="module" src="/game.mjs"></script>');
  }
  if (req.url === '/game.mjs') {
    res.writeHead(200, { 'Content-Type': 'text/javascript' });
    return res.end('const db = indexedDB.open("game-save-audit", 1); db.onsuccess = () => { db.result.close(); location.replace(' + JSON.stringify(auditUrl) + '); };');
  }
  if (req.url === '/probe') crossOriginHits++;
  res.writeHead(204).end();
});
const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
await listen(other);
let finish;
const result = new Promise(resolve => { finish = resolve; });
let activateFirefoxCover;
const server = createServer(async (req, res) => {
  res.setHeader('Content-Security-Policy', policy);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const send = (type, body) => res.writeHead(200, { 'Content-Type': type }).end(body);
  try {
    if (req.method === 'POST' && req.url === '/report') {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 10000) return res.writeHead(413).end();
      }
      res.writeHead(204).end();
      finish(JSON.parse(body));
      return;
    }
    if (req.method !== 'GET') return res.writeHead(405).end();
    if (req.url === '/' || req.url === '/?background') return send('text/html', '<meta charset="utf-8"><script type="module" src="/page.mjs"></script>');
    if (req.url === '/background-ready' && activateFirefoxCover) {
      await activateFirefoxCover();
      return res.writeHead(204).end();
    }
    if (req.url === '/cover') return send('text/html', '<title>Background audit cover</title>');
    if (req.url === '/favicon.ico') return res.writeHead(204).end();
    if (req.url === '/page.mjs') return send('text/javascript', await readFile(local('./dbe08-audit-page.mjs')));
    if (req.url === '/worker.mjs') return send('text/javascript', await readFile(local('./dbe08-audit-worker.mjs')));
    if (req.url === '/outside.json') return send('application/json', JSON.stringify('http://127.0.0.1:' + other.address().port + '/probe'));
    const asset = /^\/vendor\/([\w-]+\.(js|wasm|data))$/.exec(req.url);
    if (asset) return send(types[asset[2]], await readFile(resolve(vendor, asset[1])));
    res.writeHead(404).end();
  } catch { res.writeHead(500).end(); }
});
await listen(server);
auditUrl = 'http://127.0.0.1:' + server.address().port + '/' + (mode === 'background' ? '?background' : '');
const url = 'http://127.0.0.1:' + other.address().port + '/game';
const profile = await mkdtemp(join(tmpdir(), 'pglite-audit-'));
const firefox = /firefox/i.test(browser);
const useBiDi = firefox && mode === 'background';
const args = firefox ? ['--headless', '--no-remote', '--profile', profile, url]
  : ['--headless', '--no-first-run', '--disable-background-networking', '--disable-popup-blocking', '--user-data-dir=' + profile, url];
if (useBiDi) args.unshift('--remote-debugging-port=0');
const processHandle = spawn(browser, args, { windowsHide: true, stdio: useBiDi ? ['ignore', 'pipe', 'pipe'] : 'ignore' });
if (useBiDi) {
  let endpointResolve;
  const endpoint = new Promise(resolve => { endpointResolve = resolve; });
  const readEndpoint = chunk => {
    const address = String(chunk).match(/WebDriver BiDi listening on (ws:\/\/[^\s]+)/)?.[1];
    if (address) endpointResolve(address);
  };
  processHandle.stdout.on('data', readEndpoint);
  processHandle.stderr.on('data', readEndpoint);
  activateFirefoxCover = async () => {
    const socket = new WebSocket((await endpoint) + '/session');
    try {
      await new Promise((resolve, reject) => {
        socket.addEventListener('open', resolve, { once: true });
        socket.addEventListener('error', reject, { once: true });
      });
      let id = 0;
      const send = (method, params) => new Promise((resolve, reject) => {
        const requestId = ++id;
        const receive = event => {
          const message = JSON.parse(event.data);
          if (message.id !== requestId) return;
          socket.removeEventListener('message', receive);
          if (message.type === 'error') reject(new Error(message.message));
          else resolve(message.result);
        };
        socket.addEventListener('message', receive);
        socket.send(JSON.stringify({ id: requestId, method, params }));
      });
      await send('session.new', { capabilities: {} });
      const { context } = await send('browsingContext.create', { type: 'tab' });
      await send('browsingContext.activate', { context });
    } finally { socket.close(); }
  };
}
processHandle.once('error', error => finish({ error: error.message }));
processHandle.once('exit', code => finish({ error: 'Browser exited before reporting (' + code + ')' }));
const timer = setTimeout(() => finish({ error: 'No browser report within 45 seconds' }), 45000);
try {
  const report = await result;
  console.log(JSON.stringify({ ...report, crossOriginHits }, null, 2));
  if (report.error) process.exitCode = 1;
} finally {
  clearTimeout(timer);
  processHandle.kill();
  server.closeAllConnections();
  other.closeAllConnections();
  server.close();
  other.close();
}
