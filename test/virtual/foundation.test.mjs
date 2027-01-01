import assert from 'node:assert/strict';
import { test } from 'node:test';
import { command as oldCommand, evaluateTerminal, newTerminal, validTerminal as oldValid } from '../../src/core/terminal.mjs';
import { command, validTerminal } from '../../src/virtual/foundation.mjs';

test('今の端末が受け付ける操作は、置き換えても同じ結果になる', () => {
  const lines = ['pwd', 'cd /', 'cd /lab', 'cd ..', 'cat workspace.json', 'cat /lab/workspace.json', 'cat ./lab/workspace.json', 'cat /lab', 'cat missing',
    'git status', 'git add workspace.json', 'git add ./workspace.json', 'git add /', 'git add missing', 'git commit -m save', 'git commit -m', 'git status x',
    'cat //lab/workspace.json', 'cat workspace.json/', 'cat C:/x', 'pwd x', '', 'echo $x', 'curl x', 'git push'];
  let seed = 5;
  const pick = list => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return list[(seed >>> 8) % list.length]; };
  let [a, b, workspace] = [newTerminal(), newTerminal(), 'draft'];
  const v1 = ({ cwd, index, head, commitNumber, observations }) => ({ cwd, index, head, commitNumber, observations });
  for (let i = 0; i < 1500; i += 1) {
    if (i % 50 === 0) [a, b, workspace] = [newTerminal(), newTerminal(), 'draft'];
    if (pick([0, 1, 2, 3]) === 0) workspace = pick(['draft', 'two', 'three\n', '']);
    const line = pick(lines);
    const [old, now] = [oldCommand(a, workspace, line), command(b, workspace, line)];
    assert.equal(now.code, old.code, line);
    for (const [key, value] of Object.entries(old.data ?? {})) assert.deepEqual(now.data[key], value, line);
    [a, b] = [old.state, now.state];
    assert.deepEqual(v1(b), a, line);
    assert.equal(now.workspace, undefined);
    assert.equal(validTerminal(b), true);
    for (const conditions of [{ cwd: '/lab', clean: true }, { staged: true }, { head: 'draft' }]) {
      assert.deepEqual(evaluateTerminal(conditions, b, workspace), evaluateTerminal(conditions, a, workspace));
    }
  }
});

test('以前の端末の状態から続けられ、エディターと端末は同じファイルを見る', () => {
  const old = oldCommand(oldCommand(newTerminal(), 'one\n', 'git add workspace.json').state, 'one\n', 'git commit -m a').state;
  assert.ok(oldValid(old) && validTerminal(old));
  const edited = command(old, 'two\n', 'cat workspace.json | wc -l');
  assert.equal(edited.data.stdout, '1\n');
  const restored = command(edited.state, 'two\n', 'git restore workspace.json');
  assert.equal(restored.workspace, 'one\n');
  const appended = command(restored.state, 'one\n', 'echo more >> workspace.json');
  assert.equal(appended.workspace, 'one\nmore\n');
  const copy = JSON.parse(JSON.stringify(appended.state));
  assert.equal(validTerminal(copy), true);
  const removed = command(copy, 'one\nmore\n', 'rm workspace.json');
  assert.equal(removed.workspace, '');
});

test('写しと保存データが食い違う状態は拒否する', () => {
  const { state } = command(newTerminal(), 'x', 'git add .');
  for (const change of [{ cwd: '/' }, { head: 'x' }, { index: null }, { commitNumber: 1 }, { observations: ['rm'] }, { save: '{}' }, { extra: 1 }]) {
    assert.equal(validTerminal({ ...state, ...change }), false, JSON.stringify(change));
  }
  for (const bad of [null, [], {}, { ...newTerminal(), cwd: '/host' }, { ...newTerminal(), head: 'x' }, { ...newTerminal(), index: 5 }]) assert.equal(validTerminal(bad), false);
});
