// 使い方: node src/virtual/tools/browser-check/run.mjs "<ブラウザーの実行ファイル>"
// 画面を出さずにブラウザーを起動し、check.mjs の結果を表示する。ゲーム本体に近い CSP を付ける。
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { evaluateSqlTask } from '../../adapter.mjs';
import { databaseExtension } from '../../training/evaluate-database.mjs';
import { createWasmEngine } from '../../db/engine-wasm.mjs';
import { submissions } from '../../../../test/virtual/support/submissions.mjs';

const browser = process.argv[2];
if (!browser) throw new Error('ブラウザーの実行ファイルを指定してください。');
const source = new URL('../../', import.meta.url);
const read = path => readFileSync(new URL(path, source));
const load = (kind, id) => JSON.parse(read(`training/${kind}/${id}.json`));
const engine = await createWasmEngine({ wasm: read('db/vendor/sqlite3.wasm'), now: () => performance.now() });

const expected = JSON.stringify({
  sql: Object.entries(submissions).map(([id, { right, wrong }]) => {
    const cases = load('cases', id);
    return { id, cases, submissions: [...right, ...wrong.map(item => item[0])].map(submission => ({ submission, report: evaluateSqlTask(cases, submission, engine, false, databaseExtension) })) };
  }),
  lesson: { task: load('tasks', 'CT-06'), cases: load('cases', 'CT-06'), answers: submissions['CT-06'].right[0] },
  workspace: { task: load('tasks', 'CT-02'), cases: load('cases', 'CT-02'), lines: ['grep ERROR /srv/app/logs/app.log > errors.txt', 'mkdir review',
    'cp /srv/app/conf/web.conf /srv/app/conf/batch/night.conf review', 'chmod u+x /srv/app/scripts/backup.sh'] },
});

const TYPES = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm' };
const served = new Set(readdirSync(source, { recursive: true }).map(name => '/src/virtual/' + name.replaceAll('\\', '/')).filter(name => extname(name) in TYPES));
const CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'";

let finish;
const finished = new Promise(resolve => { finish = resolve; });
const server = createServer((request, response) => {
  const headers = { 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff' };
  if (request.method === 'POST' && request.url === '/report') {
    const chunks = [];
    request.on('data', chunk => chunks.push(chunk)).on('end', () => { response.writeHead(204).end(); finish(JSON.parse(Buffer.concat(chunks))); });
  } else if (request.url === '/expected.json') response.writeHead(200, { ...headers, 'Content-Type': 'application/json' }).end(expected);
  else if (served.has(request.url)) response.writeHead(200, { ...headers, 'Content-Type': TYPES[extname(request.url)] }).end(read(request.url.replace('/src/virtual/', '')));
  else response.writeHead(404).end();
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

const url = `http://127.0.0.1:${server.address().port}/src/virtual/tools/browser-check/index.html`;
const profile = mkdtempSync(join(tmpdir(), 'browser-check-'));
const args = /firefox/i.test(browser) ? ['--headless', '--no-remote', '--profile', profile, url]
  : ['--headless=new', '--no-first-run', '--disable-extensions', `--user-data-dir=${profile}`, url];
const child = spawn(browser, args, { stdio: 'ignore' });
const timer = setTimeout(() => finish(null), 90_000);
const report = await finished;
clearTimeout(timer);
if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
else child.kill();
server.close();

if (!report) { console.error('90 秒以内に結果が返りませんでした。'); process.exit(1); }
console.log(report.agent);
for (const { name, passed, error, ms } of report.results) console.log(`${passed ? '成功' : '失敗'} ${name} ${ms}ms${error ? '\n     ' + error : ''}`);
process.exit(report.results.every(item => item.passed) ? 0 : 1);
