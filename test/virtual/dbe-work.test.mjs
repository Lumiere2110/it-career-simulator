// DBE 15業務の仕様書、誤答の分類、練習用の環境、保存と復元。合否そのものは training.test.mjs で確かめる。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createWorkbench } from '../../src/virtual/db/workbench.mjs';
import { runSchedule } from '../../src/virtual/db/sessions.mjs';
import { briefOf, DELIVERABLES, mistakesOf } from '../../src/virtual/training/briefs.mjs';
import { CATALOG, FIDELITY } from '../../src/virtual/training/catalog.mjs';
import { CATEGORIES, diagnoseSubmission, explainSample } from '../../src/virtual/training/diagnosis.mjs';
import { databaseExtension } from '../../src/virtual/training/evaluate-database.mjs';
import { evaluateSql, text } from '../../src/virtual/training/evaluate.mjs';
import { createAccidentLab, createPermissionLab, createTransferLab } from '../../src/virtual/training/practice-labs.mjs';
import { submissions } from './support/submissions.mjs';
import { wasmEngine } from './support/wasm-engine.mjs';

const load = (kind, id) => JSON.parse(readFileSync(new URL(`../../src/virtual/training/${kind}/${id}.json`, import.meta.url), 'utf8'));
const ids = CATALOG.map(item => item.id).filter(id => id.startsWith('DBE-'));
const evaluate = (id, submission) => evaluateSql({ cases: load('cases', id), submission, engine: wasmEngine, extension: databaseExtension });

test('15業務のすべてに、仕様書・成果物・確認の観点・よくある誤答・段階的なヒントがある', () => {
  assert.equal(ids.length, 15);
  for (const id of ids) {
    const [task, cases] = [load('tasks', id), load('cases', id)];
    const brief = briefOf(task, { engine: wasmEngine, fidelity: FIDELITY[id] ?? null });
    assert.ok(brief.purpose && brief.requester && brief.request, id);
    assert.ok(brief.deliverables.every(item => DELIVERABLES[item.kind] && item.title), id);
    assert.ok(new Set(brief.points.map(item => item.kind)).size >= 3, `${id}: 正常・異常・境界など、3種類以上`);
    assert.ok(brief.hints >= 3, id);
    assert.ok(mistakesOf(id).length >= 4, id);
    for (const item of mistakesOf(id)) for (const name of item.cases) assert.ok(cases.cases.some(entry => entry.id === name), `${id} ${item.id}: ${name}`);
    assert.ok(cases.cases.some(item => item.visible) && cases.cases.some(item => !item.visible), id);
    if (!['DBE-05', 'DBE-08'].includes(id)) assert.ok(brief.environment.length > 0, id);
  }
});

for (const [id, { right, wrong }] of Object.entries(submissions).filter(([name]) => name.startsWith('DBE-'))) {
  test(`${id}：誤答には原因の候補と次の一手が付き、作業は保存と初期化ができる`, () => {
    assert.deepEqual(diagnoseSubmission(id, evaluate(id, right[0])), { passed: true, categories: [], suspects: [], next: null });
    for (const [submission] of wrong) {
      const result = diagnoseSubmission(id, evaluate(id, submission));
      assert.equal(result.passed, false);
      assert.ok(result.categories.length && result.categories.every(item => CATEGORIES[item.category] && item.category !== 'OTHER'), JSON.stringify([id, submission, evaluate(id, submission).results.filter(item => !item.passed)]));
      assert.ok(result.next.length > 0);
      if (!['NOT_STARTED', 'SYNTAX', 'NAME', 'UNSUPPORTED'].includes(result.categories[0].category)) assert.ok(result.suspects.length, JSON.stringify([id, submission]));
    }
    const task = load('tasks', id);
    const bench = createWorkbench(wasmEngine, { work: { title: task.title, setup: text(task.starter.setup ?? '') } });
    const first = JSON.stringify(bench.compare());
    for (const sql of typeof right[0] === 'string' ? [right[0]] : id === 'DBE-11' ? Object.values(right[0]) : task.steps.map(step => right[0][step.id])) assert.equal(bench.execute(sql).code, 'OK', sql);
    const [saved, state] = [bench.save().data, JSON.stringify(bench.compare())];
    const again = createWorkbench(wasmEngine);
    assert.equal(again.load(saved).code, 'OK');
    assert.equal(JSON.stringify(again.compare()), state);
    assert.equal(again.reset().code, 'OK');
    assert.equal(JSON.stringify(again.compare()), first);
    bench.close(); again.close();
  });
}

