import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRuntime } from '../../src/virtual/runtime.mjs';
import { completeLine, createHistory } from '../../src/virtual/completion.mjs';
import { linux } from '../../src/virtual/os/kernel.mjs';

const files = { '/home/mio/docs/report.txt': 'a', '/home/mio/docs/readme.txt': 'b', '/home/mio/my file.txt': 'c', '/home/mio/.profile': '', '/srv/secret/key.txt': 'k', '/home/mio/日本.txt': '' };
const plain = { id: 'p', version: 1, cwd: '/home/mio', files, tasks: {} };
const system = { users: [{ name: 'mio', uid: 1000, groups: [] }] };
const view = (scenario = { ...plain, system }, setup = []) => { const runtime = createRuntime({ scenarios: [scenario], system: linux }); const { data: { sessionId } } = runtime.createSession(scenario.id, 1); setup.forEach((line, n) => runtime.execute(sessionId, n, line)); return runtime.inspect(sessionId).data; };
const done = (line, at = view()) => completeLine(line, at);

test('補完: コマンド、ファイル、フォルダー', () => {
  assert.equal(done('mkd').line, 'mkdir ');
  assert.equal(done('cat do').line, 'cat docs/');
  assert.equal(done('cat docs/r').line, 'cat docs/re');
  assert.deepEqual(done('cat docs/re').candidates.map(item => item.text), ['docs/readme.txt', 'docs/report.txt']);
  assert.equal(done('cat docs/rep').line, 'cat docs/report.txt ');
  assert.equal(done('cat ~/do').line, 'cat ~/docs/');
  assert.equal(done('cat /home/mio/日').line, 'cat /home/mio/日本.txt ');
  assert.equal(done('ls | gre').line, 'ls | grep ');
  assert.equal(done('sudo mkd').line, 'sudo mkdir ');
  assert.equal(done('cat nothing').line, 'cat nothing');
});
test('補完: 空白と引用符、隠しファイル、cd はフォルダーだけ、行の途中', () => {
  assert.equal(done('cat my').line, 'cat my\\ file.txt ');
  assert.equal(done('cat "my').line, 'cat "my file.txt" ');
  assert.ok(!done('cat ').candidates.some(item => item.text === '.profile'));
  assert.equal(done('cat .p').line, 'cat .profile ');
  assert.deepEqual(done('cd ').candidates.map(item => item.text), ['docs/']);
  const middle = completeLine('cat do | wc', view(), 6);
  assert.deepEqual([middle.line, middle.cursor], ['cat docs/ | wc', 9]);
  assert.equal(done('echo a > docs/rep').line, 'echo a > docs/report.txt ');
});
test('補完: 読めないフォルダーの中は見せない', () => {
  assert.deepEqual(done('cat /srv/secret/', view({ ...plain, system, modes: { '/srv/secret': '700' }, owners: { '/srv/secret': 'root:root' } })).candidates, []);
});
test('補完: Git のコマンドと枝', () => {
  const git = { root: '/home/mio', commits: [{ key: 'a', message: 'a', files: { '/home/mio/f': '1' } }], branches: { main: 'a', 'feature/login': 'a' } };
  for (const extra of [{}, { system }]) {
    const at = view({ id: 'g', version: 1, cwd: '/home/mio', git, tasks: {}, ...extra });
    assert.equal(done('git swi', at).line, 'git switch ');
    assert.equal(done('git switch fea', at).line, 'git switch feature/login ');
  }
});
test('補完した行は、そのまま実行できる', () => {
  const runtime = createRuntime({ scenarios: [{ ...plain, system }], system: linux });
  const { data: { sessionId } } = runtime.createSession('p', 1);
  assert.equal(runtime.execute(sessionId, 0, done('cat my').line).data.stdout, 'c');
});
test('履歴: 上下で移動し、書きかけの行へ戻る', () => {
  const history = createHistory(['ls']);
  history.add('pwd'); history.add('pwd'); history.add('  ');
  assert.deepEqual(history.lines(), ['ls', 'pwd']);
  assert.equal(history.previous('ca'), 'pwd');
  assert.equal(history.previous('pwd'), 'ls');
  assert.equal(history.previous('ls'), 'ls');
  assert.equal(history.next('ls'), 'pwd');
  assert.equal(history.next('pwd'), 'ca');
  assert.deepEqual(history.search('l'), ['ls']);
});
