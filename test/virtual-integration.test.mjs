import { wasmEngine } from './virtual/support/wasm-engine.mjs';
import { dbeIds } from '../src/core/dbe-plans.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import initSqlJs from 'sql.js';
import { createGame, dispatch, restore, scopedTasks, serialize } from '../src/core/game.mjs';
import { createIntegratedPack, integratedIds } from '../src/core/virtual-pack.mjs';
import { createSqlJsEngine } from '../src/virtual/db/engine-sqljs.mjs';

const load = async file => JSON.parse(await readFile(new URL('../' + file, import.meta.url), 'utf8'));
const base = await load('fixtures/foundation-pack.json');
const records = new Map(await Promise.all([...integratedIds, ...dbeIds].map(async id => [id, {
  task: await load('src/virtual/training/tasks/' + id + '.json'),
  cases: await load('src/virtual/training/cases/' + id + '.json'),
}])));
const variants = await load('fixtures/dbe-variants.json');
const pack = createIntegratedPack(base, await load('fixtures/terminal-lessons.json'),
  await load('fixtures/network-lessons.json'), records, createSqlJsEngine(await initSqlJs()), { dbeEngine: wasmEngine, variants });

test('new and migrated games use distinct tracks without assigning duplicate lessons', () => {
  const fresh = createGame({ mode: 'player', pack });
  fresh.phase = 'common';
  assert.deepEqual(scopedTasks(fresh, pack).map(task => task.id), [
    'TR-DEMO', 'CT-01', 'CT-02', 'CT-06', 'CT-08', 'TR-NET-01', 'TR-NET-02', 'TR-NET-03',
  ]);
  const old = createGame({ mode: 'player', pack: { ...base, version: 3 } });
  old.phase = 'common';
  const migrated = restore(serialize(old), pack);
  assert.equal(migrated.trainingTrack, 'legacy');
  assert.equal(scopedTasks(migrated, pack).filter(task => task.id.startsWith('TR-LAB-')).length, 9);
  assert.equal(scopedTasks(migrated, pack).some(task => task.id.startsWith('CT-')), false);
});

test('CT-08 saves between every operation and completes a reviewed virtual pull request', () => {
  let state = createGame({ mode: 'technical', pack });
  state.phase = 'common';
  const taskId = 'CT-08';
  function act(type, args = {}) {
    const result = dispatch(state, { type, taskId, ...args, expectedRevision: state.revision }, pack);
    assert.equal(result.code, 'OK', type + ' ' + JSON.stringify(args));
    state = restore(serialize(result.state), pack);
    return result.data;
  }
  const command = line => act('command', { line });
  act('start');
  command('git switch -c feature/color');
  command('git pull origin main');
  act('writeVirtualFile', { path: 'config.txt', text: 'title=社内研修サイト\ncolor=green\nlang=ja\n' });
  command('echo "- green" >> CHANGELOG.md');
  command('git add -A');
  command('git commit -m "change color"');
  command('git push');
  act('openVirtualPull', { pull: { source: 'feature/color', target: 'main', title: 'Color' } });
  assert.equal(act('requestVirtualReview', { number: 1 }).review.verdict, 'approved');
  act('mergeVirtualPull', { number: 1 });
  act('submit');
  act('review');
  assert.equal(state.attempts[taskId].status, 'approved');
});

test('CT-06 executes only mapped queries and supports alternate forms in real SQLite WASM', () => {
  const evaluate = pack.sql.get('CT-06');
  const input = {
    filter: "SELECT name, hired_on FROM employees WHERE hired_on >= '2026-01-01' ORDER BY hired_on ASC;",
    join: 'SELECT e.name, d.name AS department FROM employees AS e INNER JOIN departments AS d ON e.department_id = d.department_id',
    aggregate: 'SELECT name department, (SELECT count(*) FROM employees e WHERE e.department_id = d.department_id) member_count FROM departments d',
  };
  const assessment = evaluate(JSON.stringify(input), false);
  assert.equal(assessment.passed, true);
  assert.equal(assessment.cases.length, 3);
  const wrong = { ...input, filter: input.filter.replace('>=', '>') };
  assert.equal(evaluate(JSON.stringify(wrong), false).code, 'UNSUPPORTED_QUERY_FORM');
  assert.equal(evaluate(JSON.stringify({ ...input, filter: 'SELECT * FROM employees' }), false).passed, false);
});

const validPlans = {
  'DBE-01': { scope: 'active', details: 'include', count: 'orders' },
  'DBE-05': { email: 'unique', stock: 'nonnegative', references: 'restrict', date: 'ordered' },
  'DBE-07': { scope: 'open', formula: 'subtotal', procedure: 'verify' },
};

