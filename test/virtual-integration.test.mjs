import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import initSqlJs from 'sql.js';
import { createGame, dispatch, restore, scopedTasks, serialize } from '../src/core/game.mjs';
import { createIntegratedPack, integratedIds } from '../src/core/virtual-pack.mjs';
import { createSqlJsEngine } from '../src/virtual/db/engine-sqljs.mjs';

const load = async file => JSON.parse(await readFile(new URL('../' + file, import.meta.url), 'utf8'));
const base = await load('fixtures/foundation-pack.json');
const records = new Map(await Promise.all(integratedIds.map(async id => [id, {
  task: await load('src/virtual/training/tasks/' + id + '.json'),
  cases: await load('src/virtual/training/cases/' + id + '.json'),
}])));
const pack = createIntegratedPack(base, await load('fixtures/terminal-lessons.json'),
  await load('fixtures/network-lessons.json'), records, createSqlJsEngine(await initSqlJs()));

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
