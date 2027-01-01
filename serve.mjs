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

const modules = [
  'src/core/virtual-pack.mjs', 'src/core/dbe-plans.mjs', 'src/virtual/adapter.mjs', 'src/virtual/runtime.mjs',
  'src/virtual/commands.mjs', 'src/virtual/conditions.mjs', 'src/virtual/fs.mjs',
  'src/virtual/git.mjs', 'src/virtual/lexer.mjs', 'src/virtual/pattern.mjs',
  'src/virtual/save.mjs', 'src/virtual/textdiff.mjs', 'src/virtual/training/evaluate.mjs',
  'src/virtual/db/compare.mjs', 'src/virtual/db/database.mjs',
  'src/virtual/db/engine-sqljs.mjs', 'src/virtual/db/statements.mjs',
];
for (const file of modules) routes.set('/' + file, [file, 'text/javascript; charset=utf-8']);
for (const id of ['CT-01', 'CT-02', 'CT-06', 'CT-08', 'DBE-01', 'DBE-05', 'DBE-07']) {
  for (const kind of ['tasks', 'cases']) {
    const file = 'src/virtual/training/' + kind + '/' + id + '.json';
    routes.set('/' + file, [file, 'application/json; charset=utf-8']);
  }
}
routes.set('/sqlite/sql-wasm.js', ['node_modules/sql.js/dist/sql-wasm.js', 'text/javascript; charset=utf-8']);
routes.set('/sqlite/sql-wasm.wasm', ['node_modules/sql.js/dist/sql-wasm.wasm', 'application/wasm']);

createServer(async (request, response) => {
  const entry = request.method === 'GET' && routes.get(request.url);
  if (!entry) { response.writeHead(404).end(); return; }
  try {
    const bytes = await readFile(new URL(entry[0], import.meta.url));
    response.writeHead(200, {
      'Content-Type': entry[1],
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
    }).end(bytes);
  } catch {
    response.writeHead(500).end();
  }
}).listen(4173, '127.0.0.1', () => process.stdout.write('http://127.0.0.1:4173/\n'));
