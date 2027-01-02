import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createWorkspaceAdapter } from '../../src/virtual/adapter.mjs';
import { actArtifact, ARTIFACT_KINDS, artifactsView, createArtifacts, crossCheck, draftDefinition, draftDiff, draftEr, draftTests, emptyArtifact, inspectArtifact, readArtifacts } from '../../src/virtual/business/artifacts.mjs';
import { createDatabase } from '../../src/virtual/db/database.mjs';
import { createWorkbench } from '../../src/virtual/db/workbench.mjs';
import { checkOperations, compareOutput, createEvaluators, historyOfSql } from '../../src/virtual/evaluators.mjs';
import { createContinuousWork, verifyJob, WORK_CATEGORIES } from '../../src/virtual/jobs/continuous.mjs';
import { createJob, standardJobs } from '../../src/virtual/jobs/index.mjs';
import { linux } from '../../src/virtual/os/kernel.mjs';
import { briefOf } from '../../src/virtual/training/briefs.mjs';
import { LABS } from '../../src/virtual/training/labs.mjs';
import { submissions } from './support/submissions.mjs';
import { wasmEngine as engine } from './support/wasm-engine.mjs';

const load = (kind, id) => JSON.parse(readFileSync(new URL(`../../src/virtual/training/${kind}/${id}.json`, import.meta.url), 'utf8'));
const evaluators = createEvaluators({ engine, system: linux });
const evaluate = (id, submission, mode) => evaluators.evaluate({ task: load('tasks', id), cases: load('cases', id), submission, mode });
const FIELDS = ['cases', 'code', 'comments', 'contract', 'diagnosis', 'hiddenFailures', 'passed'];

test('SQL・権限・端末・報告書の評価を、同じ形で受け取れる', async () => {
  const sql = await evaluate('DBE-01', submissions['DBE-01'].wrong[1][0]);
  assert.deepEqual([sql.passed, sql.cases, sql.hiddenFailures > 0, sql.diagnosis.categories[0].category], [false, [{ id: 'sample', public: true, passed: true }], true, 'SAMPLE_ONLY']);
  assert.equal((await evaluate('DBE-01', submissions['DBE-01'].wrong[1][0], 'trial')).passed, true, '試しでは、公開ケースだけを見る');
  const roles = await evaluate('DBE-08', 'CREATE ROLE order_app; CREATE ROLE report_reader;');
  assert.deepEqual([roles.passed, roles.engine, roles.diagnosis.categories[0].category], [false, 'model', 'PRIVILEGE']);
  const [task, cases] = [load('tasks', 'CT-01'), load('cases', 'CT-01')];
  const desk = await evaluate('CT-01', createWorkspaceAdapter(task, cases).create());
  assert.deepEqual([desk.passed, desk.diagnosis.categories[0].category], [false, 'FILES']);
  const { task: report, cases: definition } = LABS['CT-10-LAB'];
  const { createRecordsAdapter } = await import('../../src/virtual/projects/kit.mjs');
  const blank = await evaluators.evaluate({ task: report, cases: definition, submission: createRecordsAdapter({ cases: definition }).create() });
  assert.equal(blank.passed, false);
  for (const result of [sql, desk, blank]) assert.deepEqual(Object.keys(result).sort(), FIELDS);
  assert.ok(!JSON.stringify(sql).includes('ROW_'), '非公開ケースの理由は返さない');
});

