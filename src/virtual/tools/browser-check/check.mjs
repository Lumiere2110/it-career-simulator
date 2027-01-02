// 実際のブラウザーで、SQL の実行・停止・復元・評価を確かめる。run.mjs から開く。
import { createWorkspaceAdapter } from '../../adapter.mjs';
import { createLesson } from '../../training/lesson.mjs';
import { createSqlClient } from '../../browser/sql-client.mjs';
import { checkDebugScreen } from './debug-screen.mjs';
import { checkJobs } from './jobs.mjs';
import { checkTrainingScreens } from './training-screen.mjs';
import { checkRecordsScreen } from './records-screen.mjs';

const results = [];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
async function check(name, action) {
  const started = performance.now();
  let error = null;
  try { await action(); } catch (reason) { error = String(reason?.message ?? reason); }
  results.push({ name, passed: !error, error, ms: Math.round(performance.now() - started) });
}
const expect = (actual, wanted, label = '') => {
  if (!same(actual, wanted)) throw new Error(`${label} ${JSON.stringify(actual)?.slice(0, 300)} !== ${JSON.stringify(wanted)?.slice(0, 300)}`);
};

const urls = { workerUrl: new URL('../../browser/sql-worker.mjs', import.meta.url), wasmUrl: new URL('../../db/vendor/sqlite3.wasm', import.meta.url) };
const client = createSqlClient(urls);
const last = async sql => { const { code, results: list } = await client.execute(sql); return [code, list?.at(-1)?.rows]; };
const SETUP = "CREATE TABLE a (id INTEGER PRIMARY KEY, n TEXT UNIQUE, v INTEGER CHECK (v > 0)); INSERT INTO a VALUES (1, 'x', 1), (2, 'い', 2)";
// 1回の関数の中で時間がかかり、SQLite の時間制限では止まらない。
const STUCK = "SELECT instr(printf('%0900000d', 0), printf('%0450000d', 1))";
const data = await (await fetch('/expected.json')).json();

