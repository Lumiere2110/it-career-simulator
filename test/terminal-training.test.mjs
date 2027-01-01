import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createGame, dispatch, restore, serialize } from '../src/core/game.mjs';
import { command, evaluateTerminal, newTerminal } from '../src/core/terminal.mjs';

const fixture = async file => JSON.parse(await readFile(new URL('../fixtures/' + file, import.meta.url), 'utf8'));
const base = await fixture('foundation-pack.json');
const lessons = await fixture('terminal-lessons.json');
const pack = { ...base, version: 2, tasks: [...base.tasks, ...lessons] };
const stage = 'git add /lab/workspace.json';
const commit = 'git commit -m save';
const steps = [
  ['pwd'], ['cd /'], ['cat ./workspace.json'], ['git status'], [stage], [stage, commit],
  [stage, { text: 'approved\n' }, commit], [{ text: 'approved\n' }, stage, commit],
  ['cd /', 'pwd', 'cat /lab/workspace.json', 'cd /lab', stage, commit],
];

test('the player completes ten training assignments through the real dispatch path', () => {
  let state = createGame({ mode: 'player', pack });
  const act = (type, args = {}, code = 'OK') => {
    const result = dispatch(state, { type, expectedRevision: state.revision, ...args }, pack);
    assert.equal(result.code, code);
    state = result.state;
  };
  act('advance');
  act('start', { taskId: lessons[0].id }, 'TASK_LOCKED');
  act('start', { taskId: 'TR-DEMO' });
  act('edit', { taskId: 'TR-DEMO', text: '{"kind":"orientation","confirm":true}' });
  act('submit', { taskId: 'TR-DEMO' });
  act('review', { taskId: 'TR-DEMO' });
  act('advance', {}, 'PHASE_LOCKED');
  for (const [i, lesson] of lessons.entries()) {
    const taskId = lesson.id;
    act('start', { taskId });
    for (const item of steps[i]) {
      if (typeof item === 'string') act('command', { taskId, line: item });
      else act('edit', { taskId, ...item });
    }
    state = restore(serialize(state), pack);
    act('submit', { taskId });
    act('review', { taskId });
    assert.equal(state.attempts[taskId].status, 'approved', taskId);
  }
  act('advance');
  assert.equal(state.phase, 'placement');
  assert.equal(Object.values(state.attempts).length, 10);
});

test('relative and absolute paths stage the same immutable content', () => {
  for (const argument of ['./workspace.json', '/lab/workspace.json']) {
    const staged = command(newTerminal(), 'draft', 'git add ' + argument).state;
    const saved = command(staged, 'changed later', commit).state;
    assert.equal(saved.head, 'draft');
    assert.equal(command(saved, 'changed later', commit).code, 'NOTHING_STAGED');
    assert.deepEqual(command(saved, 'changed later', 'git status').data.entries, [
      { path: '/lab/workspace.json', indexChange: 'none', workTreeChange: 'modified' },
    ]);
  }
});

test('unsupported input produces no partial virtual changes', () => {
  const state = newTerminal();
  for (const [line, code] of [
    ['pwd\n', 'INVALID_INPUT'], ['git push', 'UNSUPPORTED_COMMAND'], ['curl example.com', 'UNSUPPORTED_COMMAND'],
    ['cat //server/share', 'INVALID_ARGUMENT'], ['cat C:/Windows/win.ini', 'INVALID_INPUT'],
    ['cat /etc/passwd', 'NOT_FOUND'], ['cat missing/../workspace.json', 'NOT_FOUND'],
    ['cat workspace.json/../workspace.json', 'NOT_DIRECTORY'], ['cat workspace.json/', 'NOT_DIRECTORY'],
  ]) {
    const result = command(state, 'draft', line);
    assert.equal(result.code, code, line);
    assert.equal(result.state, state);
  }
});

test('v1 saves migrate and invalid terminal state is rejected', () => {
  const oldSave = createGame({ mode: 'technical', pack: base });
  const state = restore(serialize(oldSave), pack);
  assert.equal(state.packVersion, 2);
  const advance = dispatch(state, { type: 'advance', expectedRevision: 0 }, pack).state;
  const taskId = lessons[0].id;
  const active = dispatch(advance, { type: 'start', taskId, expectedRevision: 1 }, pack).state;
  active.attempts[taskId].terminal = { ...newTerminal(), cwd: '/host' };
  assert.throws(() => restore(serialize(active), pack), /INVALID_SAVE/);
});

test('the capstone requires reading the file as well as visiting the root', () => {
  let state = newTerminal();
  const workspace = 'draft\n';
  for (const line of ['cd /', 'pwd', 'cd /lab', stage, commit]) {
    state = command(state, workspace, line).state;
  }
  const conditions = lessons.at(-1).terminalConditions;
  assert.equal(evaluateTerminal(conditions, state, workspace).passed, false);
  state = command(state, workspace, 'cat workspace.json').state;
  assert.equal(evaluateTerminal(conditions, state, workspace).passed, true);
});