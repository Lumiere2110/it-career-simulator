import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');

// The server always listens on one port, so ask the operating system for a free one instead.
async function serve(env) {
  const source = `import { Server } from 'node:http'; const { listen } = Server.prototype;
Server.prototype.listen = function () { return listen.call(this, 0, '127.0.0.1', () => process.stdout.write('PORT ' + this.address().port + '\\n')); };
await import(${JSON.stringify(pathToFileURL(new URL('serve.mjs', root).pathname.replace(/^\/(?=\w:)/, '')).href)});`;
  const { IT_CAREER_FREE_SQL: _, ...rest } = process.env;
  const child = spawn(process.execPath, ['--input-type=module', '-e', source], { cwd: root, env: { ...rest, ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
  const port = await new Promise((resolve, reject) => {
    child.on('exit', code => reject(new Error('server exited ' + code)));
    child.stdout.on('data', text => { const match = /PORT (\d+)/.exec(text); if (match) resolve(match[1]); });
  });
  return { get: path => fetch(`http://127.0.0.1:${port}${path}`), stop: () => child.kill() };
}

test('free-form SQL is refused unless the person starting the server opts in', async () => {
  for (const [env, expected] of [[{}, false], [{ IT_CAREER_FREE_SQL: 'true' }, false], [{ IT_CAREER_FREE_SQL: '1' }, true]]) {
    const server = await serve(env);
    try { assert.deepEqual(await (await server.get('/lab-config.json')).json(), { freeSql: expected }); } finally { server.stop(); }
  }
});

test('every module the practice lab and its workers import is served', async () => {
  const server = await serve({});
  const seen = new Set();
  const visit = async path => {
    if (seen.has(path)) return;
    seen.add(path);
    const response = await server.get('/' + path);
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get('content-security-policy'), /connect-src 'self'/);
    await response.arrayBuffer();
    for (const [, target] of read(path).matchAll(/^(?:import|export)\b[^;]*?from '(\.[^']+)'/gm)) await visit(posix.join(posix.dirname(path), target));
  };
  try {
    for (const entry of ['src/core/practice-lab.mjs', 'src/virtual/browser/practice-worker.mjs', 'src/virtual/browser/workbench-worker.mjs']) await visit(entry);
  } finally { server.stop(); }
  assert.ok(seen.size > 40);
});

test('the practice lab never receives the game state or the save', () => {
  const lab = read('src/core/practice-lab.mjs');
  assert.doesNotMatch(lab, /dispatch|serialize|indexedDB|localStorage|innerHTML|core\/game/);
});
