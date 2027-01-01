import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeText, unifiedDiff } from '../../src/virtual/textdiff.mjs';
import { openWorkspace } from './support/workspace.mjs';

const base = 'one\ntwo\nthree\nfour\nfive\n';
const open = (extra = {}) => openWorkspace({
  id: 'repo', version: 1, cwd: '/w',
  git: {
    root: '/w',
    commits: [
      { key: 'a', author: '佐藤', message: 'first', files: { '/w/a.txt': base, '/w/sub/b.txt': 'b\n' } },
      { key: 'b', parents: ['a'], author: '佐藤', message: 'second', files: { '/w/a.txt': base.replace('five', 'FIVE'), '/w/sub/b.txt': 'b\n' } },
    ],
    branches: { main: 'a' }, remote: { main: 'b' }, tracking: { main: 'a' }, ...extra,
  },
});
const entries = sh => sh.try('git status').data.entries;
const write = (sh, path, text) => assert.equal(sh.call('writeFile', path, text).code, 'OK');

test('作業ツリー・索引・HEAD を区別する', () => {
  const sh = open();
  write(sh, 'a.txt', 'staged\n');
  sh.run('git add a.txt');
  write(sh, 'a.txt', 'later\n');
  write(sh, 'new.txt', 'n\n');
  assert.deepEqual(entries(sh), [
    { path: '/w/a.txt', indexChange: 'modified', workTreeChange: 'modified' },
    { path: '/w/new.txt', indexChange: 'none', workTreeChange: 'untracked' },
  ]);
  assert.match(sh.run('git diff'), /-staged\n\+later/);
  assert.match(sh.run('git diff --staged'), /\+staged/);
  sh.run('git commit -m "日本語の メッセージ"');
  assert.equal(sh.run('git log --oneline -n 1').slice(8), '日本語の メッセージ\n');
  assert.equal(sh.code('git commit -m again'), 'NOTHING_STAGED');
  sh.run('git restore a.txt');
  assert.equal(sh.run('cat a.txt'), 'staged\n');
});

test('削除のステージ、ディレクトリ単位の add、add の取り消し', () => {
  const sh = open();
  sh.run('rm -r sub');
  sh.run('git add sub');
  assert.deepEqual(entries(sh), [{ path: '/w/sub/b.txt', indexChange: 'deleted', workTreeChange: 'none' }]);
  sh.run('git restore --staged sub/b.txt');
  sh.run('git restore sub/b.txt');
  assert.deepEqual(entries(sh), []);
  sh.run('mkdir d');
  write(sh, 'd/x', '1');
  sh.run('git add .');
  assert.equal(entries(sh)[0].indexChange, 'added');
  assert.equal(sh.code('git add nothing'), 'NOT_FOUND');
  sh.run('cd /');
  assert.equal(sh.code('git status'), 'NOT_IN_REPOSITORY');
});

test('ブランチの切り替えは、未保存の変更を壊さない', () => {
  const sh = open();
  sh.run('git switch -c feature');
  write(sh, 'a.txt', 'feature\n');
  sh.run('git add -A');
  sh.run('git commit -m f');
  sh.run('git switch main');
  assert.equal(sh.run('cat a.txt'), base);
  write(sh, 'a.txt', 'local\n');
  assert.equal(sh.code('git switch feature'), 'WOULD_OVERWRITE');
  assert.equal(sh.run('cat a.txt'), 'local\n');
  sh.run('git checkout -- a.txt');
  write(sh, 'keep.txt', 'k');
  sh.run('git checkout feature');
  assert.equal(sh.run('cat keep.txt'), 'k');
  sh.run('git switch main');
  assert.equal(sh.code('git branch -d feature'), 'NOT_MERGED');
  sh.run('git merge feature');
  sh.run('git branch -d feature');
  assert.equal(sh.code('git switch feature'), 'REVISION_NOT_FOUND');
});