await check('表の作成・追加・更新・削除・検索', async () => {
  expect((await client.reset(SETUP)).code, 'OK');
  expect(await last("INSERT INTO a VALUES (3, 'y', 3); UPDATE a SET v = 9 WHERE id = 1; DELETE FROM a WHERE id = 2; SELECT * FROM a ORDER BY id"), ['OK', [[1, 'x', 9], [3, 'y', 3]]]);
});
await check('取引の確定と取り消し', async () => {
  expect((await client.execute('BEGIN; DELETE FROM a')).inTransaction, true);
  expect(await last('SELECT count(*) FROM a; ROLLBACK; SELECT count(*) FROM a'), ['OK', [[2]]]);
  expect(await last("BEGIN; INSERT INTO a VALUES (4, 'z', 4); COMMIT; SELECT count(*) FROM a"), ['OK', [[3]]]);
});
await check('制約違反・構文の誤り・禁止した操作', async () => {
  for (const [sql, code] of [["INSERT INTO a VALUES (9, 'x', 1)", 'UNIQUE_VIOLATION'], ["INSERT INTO a VALUES (9, 'q', 0)", 'CHECK_VIOLATION'],
    ['SELEC 1', 'SYNTAX_ERROR'], ['SELECT * FROM zzz', 'UNKNOWN_TABLE'], ["ATTACH 'x.db' AS x", 'FORBIDDEN_SQL'], ["VACUUM INTO 'x.db'", 'FORBIDDEN_SQL']]) {
    expect((await client.execute(sql)).code, code, sql);
  }
});
await check('終わらない検索を時間で止める', async () => {
  expect((await client.execute('WITH RECURSIVE t(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM t) SELECT count(*) FROM t')).code, 'TIME_LIMIT');
  expect(await last('SELECT count(*) FROM a'), ['OK', [[3]]]);
});
await check('止まらない処理は Worker ごと止め、確定済みの状態に戻す', async () => {
  const quick = createSqlClient({ ...urls, timeout: 2500 });
  await quick.reset(SETUP);
  await quick.execute("INSERT INTO a VALUES (3, 'kept', 3)");
  await quick.execute("BEGIN; INSERT INTO a VALUES (4, 'lost', 4)");
  const stopped = await quick.execute(STUCK);
  expect([stopped.code, stopped.restarted], ['WORKER_TIMEOUT', true]);
  const after = await quick.execute('SELECT n FROM a ORDER BY id');
  expect([after.results[0].rows, after.inTransaction], [[['x'], ['い'], ['kept']], false]);
  quick.close();
  expect((await quick.execute('SELECT 1')).code, 'CLOSED');
});
await check('控えを JSON にし、別の接続で復元する', async () => {
  const { dump } = JSON.parse(JSON.stringify(await client.dump()));
  const other = createSqlClient(urls);
  expect((await other.restore(dump)).code, 'OK');
  expect((await other.schema()).schema, (await client.schema()).schema);
  expect((await other.dump()).dump, dump);
  expect((await other.restore({ version: 9 })).code, 'INVALID_DUMP');
  expect((await other.dump()).dump, dump);
  other.close();
});
await check('ブラウザーの保存領域と外部の通信先を使わない', async () => {
  const databases = await indexedDB.databases?.() ?? [];
  expect([localStorage.length, sessionStorage.length, databases.length], [0, 0, 0]);
  const names = [];
  try { for await (const name of (await navigator.storage.getDirectory()).keys()) names.push(name); } catch { /* 使えないブラウザーでは確認しない */ }
  expect(names, []);
  const outside = performance.getEntriesByType('resource').filter(item => new URL(item.name).origin !== location.origin);
  expect(outside.length, 0);
});
for (const { id, cases, submissions } of data.sql) {
  await check(`${id}：Node.js と同じ評価になる（${submissions.length} 件）`, async () => {
    for (const { submission, report } of submissions) expect((await client.evaluate(cases, submission)).report, report, JSON.stringify(submission).slice(0, 80));
  });
}
await check('端末の業務を開始から合格まで進める', async () => {
  const { task, cases, lines } = data.workspace;
  const adapter = createWorkspaceAdapter(task, cases);
  let state = adapter.create();
  expect(adapter.evaluate(state).passed, false);
  for (const line of lines) { const result = adapter.command(state, line); expect(result.code, 'OK', line); state = result.state; }
  expect([adapter.valid(state), adapter.evaluate(state).passed], [true, true]);
});
await check('CT-06 の研修を、実演から合格まで進める', async () => {
  const { task, cases, answers } = data.lesson;
  const lesson = createLesson({ task, cases, sql: client });
  let state = lesson.create();
  const act = async action => { const result = await lesson.act(state, action); expect(result.code, 'OK', JSON.stringify(action)); state = result.state; return result; };
  const answer = (step, sql) => act({ type: 'operate', name: 'answer', args: [step, sql] });
  while (state.stage === 'demo') await act({ type: 'next' });
  await answer('cheap-books', 'SELECT title, price FROM books WHERE price <= 3000 ORDER BY price');
  expect([state.stage, state.step], ['guided', 1]);
  await act({ type: 'skip' });
  for (const [step, sql] of Object.entries(answers)) await answer(step, sql);
  await act({ type: 'submit' });
  await act({ type: 'review' });
  expect([state.stage, lesson.valid(JSON.parse(JSON.stringify(state)))], ['approved', true]);
});
client.close();
await checkTrainingScreens({ check, expect, data });
await checkDebugScreen({ check, expect });
await checkRecordsScreen({ check, expect });
await checkJobs({ check, expect, data, wasmUrl: urls.wasmUrl });

document.querySelector('#log').textContent = results.map(item => `${item.passed ? '成功' : '失敗'} ${item.name} ${item.ms}ms ${item.error ?? ''}`).join('\n');
await fetch('/report', { method: 'POST', body: JSON.stringify({ agent: navigator.userAgent, results }) });
