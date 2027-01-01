import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { addAdvancedDbe, advancedDbeIds } from '../src/core/advanced-dbe.mjs';
import { createGame, dispatch, restore, serialize } from '../src/core/game.mjs';
import { wasmEngine } from './virtual/support/wasm-engine.mjs';

const read = async path => JSON.parse(await readFile(new URL('../' + path, import.meta.url), 'utf8'));
const records = new Map(await Promise.all(advancedDbeIds.map(async id => [id, {
  task: await read('src/virtual/training/tasks/' + id + '.json'),
  cases: await read('src/virtual/training/cases/' + id + '.json'),
}])));
const oldPack = { id: 'foundation', version: 8, roles: [{ id: 'database-engineer' }], tasks: [],
  sql: new Map(), databasePreview: new Map(), variants: {}, projects: [] };
const pack = addAdvancedDbe(oldPack, records, wasmEngine);
const selection = variant => JSON.stringify({ variant: String(variant) });

test('DBE-11 displays the mutual wait and accepts both consistent single-row lock orders', () => {
  const preview = pack.databasePreview.get('DBE-11');
  const grade = pack.sql.get('DBE-11');
  const conflict = preview(selection(0));
  assert.equal(conflict.code, 'SIMULATED_DEADLOCK');
  const waits = conflict.results[0].rows.filter(row => row[1] === 'wait');
  assert.deepEqual(waits.map(([who, , , holder]) => [who, holder]), [['a', 'b'], ['b', 'a']]);
  assert.equal(grade(selection(0), false).passed, false);
  for (const variant of [1, 2]) {
    assert.equal(preview(selection(variant)).code, 'OK');
    assert.equal(grade(selection(variant), false).passed, true);
  }
});

test('DBE-13 restores the pre-deletion cut, uses seq for ties, and previews a fresh copy', () => {
  const preview = pack.databasePreview.get('DBE-13');
  const grade = pack.sql.get('DBE-13');
  assert.equal(grade(selection(0), false).passed, false);
  const before = preview('{}').schema;
  for (const variant of [1, 2]) {
    const result = preview(selection(variant));
    assert.equal(result.code, 'OK');
    assert.deepEqual(result.results.at(-1).rows, [[1, 1000, 'paid'], [4, 4500, 'paid']]);
    assert.equal(grade(selection(variant), false).passed, true);
    assert.deepEqual(preview('{}').schema, before);
  }
});

test('only registered plans run, DBE-08 is excluded, and a v8 save can reopen either assignment', () => {
  assert.equal(pack.tasks.some(task => task.id === 'DBE-08'), false);
  for (const taskId of advancedDbeIds) {
    assert.equal(pack.sql.get(taskId)('{"variant":"SELECT 1"}', false).code, 'CHOOSE_PLAN_OPTIONS');
    assert.equal(pack.databasePreview.get(taskId)('{"variant":"SELECT 1"}').code, 'CHOOSE_PLAN_OPTIONS');
    const existing = createGame({ mode: 'technical', pack: oldPack });
    existing.phase = 'work';
    existing.role = 'database-engineer';
    let state = restore(serialize(existing), pack);
    assert.equal(state.trainingTrack, 'career');
    for (const step of ['start', 'edit', 'pause', 'resume', 'submit', 'review']) {
      const result = dispatch(state, { type: step, taskId, text: selection(1), expectedRevision: state.revision }, pack);
      assert.equal(result.code, 'OK');
      state = restore(serialize(result.state), pack);
    }
    assert.equal(state.attempts[taskId].status, 'approved');
  }
});
