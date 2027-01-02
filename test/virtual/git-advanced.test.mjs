import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openWorkspace } from './support/workspace.mjs';

const files = text => ({ '/w/a': text, '/w/b': 'b\n' });
const scenario = (extra = {}) => ({
  id: 'git', version: 1, cwd: '/w', tasks: {}, ...extra,
  git: {
    root: '/w',
    commits: [
      { key: 'one', author: 'npc:sato', message: '最初', files: files('1\n2\n3\n') },
      { key: 'two', parents: ['one'], author: 'npc:sato', message: '二番目', files: files('1\n2\n3\n4\n') },
      { key: 'side', parents: ['one'], author: 'npc:aoki', message: '別の変更', files: { ...files('1\n2\n3\n'), '/w/c': 'c\n' } },
      { key: 'clash', parents: ['one'], author: 'npc:aoki', message: 'ぶつかる変更', files: files('1\n2\nX\n') },
    ],
    branches: { main: 'two', side: 'side', clash: 'clash' }, remote: { main: 'two' }, protected: ['main'], ...extra.git,
  },
});
const messages = shell => shell.try('git log').data.commits.map(({ message }) => message.split('\n')[0]);

test('reset: soft・mixed・hard の違いと、reflog からの復旧', () => {
  const shell = openWorkspace(scenario());
  shell.run('git reset --soft HEAD~1');
  assert.match(shell.run('git status'), /to be committed:\n {2}modified: a/);
  shell.run('git reset --hard ORIG_HEAD');
  shell.run('git reset HEAD~1');
  assert.match(shell.run('git status'), /not staged for commit:\n {2}modified: a/);
  shell.run('git reset --hard');
  assert.equal(shell.run('cat a'), '1\n2\n3\n');
  const lost = shell.run('git reflog').split('\n').find(line => /reset: moving to ORIG_HEAD/.test(line)).slice(0, 7);
  shell.reopen();
  shell.run(`git reset --hard ${lost}`);
  assert.deepEqual(messages(shell), ['二番目', '最初']);
});

test('revert は打ち消すコミットを足し、履歴を残す', () => {
  const shell = openWorkspace(scenario());
  shell.run('git revert --no-edit HEAD');
  assert.deepEqual(messages(shell), ['Revert "二番目"', '二番目', '最初']);
  assert.equal(shell.run('cat a'), '1\n2\n3\n');
});

test('cherry-pick: 1件だけ取り込む。競合したら続行・中止できる', () => {
  const shell = openWorkspace(scenario());
  shell.run('git cherry-pick side');
  assert.deepEqual(messages(shell), ['別の変更', '二番目', '最初']);
  assert.equal(shell.try('git log').data.commits[0].author, 'npc:aoki', '作成者はもとのまま');
  assert.equal(shell.try('git cherry-pick clash').data.exitCode, 1);
  shell.reopen();
  assert.equal(shell.code('git switch side'), 'PICK_IN_PROGRESS');
  assert.equal(shell.code('git cherry-pick --continue'), 'UNMERGED_PATHS');
  shell.run('git cherry-pick --abort');
  assert.equal(shell.run('cat a'), '1\n2\n3\n4\n');
  shell.try('git cherry-pick clash');
  shell.call('writeFile', 'a', '1\n2\nX\n4\n');
  shell.run('git add a');
  shell.run('git cherry-pick --continue');
  assert.equal(messages(shell)[0], 'ぶつかる変更');
});

test('rebase: 枝の根元を付け替える。公開済みの main は書き換えられない', () => {
  const shell = openWorkspace(scenario());
  shell.run('git switch side');
  shell.run('git rebase main');
  assert.deepEqual(messages(shell), ['別の変更', '二番目', '最初']);
  shell.run('git switch clash');
  assert.equal(shell.try('git rebase main').data.exitCode, 1);
  shell.reopen();
  assert.equal(shell.run('git status').split('\n')[1], 'You are in the middle of a rebase. (git rebase --continue / --skip / --abort)');
  shell.call('writeFile', 'a', '1\n2\nX\n4\n');
  shell.run('git add a');
  shell.run('git rebase --continue');
  assert.match(shell.run('git status'), /On branch clash/);
  assert.deepEqual(messages(shell), ['ぶつかる変更', '二番目', '最初']);
  shell.run('git push -u origin clash');
  shell.run('git commit --amend -m 直した');
  assert.equal(shell.code('git push'), 'NON_FAST_FORWARD');
  shell.run('git push --force-with-lease');
  shell.run('git switch main');
  shell.run('git reset --hard HEAD~1');
  assert.equal(shell.code('git push --force'), 'PROTECTED_BRANCH');
});

test('stash: しまって戻す。競合したら残る', () => {
  const shell = openWorkspace(scenario());
  shell.call('writeFile', 'a', '0\n1\n2\n3\n4\n');
  shell.call('writeFile', 'new', 'n\n');
  shell.run('git stash push -u -m 途中');
  assert.equal(shell.run('ls'), 'a\nb\n');
  shell.reopen();
  assert.equal(shell.run('git stash list'), 'stash@{0}: On main: 途中\n');
  assert.match(shell.run('git stash show -p stash@{0}'), /\+0/);
  shell.run('git stash pop');
  assert.equal(shell.run('cat a new'), '0\n1\n2\n3\n4\nn\n');
  shell.run('git stash');
  shell.call('writeFile', 'a', '9\n1\n2\n3\n4\n');
  shell.run('git commit -am 先に変更');
  assert.equal(shell.try('git stash pop').data.exitCode, 1);
  assert.match(shell.run('cat a'), /<<<<<<< Updated upstream\n9\n=======\n0\n>>>>>>> Stashed changes/);
  shell.reopen();
  assert.match(shell.run('git stash list'), /stash@\{0\}/);
});

