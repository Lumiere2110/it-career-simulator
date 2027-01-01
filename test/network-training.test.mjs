import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createGame, dispatch, restore, serialize } from '../src/core/game.mjs';
import { networkCommand, validNetworkObservations } from '../src/core/network-training.mjs';

const fixture = async file => JSON.parse(await readFile(new URL('../fixtures/' + file, import.meta.url), 'utf8'));
const base = await fixture('foundation-pack.json');
const terminal = await fixture('terminal-lessons.json');
const { network, tasks } = await fixture('network-lessons.json');
const pack = { ...base, version: 3, network, tasks: [...base.tasks, ...terminal, ...tasks] };

test('network labs assess observations, gate progression and preserve evidence across save and reset', () => {
  let state = createGame({ mode: 'player', pack });
  state.phase = 'common';
  // The previous ten lessons have their own full progression test.
  for (const task of pack.tasks.filter(item => item.phase === 'common' && !item.networkConditions)) {
    state.attempts[task.id] = {
      status: 'approved', workspace: task.starter, snapshots: [], dialogue: [], submissions: 1,
      guidance: 0, report: { passed: true },
    };
  }
  const act = (type, args = {}, code = 'OK') => {
    const result = dispatch(state, { type, expectedRevision: state.revision, ...args }, pack);
    assert.equal(result.code, code);
    state = result.state;
    return result.data;
  };
  act('advance', {}, 'PHASE_LOCKED');
  act('start', { taskId: tasks[1].id }, 'TASK_LOCKED');
  const scenarios = [
    ['resolve WEB.lab.test', 'resolve missing.lab.test'],
    ['tcp-check web.lab.test 80', 'tcp-check 192.0.2.10 81'],
    ['resolve offline.lab.test', 'tcp-check offline.lab.test 80', 'tcp-check missing.lab.test 80'],
  ];
  for (const [index, task] of tasks.entries()) {
    const args = { taskId: task.id };
    act('start', args);
    act('command', { ...args, line: scenarios[index][0] });
    act('reset', args);
    act('submit', args);
    act('review', args);
    assert.equal(state.attempts[task.id].status, 'revision');
    for (const line of scenarios[index]) act('command', { ...args, line });
    state = restore(serialize(state), pack);
    act('submit', args);
    act('review', args);
    assert.equal(state.attempts[task.id].status, 'approved');
  }
  act('advance');
  assert.equal(state.phase, 'placement');
});

test('fixture names and addresses canonicalize, with separate DNS and TCP failure modes', () => {
  const probe = (line, observed = []) => networkCommand(line, network, observed);
  const first = probe('tcp-check WEB.lab.test 80');
  assert.equal(first.data.outcome, 'open');
  assert.equal(probe('tcp-check 192.0.2.10 80', first.observations).observations, first.observations);
  assert.equal(probe('tcp-check web.lab.test 81').data.outcome, 'refused');
  assert.equal(probe('resolve offline.lab.test').data.outcome, 'resolved');
  assert.equal(probe('tcp-check offline.lab.test 80').data.outcome, 'unreachable');
  assert.equal(probe('tcp-check missing.lab.test 80').data.outcome, 'unknown_host');
  assert.equal(probe('resolve localhost').data.outcome, 'unknown_host');
  assert.equal(probe('tcp-check 127.0.0.1 80').data.outcome, 'unreachable');
  assert.equal(probe('resolve https://example.com').code, 'INVALID_INPUT');
  assert.equal(probe('tcp-check 192.0.2.10 65536').code, 'INVALID_ARGUMENT');
  assert.equal(probe('resolve web.lab.test\n').code, 'INVALID_INPUT');
  assert.equal(probe('curl example.com'), null);
  assert.equal(networkCommand('resolve web.lab.test', undefined, []).code, 'UNSUPPORTED_COMMAND');
});

test('network observations are checked against topology and bounded, and old saves migrate', () => {
  const good = networkCommand('tcp-check web.lab.test 80', network, []).observations;
  assert.equal(validNetworkObservations(good, network), true);
  assert.equal(validNetworkObservations([...good, ...good], network), false);
  assert.equal(validNetworkObservations([{ ...good[0], port: 81 }], network), false);
  const full = Array.from({ length: 128 }, (_, i) => ({
    kind: 'tcp-check', target: '192.0.2.10', port: 1000 + i, outcome: 'refused',
  }));
  assert.equal(networkCommand('resolve web.lab.test', network, full).code, 'LIMIT_EXCEEDED');
  for (const version of [1, 2]) {
    const oldState = createGame({ mode: 'player', pack: { ...base, version } });
    oldState.phase = 'work';
    oldState.role = 'programmer';
    const migrated = restore(serialize(oldState), pack);
    assert.equal(migrated.packVersion, 3);
    assert.equal(migrated.phase, 'work');
  }
});
