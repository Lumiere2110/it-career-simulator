// 競合の種類、改名、上流との差、行ごとの変更者。期待値は本物の Git 2.55 の出力。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linux } from '../../src/virtual/os/kernel.mjs';
import { createRuntime } from '../../src/virtual/runtime.mjs';

const commit = (key, files, parents = [], author = 'mio') => ({ key, author, message: key, files, parents });
const text = '1\n2\n3\n4\n5\n6\n';
const first = { f: text, gone: 'g\n', lost: 'l\n' };
const git = {
  root: '/w', commits: [commit('first', first), commit('ours', { f: text.replace('3', 'ours'), gone: 'ours\n', both: 'a\n' }, ['first']), commit('theirs', { f: text.replace('3', 'theirs'), lost: 'theirs\n', both: 'b\n' }, ['first'], 'ren'), commit('ahead', { ...first, n: 'n\n' }, ['first'], 'ren')],
  branches: { main: 'ours', topic: 'theirs', base: 'first' }, remote: { main: 'ahead' }, tracking: { main: 'first' },
};
const runtime = createRuntime({ scenarios: [{ id: 's', version: 1, cwd: '/w', git, system: { users: [{ name: 'mio', uid: 1000, groups: [] }], owners: { '/w': 'mio:mio' } }, tasks: {} }], system: linux });
const run = (...lines) => { const { data: { sessionId } } = runtime.createSession('s', 1); let last; lines.forEach((line, n) => { last = runtime.execute(sessionId, n, line); }); const saved = runtime.snapshot(sessionId).data; const back = runtime.restore(saved); assert.equal(runtime.snapshot(back.data.sessionId).data, saved); runtime.closeSession(back.data.sessionId); runtime.closeSession(sessionId); return last.data.stdout; };

test('status -s は、競合の種類を分けて示す', () => {
  assert.equal(run('git merge topic', 'git status -s'), 'AA both\nUU f\nUD gone\nDU lost\n');
  assert.match(run('git merge topic'), /CONFLICT \(add\/add\): Merge conflict in both\nCONFLICT \(content\): Merge conflict in f\nCONFLICT \(modify\/delete\)/);
});
test('競合した片側を選べる。add するまで、競合は残る', () => {
  assert.match(run('git merge topic', 'git checkout --theirs f', 'cat f'), /theirs/);
  assert.match(run('git merge topic', 'git checkout --ours f', 'git status -s'), /^UU f$/m);
  assert.match(run('git merge topic', 'git checkout --theirs gone; echo "exit=$?"'), /exit=1(28)?/);
});
test('改名、管理外のフォルダー、消し忘れた競合の印', () => {
  assert.equal(run('git mv f g', 'mkdir -p new/in', 'echo a > new/in/x', 'echo b > new/y', 'git status -s'), 'R  f -> g\n?? new/\n');
  assert.equal(run('mkdir -p new/in', 'echo a > new/in/x', 'git status -s -uall'), '?? new/in/x\n');
  assert.equal(run('git mv f g', 'git diff --staged --name-status'), 'R100\tf\tg\n');
  assert.match(run('git merge topic', 'git diff --check'), /f:3: leftover conflict marker/);
});
test('上流との差と、直前の枝', () => {
  assert.equal(run('git fetch', 'git status -sb').split('\n')[0], '## main...origin/main [ahead 1, behind 1]');
  assert.match(run('git fetch', 'git branch -vv'), /^\* main  \w{7} \[origin\/main: ahead 1, behind 1\] ours$/m);
  assert.equal(run('git switch base', 'git switch topic', 'git switch -', 'git branch --show-current'), 'base\n');
  assert.equal(run('git checkout -b x', 'git checkout -', 'git branch --show-current'), 'main\n');
});
test('blame は、統合の両側までたどる', () => {
  assert.match(run('git switch topic', 'git blame f'), /^\w{7} \(mio 1\) 1\n\w{7} \(mio 2\) 2\n\w{7} \(ren 3\) theirs\n\w{7} \(mio 4\) 4\n/);
});
test('枝を1つだけ受け取ると、ほかの枝の記録は変わらない', () => {
  assert.match(run('git push origin topic', 'git fetch origin topic', 'git status'), /ahead of 'origin\/main' by 1 commit\./);
});