test('評価できない依頼は、合格にせず理由を返す', async () => {
  const [task, cases] = [load('tasks', 'DBE-01'), load('cases', 'DBE-01')];
  const code = async request => { const result = await evaluators.evaluate(request); assert.equal(result.passed, false); return result.code; };
  assert.equal(await code({ task: { ...task, evaluator: { id: 'toString' } }, cases, submission: '' }), 'UNKNOWN_EVALUATOR');
  assert.equal(await code({ task, cases: { ...cases, taskId: 'X' }, submission: '' }), 'INVALID_REQUEST');
  assert.equal(await code({ task, cases, submission: '', mode: 'x' }), 'INVALID_REQUEST');
  for (const submission of [null, 1, ['a'], { main: 1 }, 'x'.repeat(70_000)]) assert.equal(await code({ task, cases, submission }), 'INVALID_SUBMISSION');
  assert.equal((await createEvaluators().evaluate({ task, cases, submission: 'SELECT 1' })).code, 'SQL_ENGINE_UNAVAILABLE');
  assert.equal(await code({ task: load('tasks', 'CT-01'), cases: load('cases', 'CT-01'), submission: '{}' }), 'INVALID_SAVE');
  assert.equal(await code(), 'UNKNOWN_EVALUATOR');
});

test('追加実務の68種も、同じ入口で評価できる', async () => {
  for (const job of standardJobs()) {
    const submission = job.task.evaluator.id === 'virtual.sql' ? job.solution.answer : null;
    if (submission === null) continue;
    assert.equal((await evaluators.evaluate({ ...job, submission })).passed, true, job.task.id);
    const wrong = await evaluators.evaluate({ ...job, submission: job.solution.mistakes[0] });
    assert.ok(!wrong.passed && wrong.diagnosis.categories.length, job.task.id);
  }
});

test('出力の比較は、許した違いだけを無視し、違う行を示す', () => {
  const same = (...args) => compareOutput(...args);
  assert.equal(same('a  \nb\r\n\n', 'a\nb').equal, true);
  assert.deepEqual(same('a\nc', 'a\nb'), { equal: false, reason: 'DIFFERENT_LINE', line: 2 });
  assert.deepEqual([same('', 'a').reason, same('a', 'a\nb').reason, same('a\nb', 'a').reason], ['MISSING_LINE', 'MISSING_LINE', 'EXTRA_LINE']);
  assert.equal(same('b\na', 'a\nb').equal, false);
  assert.equal(same('b\na', 'a\nb', { order: false }).equal, true);
  assert.equal(same('a\na', 'a\nb', { order: false }).reason, 'MISSING_LINE');
  assert.equal(same(' A   B', 'a b', { ignoreCase: true, ignoreSpace: true }).equal, true);
  assert.equal(same('avg 3.3333', 'avg 3.33', { tolerance: 0.01 }).equal, true);
  assert.equal(same('avg 3.5', 'avg 3.33', { tolerance: 0.01 }).equal, false);
  assert.equal(same('a\n', 'a', { exact: true }).equal, false);
});

test('操作の履歴は、順番・回数・していないことを調べる', () => {
  const database = createDatabase(engine);
  database.execute('CREATE TABLE t (a INTEGER)');
  database.recordEvents();
  database.execute('SELECT * FROM t; BEGIN; UPDATE t SET a = 1; SELECT * FROM t; COMMIT');
  const history = historyOfSql(database.events());
  const change = { kind: 'change', target: 't' };
  const look = { kind: 'query', target: 't' };
  const unmet = rules => checkOperations(history, rules).unmet.map(item => item.id);
  assert.deepEqual(unmet([{ id: 'looked', type: 'before', first: look, then: change }, { id: 'checked', type: 'after_last', match: change, then: look }, { id: 'inside', type: 'never', match: { ...change, inTransaction: false } }, { id: 'once', type: 'at_most', match: change, count: 1 }]), []);
  assert.deepEqual(unmet([{ id: 'drop', type: 'did', match: { kind: 'schema' } }, { id: 'late', type: 'after_last', match: { kind: 'commit' }, then: look }, { id: 'none', type: 'never', match: { target: ['t', 'u'] } }]), ['drop', 'late', 'none']);
  assert.throws(() => checkOperations([], [{ type: 'x' }]));
  database.close();
});

