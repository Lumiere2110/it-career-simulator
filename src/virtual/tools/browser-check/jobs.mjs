// 仮想 Linux・Git・データベース管理・追加実務・長期プロジェクトの、ブラウザーでの確認。check.mjs から呼ぶ。
import { createWorkspaceAdapter } from '../../adapter.mjs';
import { createSqlClient } from '../../browser/sql-client.mjs';
import { createRecordsAdapter } from '../../projects/kit.mjs';
import { operationOf } from '../../jobs/workspace.mjs';
import { linux } from '../../os/kernel.mjs';
import { createRuntime } from '../../runtime.mjs';

export function play(adapter, steps) {
  let state = adapter.create();
  for (const step of steps) {
    const [name, args] = adapter.act ? ['act', [step]] : operationOf(step);
    ({ state } = adapter[name](state, ...args));
  }
  return state;
}
// 長い保存データは、短い値にして比べる。
export const digest = text => { let hash = 0xcbf29ce484222325n; for (const char of text) hash = BigInt.asUintN(64, (hash ^ BigInt(char.codePointAt(0))) * 0x100000001b3n); return `${text.length}:${hash.toString(16)}`; };

export async function checkJobs({ check, expect, data, wasmUrl }) {
  const workerUrl = name => new URL(`../../browser/${name}.mjs`, import.meta.url);

  for (const [kind, list] of Object.entries(data.terminal)) {
    await check(`${kind} の業務 ${list.length} 種: 操作の結果と評価が Node.js と同じ`, async () => {
      for (const { task, cases, plays } of list) for (const { steps, state, report } of plays) {
        const adapter = createWorkspaceAdapter(task, cases, { system: linux });
        const saved = play(adapter, steps);
        expect(digest(saved), state, task.id);
        expect(adapter.evaluate(saved), report, task.id);
      }
    });
  }
  await check('仮想 Linux: 終わらない命令・出力・再帰を止め、状態を変えない', async () => {
    const runtime = createRuntime({ scenarios: [{ id: 's', version: 1, cwd: '/home/mio', system: { users: [{ name: 'mio', uid: 1000, groups: ['sudo'] }] }, tasks: {} }], system: linux });
    const { data: { sessionId } } = runtime.createSession('s', 1);
    const before = runtime.snapshot(sessionId).data;
    for (const line of ['while true; do :; done', 'f() { f; }; f', 'while true; do echo x >> big; done', 'x=a; while true; do x=$x$x; done']) {
      const started = performance.now();
      const { code } = runtime.execute(sessionId, 0, line);
      expect([code, runtime.snapshot(sessionId).data === before], ['LIMIT_EXCEEDED', true], line);
      if (performance.now() - started > 5000) throw new Error(`${line} に ${Math.round(performance.now() - started)}ms かかりました`);
    }
  });

  const practice = createSqlClient({ workerUrl: workerUrl('practice-worker'), wasmUrl, evaluateTimeout: 30000, timeout: 30000 });
  await check(`DB の業務 ${data.sqlJobs.length} 種: Worker での評価が Node.js と同じ`, async () => {
    for (const { cases, submissions } of data.sqlJobs) for (const { submission, report } of submissions) expect((await practice.evaluate(cases, submission)).report, report, cases.taskId);
  });
  for (const { project, seed, steps } of data.projects) {
    await check(`${project}: 成果物を引き継いで最後まで進める`, async () => {
      const artifacts = (await practice.call('npcArtifacts', project, seed)).data;
      for (const { step, answer, artifact } of steps) {
        const { code, data: job } = await practice.call('openStep', project, step, artifacts, seed);
        expect([code, 'solution' in job], ['OK', false], step);
        const submission = job.kind === 'sql' ? answer : play(job.kind === 'records' ? createRecordsAdapter(job) : createWorkspaceAdapter(job.task, job.cases, { system: linux }), answer);
        const done = await practice.call('deliver', project, step, artifacts, submission, seed);
        expect([done.code, done.data?.report?.passed, done.data?.artifact?.data === artifact], ['OK', true, true], step);
        artifacts.push(done.data.artifact);
      }
    });
  }
  practice.close();

  await check('データベース管理: 複数の DB、編集、CSV、控え、差分、強制停止からの復帰', async () => {
    const bench = createSqlClient({ workerUrl: workerUrl('workbench-worker'), wasmUrl, timeout: 4000 });
    const ok = async (...args) => { const result = await bench.call(...args); expect(result.code, 'OK', args[0]); return result; };
    await ok('open', { shop: { title: '店舗', setup: 'CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL, price INTEGER CHECK (price > 0)); INSERT INTO items VALUES (1, \'本\', 100)' }, hr: { setup: 'CREATE TABLE staff (id INTEGER PRIMARY KEY)' } });
    expect((await ok('list')).databases.map(item => item.name), ['shop', 'hr']);
    const { id } = await ok('backup', '最初');
    await ok('insertRecord', 'items', { id: 2, name: '紙', price: 50 });
    expect((await bench.call('updateRecord', 'items', { id: 2 }, { price: 0 })).code, 'CHECK_VIOLATION');
    await ok('importCsv', 'items', 'id,name,price\n3,"ペン, 赤",70\n');
    expect((await ok('exportCsv', 'SELECT name FROM items ORDER BY id')).rows, 3);
    expect((await ok('compare', id)).data.length, 2);
    const stuck = await bench.call('execute', "SELECT instr(printf('%0900000d', 0), printf('%0450000d', 1))");
    expect([stuck.code, stuck.restarted], ['WORKER_TIMEOUT', true]);
    expect((await ok('records', 'items')).total, 3);
    expect((await bench.call('execute', 'SELECT * FROM staff')).code, 'UNKNOWN_TABLE');
    expect((await bench.call('load', '{"broken":1}')).code, 'INVALID_SAVE');
    await ok('restoreBackup', id);
    expect((await ok('records', 'items')).total, 1);
    expect((await bench.call('constructor')).code, 'UNKNOWN_METHOD');
    bench.close();
  });
}
