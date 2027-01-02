import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { createGame, dispatch, restore, serialize } from '../../src/core/game.mjs';
import { createWorkspaceAdapter, evaluateSqlTask, toPackTask } from '../../src/virtual/adapter.mjs';
import { wasmEngine } from './support/wasm-engine.mjs';

const directory = new URL('../../src/virtual/training/', import.meta.url);
const load = (kind, id) => JSON.parse(readFileSync(new URL(`${kind}/${id}.json`, directory), 'utf8'));

test('端末の業務は、状態の JSON だけで続きから操作できる', () => {
  const adapter = createWorkspaceAdapter(load('tasks', 'CT-01'), load('cases', 'CT-01'));
  let state = adapter.create();
  assert.equal(adapter.evaluate(state).passed, false);
  for (const line of ['mkdir documents/2026', 'mv inbox/report.txt inbox/minutes.txt documents/2026', 'cp inbox/budget.csv backup', 'rm inbox/old.tmp']) {
    const result = adapter.command(state, line);
    assert.equal(result.code, 'OK');
    state = JSON.parse(JSON.stringify(result.state));
  }
  const report = adapter.evaluate(state);
  assert.deepEqual([report.passed, report.comments, report.cases.length], [true, [], 8]);
  const failed = adapter.command(state, 'cat nothing');
  assert.deepEqual([failed.code, failed.data, failed.state], ['NOT_FOUND', null, state]);
  assert.deepEqual([adapter.valid(state), adapter.valid('{}'), adapter.valid(null)], [true, false, false]);
  assert.equal(adapter.command('{}', 'pwd').code, 'INVALID_SAVE');
  assert.equal(adapter.readFile(state, 'backup/budget.csv').data.path, '/home/trainee/backup/budget.csv');
  assert.equal(adapter.inspect(state).cwd, '/home/trainee');
});

test('SQL の業務は、非公開ケースの失敗を件数だけで返す', () => {
  const cases = load('cases', 'DBE-01');
  const fixed = "SELECT '2026-10' AS month, 2 AS order_count, 6200 AS total_sales UNION ALL SELECT '2026-11', 1, 1500 UNION ALL SELECT '2026-12', 1, 4000 ORDER BY 1";
  const report = evaluateSqlTask(cases, fixed, wasmEngine);
  assert.deepEqual([report.passed, report.cases, report.hiddenFailures], [false, [{ id: 'sample', public: true, passed: true }], cases.cases.length - 1]);
  assert.equal(evaluateSqlTask(cases, fixed, wasmEngine, true).passed, true);
});

test('変換した教材を、ゲーム基盤の教材パックとして開始・編集・保存できる', () => {
  const tasks = readdirSync(new URL('tasks/', directory)).map(name => toPackTask(load('tasks', name.replace('.json', ''))));
  const pack = { schemaVersion: 1, id: 'virtual', version: 1, roles: [{ id: 'database-engineer', name: 'データベースエンジニア' }], tasks, projects: [], cases: {} };
  const ids = tasks.map(task => task.id);
  for (const task of tasks) {
    assert.ok(task.prerequisites.every(id => ids.includes(id)) && task.instructions && task.guidance.every(item => item.mode && item.text), task.id);
    const phase = { ...createGame({ mode: 'technical', pack }), phase: task.phase, role: task.role };
    const started = dispatch(phase, { type: 'start', taskId: task.id, expectedRevision: 0 }, pack);
    assert.equal(started.code, 'OK', task.id);
    const edited = dispatch(started.state, { type: 'edit', taskId: task.id, text: 'SELECT 1', expectedRevision: 1 }, pack);
    assert.deepEqual(restore(serialize(edited.state), pack), edited.state);
  }
});