// 成果物 ---------------------------------------------------------------
test('8種類の成果物を、作りかけで保存し、直して提出し、版を戻せる', () => {
  const task = load('tasks', 'DBE-04');
  const bench = createWorkbench(engine, { work: { setup: task.starter.setup.join('\n') } });
  bench.execute(submissions['DBE-04'].right[0]);
  const filled = {
    sql_file: { name: 'dbe04.sql', text: submissions['DBE-04'].right[0] }, table_definition: draftDefinition(bench.definitions()), er_diagram: draftEr(bench.diagram()), change_diff: { ...draftDiff(bench.compare()), reason: '同じ情報を1か所にまとめる' },
    test_result: { items: draftTests(briefOf(task).points).items.map(item => ({ ...item, expected: '一致', actual: '一致', passed: true })) },
    incident_report: Object.fromEntries(Object.entries(emptyArtifact('incident_report')).map(([name, value]) => [name, Array.isArray(value) ? ['x'] : 'x'])),
    procedure: { purpose: '移行', prepare: ['控えを取る'], steps: [{ text: '表を作る', sql: 'CREATE TABLE a (b INTEGER)', check: '表の一覧に出る' }], finish: '件数が同じ', stop: '件数が違う' },
    rollback: { trigger: '件数が違う', limit: '古い表を消すまで', steps: [{ text: '新しい表を消す', sql: null, check: '一覧から消える' }], verify: '元の件数' },
  };
  let state = createArtifacts('DBE-04', Object.keys(ARTIFACT_KINDS));
  const act = (action, code = 'OK') => { const before = JSON.stringify(state); const result = actArtifact(state, action); assert.equal(result.code, code, JSON.stringify([action.kind, result.problems])); if (code !== 'OK') assert.equal(JSON.stringify(result.state), before); ({ state } = result); assert.deepEqual(readArtifacts(JSON.stringify(state)), state); return result; };
  for (const kind of Object.keys(ARTIFACT_KINDS)) {
    act({ type: 'submit', kind }, 'EMPTY');
    act({ type: 'save', kind, content: emptyArtifact(kind) });
    assert.ok(act({ type: 'submit', kind }, 'INCOMPLETE').problems.every(item => item.where && item.hint), kind);
    act({ type: 'save', kind, content: { ...emptyArtifact(kind), extra: 1 } }, 'INVALID_CONTENT');
  }
  assert.ok(inspectArtifact('table_definition', filled.table_definition).length > 0, '意味の説明は、本人が書くまで足りない');
  for (const table of filled.table_definition.tables) { table.summary = '説明'; for (const column of table.columns) column.note = '説明'; }
  // 番号のない元の表は、主キーの組を持つので問題にならない。
  for (const [kind, content] of Object.entries(filled)) {
    act({ type: 'save', kind, content }); act({ type: 'save', kind, content }, 'NOT_CHANGED');
    act({ type: 'submit', kind }); act({ type: 'submit', kind }, 'ALREADY_SUBMITTED');
    act({ type: 'review', kind, verdict: kind === 'sql_file' ? 'changes_requested' : 'approved', comments: ['確認しました'] }); act({ type: 'review', kind, verdict: 'approved', comments: [] }, 'NOT_SUBMITTED');
  }
  assert.deepEqual(crossCheck(state), []);
  const status = kind => artifactsView(state).find(item => item.kind === kind).status;
  assert.deepEqual([status('sql_file'), status('procedure')], ['changes_requested', 'approved']);
  act({ type: 'revert', kind: 'sql_file', version: 1 });
  assert.equal(status('sql_file'), 'draft');
  act({ type: 'revert', kind: 'sql_file', version: 9 }, 'NOT_FOUND');
  act({ type: 'save', kind: 'er_diagram', content: { entities: ['orders'], relations: [] } });
  assert.ok(crossCheck(state).some(item => item.where === 'ER 図'));
  act({ type: 'save', kind: 'constructor', content: {} }, 'UNKNOWN_KIND');
  bench.close();
});

