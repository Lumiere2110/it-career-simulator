import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addNetworkCareer } from '../src/core/network-career.mjs';
import { createGame, dispatch, restore, serialize } from '../src/core/game.mjs';
import { solutions } from './support/network-answers.mjs';

const base = { id: 'foundation', version: 6, roles: [{ id: 'programmer', name: 'PG' }], projects: [], tasks: [] };
const pack = addNetworkCareer(base);

test('all network assignments start, reject the initial configuration, and approve an edited configuration', () => {
  for (const [taskId, text] of Object.entries(solutions)) {
    const task = pack.tasks.find(item => item.id === taskId);
    let state = createGame({ mode: 'technical', pack });
    state.phase = task.phase;
    state.role = task.role;
    const act = (type, extra = {}, code = 'OK') => {
      const result = dispatch(state, { type, taskId, ...extra, expectedRevision: state.revision }, pack);
      assert.equal(result.code, code, taskId + ' ' + type);
      state = restore(serialize(result.state), pack);
      return result;
    };
    act('start');
    act('command', { line: 'help' });
    act('command', { line: 'curl example.test' }, 'UNSUPPORTED_COMMAND');
    act('edit', { text: '{"__proto__":{}}' }, 'INVALID_TOPOLOGY');
    act('submit');
    act('review');
    assert.equal(state.attempts[taskId].status, 'revision', taskId);
    act('edit', { text });
    act('snapshot');
    act('reset');
    act('restoreSnapshot', { index: 0 });
    act('submit');
    act('review');
    assert.equal(state.attempts[taskId].status, 'approved', taskId);
    if (task.projectId) {
      const artifact = state.artifacts.find(item => item.projectId === task.projectId);
      assert.equal(artifact.producer, 'network-engineer');
      assert.equal(artifact.taskId, taskId);
    }
  }
});

test('projects request other-role NPC artifacts and v6 saves preserve the previous role', () => {
  let state = createGame({ mode: 'player', pack });
  state.phase = 'work';
  state.role = 'network-engineer';
  state.attempts['NE-15'] = { status: 'approved', workspace: solutions['NE-15'], snapshots: [],
    guidance: 0, dialogue: [], submissions: 1, report: { passed: true } };
  const act = (type, extra = {}, code = 'OK') => {
    const result = dispatch(state, { type, expectedRevision: state.revision, ...extra }, pack);
    assert.equal(result.code, code);
    state = restore(serialize(result.state), pack);
  };
  for (const project of pack.projects) {
    const taskId = project.id + '-NET';
    act('start', { taskId }, 'PROJECT_INPUT_REQUIRED');
    for (const item of project.deliverables.filter(item => item.role !== state.role)) {
      act('requestNpcArtifact', { projectId: project.id, deliverableId: item.id });
    }
    act('start', { taskId });
    act('edit', { taskId, text: solutions[taskId] });
    act('submit', { taskId });
    act('review', { taskId });
    assert.equal(state.attempts[taskId].status, 'approved');
    assert.equal(state.artifacts.at(-1).producer, state.role);
  }
  const older = createGame({ mode: 'player', pack: base });
  older.phase = 'work';
  older.role = 'programmer';
  const migrated = restore(serialize(older), pack);
  assert.equal(migrated.packVersion, 7);
  assert.equal(migrated.role, 'programmer');
  assert.equal(migrated.phase, 'work');
});
