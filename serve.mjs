import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const routes = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/main.mjs', ['main.mjs', 'text/javascript; charset=utf-8']],
  ['/src/core/network-training.mjs', ['src/core/network-training.mjs', 'text/javascript; charset=utf-8']],
  ['/src/virtual/network.mjs', ['src/virtual/network.mjs', 'text/javascript; charset=utf-8']],
  ['/fixtures/network-lessons.json', ['fixtures/network-lessons.json', 'application/json; charset=utf-8']],
  ['/src/core/terminal.mjs', ['src/core/terminal.mjs', 'text/javascript; charset=utf-8']],
  ['/fixtures/terminal-lessons.json', ['fixtures/terminal-lessons.json', 'application/json; charset=utf-8']],
  ['/src/core/game.mjs', ['src/core/game.mjs', 'text/javascript; charset=utf-8']],
  ['/src/programmer/evaluate.mjs', ['src/programmer/evaluate.mjs', 'text/javascript; charset=utf-8']],
  ['/fixtures/foundation-pack.json', ['fixtures/foundation-pack.json', 'application/json; charset=utf-8']],
]);

createServer(async (request, response) => {
  const entry = request.method === 'GET' && routes.get(request.url);
  if (!entry) { response.writeHead(404).end(); return; }
  try {
    const bytes = await readFile(new URL(entry[0], import.meta.url));
    response.writeHead(200, {
      'Content-Type': entry[1],
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
    }).end(bytes);
  } catch {
    response.writeHead(500).end();
  }
}).listen(4173, '127.0.0.1', () => process.stdout.write('http://127.0.0.1:4173/\n'));