test('壊れた成果物は読まず、実行できない SQL と失敗した確認を見つける', () => {
  const { state } = actArtifact(createArtifacts('T', ['sql_file']), { type: 'save', kind: 'sql_file', content: { name: 'a.sql', text: 'SELECT 1' } });
  for (const change of [{ version: 2 }, { seq: -1 }, { items: {} }, { items: { other: state.items.sql_file } }, { items: { sql_file: { ...state.items.sql_file, submitted: 5 } } }, { extra: 1 }]) assert.equal(readArtifacts(JSON.stringify({ ...state, ...change })), null, JSON.stringify(change));
  assert.equal(readArtifacts('{'), null);
  assert.match(inspectArtifact('sql_file', { name: 'a.sql', text: "ATTACH 'x' AS y" })[0].hint, /ATTACH/);
  assert.equal(inspectArtifact('test_result', { items: [{ title: 't', kind: 'normal', expected: '1', actual: '2', passed: false }] }).length, 2);
});

// 継続業務 -------------------------------------------------------------
test('継続業務は7分野を巡り、同じシードなら同じ順で、どれも解ける', () => {
  const [a, b, other] = ['run-1', 'run-1', 'run-2'].map(seed => createContinuousWork({ engine, seed }));
  const jobs = Array.from({ length: 21 }, (_, i) => a.at(i));
  for (let i = 0; i < 21; i += 7) assert.equal(new Set(jobs.slice(i, i + 7).map(job => job.category)).size, 7);
  assert.ok(jobs.every((job, i) => i === 0 || job.category !== jobs[i - 1].category));
  assert.deepEqual(b.at(12), jobs[12], '途中の番号だけを作っても同じ');
  assert.notDeepEqual(Array.from({ length: 7 }, (_, i) => other.at(i).key), jobs.slice(0, 7).map(job => job.key));
  assert.ok(jobs.every(job => !('solution' in job) && job.task.status === 'proposal'));
  assert.equal(a.at(-1), null);
  const only = createContinuousWork({ engine, seed: 'x', categories: ['constraint'] });
  assert.deepEqual(new Set([0, 1, 2].map(i => only.at(i).key)), new Set(WORK_CATEGORIES.find(item => item.id === 'constraint').keys), '分野の中でも、全部を1度ずつ使う');
  for (const bad of [{ seed: '../x' }, { seed: 'a', categories: [] }, { seed: 'a', categories: ['none'] }]) assert.throws(() => createContinuousWork({ engine, ...bad }));
});

test('成り立たない業務は、渡す前に見つかる', () => {
  const job = createJob('X-DB-31', 1);
  assert.deepEqual(verifyJob(job, engine), { solvable: true, problems: [] });
  assert.equal(verifyJob({ ...job, solution: { ...job.solution, answer: 'SELECT 1' } }, engine).solvable, false);
  assert.equal(verifyJob({ ...job, cases: { ...job.cases, cases: job.cases.cases.map(item => ({ ...item, checks: [] })) } }, engine).problems.length > 0, true);
});

test('DBE の15業務と CT-06 も、共通の入口で、正解は合格し誤答は不合格になる', async () => {
  for (const [id, { right, wrong }] of Object.entries(submissions)) {
    for (const submission of right) assert.equal((await evaluate(id, submission)).passed, true, id);
    for (const [submission] of wrong) {
      const report = await evaluate(id, submission);
      assert.ok(!report.passed && report.diagnosis.categories.length > 0, `${id} ${JSON.stringify(submission).slice(0, 100)}`);
    }
  }
});

test('DBE の仕様書が求める成果物は、どれも保存の状態を作れる', () => {
  for (const id of [...Object.keys(submissions).filter(name => name.startsWith('DBE')), 'DBE-08']) {
    const kinds = briefOf(load('tasks', id)).deliverables.map(item => item.kind);
    const state = createArtifacts(id, kinds);
    assert.deepEqual(readArtifacts(JSON.stringify(state)), state);
    assert.ok(artifactsView(state).every(item => item.status === 'empty'), id);
  }
});
