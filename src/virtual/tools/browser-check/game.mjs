// 使い方: node src/virtual/tools/browser-check/game.mjs "<ブラウザーの実行ファイル>" [all | start | database | programmer | network | saves]
// 部分を分けると、同時に動かせる。start 以外は、共通研修を終えた保存データから始める。
// ゲーム本体の画面で、新規ゲームから CT-01〜08 を順番に合格まで進める。操作は game-screen.mjs にある。
// 配信は本物の serve.mjs を使い、配信の許可リストと CSP もそのまま確かめる。足すのは、操作用のスクリプトと結果の受け取りだけ。
import { readFileSync } from 'node:fs';
import { createServer, Server } from 'node:http';
import { answers } from './answers.mjs';
import { launch } from './launch.mjs';
import { PARTS, seed } from './seeds.mjs';

const part = process.argv[3] ?? 'all';
if (part !== 'all' && !PARTS.includes(part)) throw new Error(`部分は all か ${PARTS.join('、')} です。`);

// serve.mjs はポートが決まっている。遊んでいる最中のゲームとぶつからないよう、空いているポートに替える。
const { listen } = Server.prototype;
const game = await new Promise((resolve, reject) => {
  Server.prototype.listen = function () { resolve(this); return this; };
  import('../../../../serve.mjs').catch(reject);
}).finally(() => { Server.prototype.listen = listen; });
const [serve] = game.listeners('request');

const script = readFileSync(new URL('game-screen.mjs', import.meta.url));
const start = JSON.stringify({ part, save: await seed(part) });
const solved = JSON.stringify(await answers());
let finish;
const finished = new Promise(resolve => { finish = resolve; });
const missing = new Set();
const server = createServer((request, response) => {
  if (request.url === '/check/game-screen.mjs') return response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end(script);
  if (request.url === '/check/answers.json') return response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(solved);
  if (request.url === '/check/part.json') return response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(start);
  if (request.url === '/check/report' && request.method === 'POST') {
    const chunks = [];
    return request.on('data', chunk => chunks.push(chunk)).on('end', () => { response.writeHead(204).end(); finish(JSON.parse(Buffer.concat(chunks))); });
  }
  if (request.url === '/') {
    const end = response.end.bind(response);
    response.end = body => end(String(body).replace('</body>', '<script type="module" src="/check/game-screen.mjs"></script></body>'));
  }
  response.on('finish', () => { if (response.statusCode >= 400) missing.add(`${response.statusCode} ${request.url}`); });
  return serve(request, response);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

const stop = launch(process.argv[2], `http://127.0.0.1:${server.address().port}/`);
const timer = setTimeout(() => finish(null), 300_000);
const report = await finished;
clearTimeout(timer);
stop();
server.close();
server.closeAllConnections();

if (!report) { console.error('5 分以内に結果が返りませんでした。'); process.exit(1); }
console.log(report.agent + (report.improved ? '（training-ui.patch を当てたゲーム）' : '') + (report.sqlOpen ? '（自由入力の SQL を許可）' : '') + (report.freeQuery ? '（free-query.patch を当てたゲーム）' : ''));
for (const { name, passed, error, ms } of report.results) console.log(`${passed ? '成功' : '失敗'} ${name} ${ms}ms${error ? '\n     ' + error : ''}`);
const problems = [...missing, ...report.problems];
for (const problem of problems) console.log(`失敗 ページのエラー: ${problem}`);
process.exit(report.results.length === report.total && report.results.every(item => item.passed) && !problems.length ? 0 : 1);