test('DBE plans accept each complete selection and exercise the existing SQLite cases', () => {
  const incorrect = {
    'DBE-01': { scope: 'all', details: 'exclude', count: 'rows' },
    'DBE-05': { email: 'required', stock: 'positive', references: 'cascade', date: 'unchecked' },
    'DBE-07': { scope: 'all-status', formula: 'halve', procedure: 'no-check' },
  };
  for (const [id, plan] of Object.entries(validPlans)) {
    assert.equal(pack.sql.get(id)(JSON.stringify(plan), false).passed, true, id);
    for (const [key, value] of Object.entries(incorrect[id])) {
      assert.equal(pack.sql.get(id)(JSON.stringify({ ...plan, [key]: value }), false).passed, false, id + '/' + key);
    }
    for (const text of ['SELECT 1', '{}', JSON.stringify({ ...plan, extra: 'SELECT 1' })]) {
      assert.equal(pack.sql.get(id)(text, false).code, 'CHOOSE_PLAN_OPTIONS');
    }
  }
});

test('DB engineer reaches all twelve work assignments, saves and resubmits an approved plan', () => {
  let state = createGame({ mode: 'player', pack });
  state.phase = 'placement';
  const act = (type, args = {}, code = 'OK') => {
    const result = dispatch(state, { type, ...args, expectedRevision: state.revision }, pack);
    assert.equal(result.code, code);
    state = restore(serialize(result.state), pack);
  };
  act('selectRole', { role: 'database-engineer' });
  act('advance');
  act('advance');
  assert.deepEqual(scopedTasks(state, pack).map(task => task.id), dbeIds);
  act('start', { taskId: 'DBE-01' }, 'TASK_LOCKED');
  state.attempts['CT-06'] = {
    status: 'approved', workspace: '', snapshots: [], dialogue: [], submissions: 1,
    guidance: 0, report: { passed: true },
  };
  for (const taskId of dbeIds) {
    const plan = validPlans[taskId] ?? { variant: '1' };
    act('start', { taskId });
    act('submit', { taskId });
    act('review', { taskId });
    assert.equal(state.attempts[taskId].status, 'revision');
    act('edit', { taskId, text: JSON.stringify(plan) });
    act('submit', { taskId });
    act('review', { taskId });
    assert.equal(state.attempts[taskId].status, 'approved');
  }
  const old = { ...state, packVersion: 5, role: 'programmer' };
  assert.equal(restore(serialize(old), pack).trainingTrack, 'integrated');
});

test('DBE plans render a schema and a bounded preview without persisting changes', () => {
  for (const id of dbeIds) {
    const preview = pack.databasePreview.get(id);
    const plan = JSON.stringify(validPlans[id] ?? { variant: '1' });
    const baseline = preview('{}');
    assert.equal(baseline.code, 'CHOOSE_PLAN_OPTIONS', id);
    const result = preview(plan);
    assert.equal(result.code, 'OK', id);
    assert.ok(result.results.every(item => item.rows.length <= 25), id);
    assert.deepEqual(preview('{}').schema, baseline.schema, id);
    if (variants[id]) {
      assert.equal(pack.sql.get(id)('{"variant":"0"}', false).passed, false, id);
      assert.equal(pack.sql.get(id)('{"variant":"SELECT 1"}', false).code, 'CHOOSE_PLAN_OPTIONS', id);
    }
  }
});

test('common training practice uses the existing lesson stages and survives game saves', async () => {
  const taskId = 'CT-06';
  const lesson = pack.practice.get(taskId);
  let state = createGame({ mode: 'technical', pack });
  state.phase = 'common';
  const act = (type, extra = {}) => {
    const result = dispatch(state, { type, taskId, expectedRevision: state.revision, ...extra }, pack);
    assert.equal(result.code, 'OK');
    state = restore(serialize(result.state), pack);
  };
  act('start');
  const demo = await lesson.act(lesson.create(), { type: 'next' });
  assert.equal(demo.events.some(event => event.type === 'demo'), true);
  const guided = await lesson.act(demo.state, { type: 'skip' });
  act('updatePractice', { practice: guided.state });
  assert.equal(state.attempts[taskId].practice.stage, 'guided');
  const invalid = await lesson.act(guided.state, {
    type: 'operate', name: 'answer', args: [lesson.stepId(guided.state), 'SELECT 1'],
  });
  assert.equal(invalid.code, 'INVALID_INPUT');
  let practice = guided.state;
  for (let i = 0; i < 3; i++) {
    const result = await lesson.act(practice, {
      type: 'operate', name: 'answer', args: [lesson.stepId(practice), lesson.options(practice)[0]],
    });
    practice = result.state;
    assert.equal(result.code, 'OK');
    act('updatePractice', { practice });
  }
  assert.equal(state.attempts[taskId].practice.stage, 'solo');
});

test('an in-progress DBE assignment from v5 remains resumable after inserting new prerequisites', () => {
  const older = createGame({ mode: 'player', pack });
  older.packVersion = 5;
  older.phase = 'work';
  older.role = 'database-engineer';
  older.attempts['DBE-05'] = {
    status: 'paused', workspace: '{"email":"unique"}', guidance: 0, dialogue: [],
    snapshots: [], submissions: 0, report: null,
  };
  const migrated = restore(serialize(older), pack);
  const resumed = dispatch(migrated, { type: 'resume', taskId: 'DBE-05', expectedRevision: 0 }, pack);
  assert.equal(resumed.code, 'OK');
  assert.equal(resumed.state.attempts['DBE-05'].workspace, older.attempts['DBE-05'].workspace);
});