test('.gitignore は、まだ管理していないファイルだけに効く', () => {
  const shell = openWorkspace(scenario());
  shell.run('mkdir -p logs/keep build/deep');
  for (const [path, text] of [['.gitignore', '*.log\n/build/\n!important.log\n# 注\nlogs/**/tmp\na\n'], ['x.log', ''], ['important.log', ''], ['build/deep/o', ''], ['logs/keep/tmp', ''], ['logs/keep/y', ''], ['a', 'changed\n']]) shell.call('writeFile', path, text);
  const names = shell.try('git status').data.entries.map(({ path }) => path);
  assert.deepEqual(names, ['/w/.gitignore', '/w/a', '/w/important.log', '/w/logs/keep/y']);
  assert.equal(shell.code('git add x.log'), 'IGNORED');
  shell.run('git add .');
  assert.ok(!shell.run('git ls-files').includes('x.log'));
  // すでに管理しているファイルは、rm --cached で外してから効く。
  shell.run('git rm --cached a');
  assert.ok(!shell.try('git status').data.entries.some(({ path, workTreeChange }) => path === '/w/a' && workTreeChange === 'untracked'));
});

test('init・clone・remote add と、タグ', () => {
  const url = 'https://git.example.test/team/site.git';
  const remotes = {
    [url]: { commits: [{ key: 'a', author: 'npc:ito', message: '土台', files: { 'index.html': '<p>\n' } }], branches: { main: 'a' }, remote: { main: 'a' }, tags: { 'v1.0': 'a' }, protected: ['main'] },
    'https://git.example.test/team/empty.git': {},
  };
  const shell = openWorkspace({ id: 'new', version: 1, cwd: '/home/mio', tasks: {}, remotes });
  assert.equal(shell.code('git status'), 'NOT_IN_REPOSITORY');
  assert.equal(shell.code('git clone https://other.example.test/x.git'), 'REMOTE_NOT_FOUND');
  shell.run(`git clone ${url}`);
  shell.run('cd site');
  assert.equal(shell.run('git tag'), 'v1.0\n');
  shell.reopen();
  shell.run('git switch -c docs');
  shell.call('writeFile', 'readme', 'r\n');
  shell.run('git add readme');
  shell.run('git commit -m 説明');
  shell.run('git push -u origin docs');
  shell.run('git tag -a v1.1 -m 公開');
  shell.run('git push origin v1.1');
  shell.reopen();
  assert.match(shell.run('git show v1.1'), /公開[^]*説明/);

  const fresh = openWorkspace({ id: 'new', version: 1, cwd: '/p', tasks: {}, remotes });
  fresh.run('git init');
  fresh.run('git remote add origin https://git.example.test/team/empty.git');
  fresh.call('writeFile', 'x', '1\n');
  fresh.run('git add x');
  fresh.run('git commit -m 最初');
  fresh.reopen();
  fresh.run('git push -u origin main');
  assert.match(fresh.run('git log --oneline --decorate'), /\(HEAD -> main, origin\/main\) 最初/);
});

test('同僚の変更は、決めた操作の直後に1度だけ、いつも同じ内容で届く', () => {
  const events = [
    { id: 'colleague', after: 'commit', count: 1, actions: [{ commit: { branch: 'main', author: 'npc:aoki', message: '同僚の変更', files: { a: '1\n2\n3\n4\n5\n' } } }] },
    { id: 'later', after: 'pull', needs: 'colleague', actions: [{ commit: { branch: 'hotfix', from: 'main', author: 'npc:aoki', message: '急ぎの修正', files: { b: null } } }, { pull: { title: '急ぎ', body: '', source: 'hotfix', target: 'main' } }] },
  ];
  const play = () => {
    const shell = openWorkspace(scenario({ git: { events } }));
    shell.run('git switch -c work');
    shell.call('writeFile', 'b', 'mine\n');
    shell.run('git commit -am 自分の変更');
    shell.reopen();
    shell.run('git pull origin main');
    shell.call('writeFile', 'b', 'mine2\n');
    shell.run('git commit -am もう一度');
    shell.run('git fetch');
    return shell;
  };
  const [first, second] = [play(), play()];
  assert.equal(first.snapshot(), second.snapshot());
  assert.match(first.run('git log --oneline origin/hotfix'), /急ぎの修正/);
  assert.equal(first.try('git log origin/main').data.commits.length, 3, '同じできごとは繰り返さない');
});

test('版の範囲、履歴の絞り込み、過去の中身', () => {
  const shell = openWorkspace(scenario());
  assert.deepEqual(shell.try('git log main..side').data.commits.map(({ message }) => message), ['別の変更']);
  assert.deepEqual(shell.try('git log --all --author=aoki').data.commits.length, 2);
  assert.deepEqual(shell.try('git log --oneline -- c').data.commits.length, 0);
  assert.equal(shell.run('git show HEAD~1:a'), '1\n2\n3\n');
  assert.equal(shell.run('git diff --name-only main side'), 'a\nc\n');
  assert.match(shell.run('git diff --stat HEAD~1'), /a \| 1 \+\n 1 file changed, 1 insertions/);
  shell.run('git restore --source=HEAD~1 a');
  assert.equal(shell.run('cat a'), '1\n2\n3\n');
  assert.equal(shell.code('git reset --hard nope'), 'REVISION_NOT_FOUND');
  assert.equal(shell.code('git clean'), 'FORCE_REQUIRED');
  assert.equal(shell.code('git switch side'), 'WOULD_OVERWRITE');
  assert.equal(shell.code('git rebase -i main'), 'INVALID_ARGUMENT');
});