test('離れた行の変更は自動で統合し、同じ行は競合にする', () => {
  const sh = open();
  write(sh, 'a.txt', base.replace('one', 'ONE'));
  sh.run('git add .');
  sh.run('git commit -m mine');
  assert.equal(sh.code('git push'), 'NON_FAST_FORWARD');
  assert.equal(sh.try('git pull').data.result, 'merged');
  assert.equal(sh.run('cat a.txt'), 'ONE\ntwo\nthree\nfour\nFIVE\n');
  sh.run('git push');

  const other = open();
  write(other, 'a.txt', base.replace('five', '5'));
  other.run('git add .');
  other.run('git commit -m mine');
  const pulled = other.try('git pull');
  assert.deepEqual([pulled.code, pulled.data.result, pulled.data.exitCode], ['OK', 'conflict', 1]);
  assert.match(other.run('cat a.txt'), /<<<<<<< HEAD\n5\n=======\nFIVE\n>>>>>>> origin\/main\n/);
  assert.equal(other.code('git commit -m x'), 'UNMERGED_PATHS');
  assert.equal(other.code('git switch -c x'), 'MERGE_IN_PROGRESS');
  const saved = other.runtime.restore(other.snapshot());
  assert.equal(other.runtime.snapshot(saved.data.sessionId).data, other.snapshot());
  other.run('git merge --abort');
  assert.equal(other.run('cat a.txt'), base.replace('five', '5'));
  assert.deepEqual(entries(other), []);
});

test('片方が消し、片方が直したファイルは競合になる', () => {
  const sh = open();
  sh.run('rm a.txt');
  sh.run('git add a.txt');
  sh.run('git commit -m remove');
  assert.deepEqual(sh.try('git pull').data.conflicts, ['/w/a.txt']);
  sh.run('rm a.txt');
  sh.run('git add a.txt');
  sh.run('git commit');
  assert.equal(sh.code('cat a.txt'), 'NOT_FOUND');
});

test('保護されたブランチには直接 push できず、承認された PR だけを統合できる', () => {
  const sh = open({ remote: { main: 'a' }, tracking: { main: 'a' }, protected: ['main'] });
  write(sh, 'a.txt', 'x\n');
  sh.run('git switch -c f');
  sh.run('git add .');
  sh.run('git commit -m x');
  sh.run('git push -u origin f');
  sh.run('git switch main');
  sh.run('git merge f');
  assert.equal(sh.code('git push'), 'PROTECTED_BRANCH');
  const pull = { title: 't', source: 'f', target: 'main' };
  assert.equal(sh.call('openPull', { ...pull, source: 'none' }).code, 'REVISION_NOT_FOUND');
  assert.equal(sh.call('openPull', pull).data.number, 1);
  assert.equal(sh.call('openPull', pull).code, 'ALREADY_EXISTS');
  assert.equal(sh.call('mergePull', 1).code, 'REVIEW_REQUIRED');
  assert.equal(sh.call('requestReview', 1).data.review.verdict, 'approved');
  // 承認の後に push すると、もう一度レビューが必要になる。
  sh.run('git switch f');
  write(sh, 'a.txt', 'y\n');
  sh.run('git add .');
  sh.run('git commit -m y');
  sh.run('git push');
  assert.equal(sh.call('mergePull', 1).code, 'REVIEW_REQUIRED');
  sh.call('requestReview', 1);
  assert.equal(sh.call('mergePull', 1).code, 'OK');
  assert.equal(sh.call('mergePull', 1).code, 'REFUSED');
  sh.run('git switch main');
  sh.run('git pull');
  assert.equal(sh.run('cat a.txt'), 'y\n');
});

test('差分と統合の境界', () => {
  assert.match(unifiedDiff('x', 'a', 'a\n'), /-a\n\\ No newline at end of file\n\+a\n/);
  assert.match(unifiedDiff('x', undefined, 'a\n'), /--- \/dev\/null\n\+\+\+ b\/x\n@@ -0,0 \+1,1 @@/);
  const labels = { ours: 'o', theirs: 't' };
  assert.deepEqual(mergeText('a\n', 'a\nb\n', 'a\nb\n', labels), { text: 'a\nb\n', conflict: false });
  assert.equal(mergeText('a\nb\n', 'A\nb\n', 'a\nB\n', labels).conflict, true);
  const long = 'x\n'.repeat(30000);
  assert.equal(mergeText('y\n' + long, long + 'z\n', 'y\n' + long, labels).text, long + 'z\n');
});

test('最初のコミットの前', () => {
  const sh = openWorkspace({ id: 'new', version: 1, cwd: '/w', files: { '/w/a': '1\n' }, git: { root: '/w' } });
  sh.run('git add a');
  for (const line of ['git restore --staged a', 'git log', 'git branch x']) assert.equal(sh.code(line), 'NO_COMMITS', line);
  assert.equal(sh.code('git push'), 'NO_REMOTE');
  sh.run('git commit -m first');
  assert.equal(sh.try('git log').data.commits.length, 1);
});