test('見本の結果との違いを、抜け・余分・違う列に分ける', () => {
  const cases = load('cases', 'DBE-01');
  const explain = submission => explainSample({ cases, submission, engine: wasmEngine, caseId: 'sample' });
  const right = explain(submissions['DBE-01'].right[0]);
  assert.deepEqual([right.missingCount, right.extraCount, right.ordered], [0, 0, true]);
  const wrong = explain(submissions['DBE-01'].wrong[0][0]);
  assert.ok(wrong.missingCount > 0 && wrong.wrongColumns.includes('order_count'));
  assert.deepEqual(explain("SELECT 1 AS month").columns.missing, ['order_count', 'total_sales']);
  assert.equal(explainSample({ cases, submission: 'SELECT 1', engine: wasmEngine, caseId: 'year-boundary' }), null, '非公開ケースは調べられない');
  assert.equal(explain('SELEC'), null);
});

test('DBE-08：ロールを切り替えて試し、権限の一覧を見られる', async () => {
  const lab = await createPermissionLab(load('tasks', 'DBE-08'));
  assert.equal((await lab.apply('CREATE ROLE report_reader; GRANT SELECT (customer_id, city) ON customers TO report_reader')).code, 'OK');
  assert.equal((await lab.tryAs('report_reader', 'SELECT city FROM customers')).code, 'OK');
  assert.equal((await lab.tryAs('report_reader', 'SELECT * FROM customers')).code, '42501');
  assert.equal((await lab.tryAs('nobody', 'SELECT 1')).code, '42704');
  assert.equal((await lab.tryAs('x; DROP', 'SELECT 1')).code, 'INVALID_INPUT');
  const [reader] = lab.matrix();
  assert.deepEqual(reader.tables.find(item => item.table === 'customers').privileges.SELECT, ['customer_id', 'city']);
  assert.equal((await lab.apply('CREATE ROLE a; BEGIN; CREATE ROLE b; ROLLBACK')).code, 'OK');
  assert.deepEqual(lab.matrix().map(item => item.role), ['report_reader', 'a']);
});

test('DBE-11：最初の書き方は待ち合いになり、正解はどの順でもならない', () => {
  const task = load('tasks', 'DBE-11');
  const crossed = createTransferLab(wasmEngine, task);
  const steps = [['a', 'BEGIN'], ['b', 'BEGIN'], ['a', 'UPDATE accounts SET balance = balance - 3000 WHERE account_id = 1'], ['b', 'UPDATE accounts SET balance = balance - 500 WHERE account_id = 2'], ['a', 'UPDATE accounts SET balance = balance + 3000 WHERE account_id = 2']];
  for (const [name, sql] of steps) crossed.step(name, sql);
  assert.equal(crossed.step('b', 'UPDATE accounts SET balance = balance + 500 WHERE account_id = 1').code, 'DEADLOCK');
  for (const scripts of submissions['DBE-11'].right) for (const order of ['aabb', 'abab', 'abba', 'baba', 'bbaa', 'baab']) {
    const { deadlock, lab, failed } = runSchedule(wasmEngine, { setup: text(task.starter.setup), scripts, order: [...order, ...order] });
    assert.deepEqual([deadlock, failed], [false, []]);
    assert.deepEqual(lab.query('SELECT balance FROM accounts ORDER BY account_id').results[0].rows, [[7500], [10500], [5000]]);
  }
});

test('DBE-13：時点を指定した復旧の結果は、SQL で組み立てた正解と同じになる', () => {
  const task = load('tasks', 'DBE-13');
  const lab = createAccidentLab(wasmEngine, task);
  const bench = createWorkbench(wasmEngine, { work: { setup: text(task.starter.setup) } });
  bench.execute(submissions['DBE-13'].right[0].restore);
  const answer = bench.execute('SELECT * FROM orders_restored ORDER BY 1').results[0].rows;
  const now = bench.execute('SELECT * FROM orders ORDER BY 1').results[0].rows;
  assert.deepEqual(lab.query('SELECT * FROM orders ORDER BY 1').results[0].rows, now, '記録を全部重ねると、今の orders になる');
  assert.equal(lab.restore({ backup: 1, target: { time: '2026-12-25 14:05:00' }, inclusive: false }).code, 'OK');
  assert.deepEqual(lab.inspect('SELECT * FROM orders ORDER BY 1').results[0].rows, answer);
  lab.restore({ backup: 1, target: { time: '2026-12-25 14:05:00' } });
  assert.notDeepEqual(lab.inspect('SELECT * FROM orders ORDER BY 1').results[0].rows, answer, '事故の時刻を含めると、消えたままになる');
  bench.close();
});
