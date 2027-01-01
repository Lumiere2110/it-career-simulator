import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { available, createGame, dispatch, restore, serialize } from '../src/core/game.mjs';
import { evaluateWorkspace } from '../src/programmer/evaluate.mjs';

const pack = JSON.parse(await readFile(new URL('../fixtures/foundation-pack.json', import.meta.url), 'utf8'));
const valid = {
  'TR-DEMO': { kind: 'orientation', confirm: true },
  'PG-02': { kind: 'fee', ratePercent: 10, rounding: 'floor' },
  'PG-04': { kind: 'search', match: 'contains', emptyQuery: 'bad_request' },
  'PG-06': { kind: 'parameterized_lookup', statement: 'findUserByName', bind: 'input.name' },
};

function play(mode = 'player') {
  let state = createGame({ mode, pack });
  return {
    get state() { return state; },
    act(type, parameters = {}, expected = 'OK') {
      const result = dispatch(state, { type, expectedRevision: state.revision, ...parameters }, pack);
      assert.equal(result.code, expected);
      state = result.state;
    },
    complete(taskId) {
      this.act('start', { taskId });
      this.act('edit', { taskId, text: JSON.stringify(valid[taskId]) });
      this.act('submit', { taskId });
      this.act('review', { taskId });
      assert.equal(state.attempts[taskId].status, 'approved');
    },
    toWork(role) {
      this.act('advance');
      this.act('advance', {}, 'PHASE_LOCKED');
      this.complete('TR-DEMO');
      this.act('advance');
      this.act('advance', {}, 'PHASE_LOCKED');
      this.act('selectRole', { role });
      this.act('advance');
      this.act('advance');
    },
  };
}

test('all three roles progress and programmer assignments unlock in order', () => {
  for (const { id } of pack.roles) {
    const run = play();
    run.toWork(id);
    assert.equal(run.state.phase, 'work');
    const search = pack.tasks.find(task => task.id === 'PG-04');
    assert.equal(available(run.state, search, pack), false);
    if (id === 'programmer') {
      for (const taskId of ['PG-02', 'PG-04', 'PG-06']) run.complete(taskId);
      assert.equal(run.state.artifacts.length, 4);
    }
  }
});

test('technical prerequisite bypass leaves assessment and review in place', () => {
  const run = play('technical');
  run.toWork('programmer');
  const taskId = 'PG-06';
  run.act('start', { taskId });
  run.act('submit', { taskId });
  run.act('review', { taskId });
  assert.equal(run.state.attempts[taskId].status, 'revision');
  run.act('edit', { taskId, text: JSON.stringify(valid[taskId]) });
  run.act('submit', { taskId });
  run.act('review', { taskId });
  assert.equal(run.state.attempts[taskId].status, 'approved');
  assert.equal(run.state.attempts[taskId].submissions, 2);
  assert.notEqual(run.state.artifacts.at(-1).data, run.state.artifacts.at(-2).data);
});

test('workspace reset, snapshots, pause, revision conflict and save round trip', () => {
  const run = play();
  const taskId = 'TR-DEMO';
  run.act('advance');
  run.act('start', { taskId });
  run.act('edit', { taskId, text: 'draft' });
  run.act('snapshot', { taskId });
  run.act('reset', { taskId });
  assert.notEqual(run.state.attempts[taskId].workspace, 'draft');
  run.act('restoreSnapshot', { taskId, index: 0 });
  run.act('pause', { taskId });
  assert.deepEqual(restore(serialize(run.state), pack), run.state);
  assert.throws(() => restore('{"schemaVersion":2}', pack), /UNSUPPORTED_SAVE_VERSION/);
  run.act('resume', { taskId, expectedRevision: 0 }, 'REVISION_CONFLICT');
  run.act('resume', { taskId });
  assert.equal(run.state.attempts[taskId].workspace, 'draft');
});

test('only declarative solutions run and private input is not returned by evaluator', () => {
  for (const task of pack.tasks) {
    const cases = pack.cases[task.id];
    const report = evaluateWorkspace(task, JSON.stringify(valid[task.id]), cases);
    assert.equal(report.passed, true);
    assert.equal(report.cases.length, cases.filter(item => item.public).length);
    assert.equal(evaluateWorkspace(task, 'throw new Error()', cases).code, 'INVALID_JSON');
  }
});

test('PJ-01 receives other-role mock deliverables and retains their origin on restore', () => {
  for (const { id: role } of pack.roles) {
    const run = play();
    run.toWork(role);
    for (const item of pack.projects[0].deliverables) {
      const args = { projectId: 'PJ-01', deliverableId: item.id };
      if (item.role === role) {
        run.act('requestNpcArtifact', args, 'NPC_ARTIFACT_UNAVAILABLE');
      } else {
        run.act('requestNpcArtifact', args);
        run.act('requestNpcArtifact', args, 'ARTIFACT_ALREADY_AVAILABLE');
        assert.equal(run.state.artifacts.at(-1).producer, 'npc:' + item.role);
      }
    }
    assert.deepEqual(restore(serialize(run.state), pack), run.state);
  }
});

test('an update whose result cannot be saved is rejected atomically', () => {
  const run = play();
  run.act('advance');
  const taskId = 'TR-DEMO';
  run.act('start', { taskId });
  const boundary = structuredClone(run.state);
  boundary.artifacts = [{ data: 'x'.repeat(4 * 1024 * 1024 - serialize(boundary).length - 210) }];
  const result = dispatch(boundary, {
    type: 'edit', taskId, expectedRevision: boundary.revision, text: 'x'.repeat(512),
  }, pack);
  assert.equal(result.code, 'SAVE_LIMIT');
  assert.equal(result.state, boundary);
  assert.doesNotThrow(() => serialize(boundary));
  assert.throws(() => restore('{', pack), /INVALID_SAVE/);
});
