// 技術資料と実装のずれを見つける。
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { GIT_COMMANDS } from '../../src/virtual/git.mjs';
import { linux, tools } from '../../src/virtual/os/kernel.mjs';
import { MANUAL } from '../../src/virtual/os/manual.mjs';
import { createRuntime } from '../../src/virtual/runtime.mjs';
import { documents } from '../../src/virtual/tools/docs/build.mjs';

const folder = new URL('../../src/virtual/docs/', import.meta.url);
const read = name => readFileSync(new URL(name, folder), 'utf8').replaceAll('\r\n', '\n');

test('自動生成の資料は、実装と同じ', () => {
  for (const [name, text] of Object.entries(documents())) assert.equal(read(name), text, `${name}: node src/virtual/tools/docs/build.mjs で作り直してください`);
});
test('資料の中のリンク先がある', () => {
  for (const name of readdirSync(folder)) for (const [, link] of read(name).matchAll(/\]\(([^)#]+)[^)]*\)/g)) if (!link.startsWith('http')) assert.ok(existsSync(new URL(link, folder)), `${name} → ${link}`);
});
test('説明書に書いたコマンドは、どれも動く', () => {
  const words = new Set(['cd', 'export', 'unset', 'set', 'source', 'read', 'exit', 'git']);
  for (const name of Object.keys(MANUAL)) assert.ok(tools[name] || words.has(name), name);
});

const commit = (key, files, ...parents) => ({ key, author: 'mio', message: key, files, parents });
const git = {
  root: '/home/mio', commits: [commit('a', { f: '1\n' }), commit('n', { f: '2\n' }, 'a'), commit('t', { f: '1\n', t: 't\n' }, 'a'), commit('c', { f: '5\n' }, 'a')],
  branches: { main: 'n', other: 'a', topic: 't', clash: 'c' }, remote: { main: 'n' },
};
const remotes = { 'https://git.example.test/a.git': { commits: [commit('a', { f: '1\n' })], branches: { main: 'a' } } };
const base = { version: 1, cwd: '/home/mio', remotes, system: { users: [{ name: 'mio', uid: 1000, groups: [] }] }, tasks: {} };
const runtime = createRuntime({ scenarios: [{ ...base, id: 's', git }, { ...base, id: 'empty' }], system: linux });
const show = (line, scenario) => { const { data: { sessionId } } = runtime.createSession(scenario, 1); const { data } = runtime.execute(sessionId, 0, line); runtime.closeSession(sessionId); return data.stdout + data.stderr; };
const rows = read('git-features.md').split('\n').filter(line => line.startsWith('| `git '));

// 表のオプションごとに、正しい使い方の例。最後の1つの結果で、受け付けたかを見る。
const EXAMPLES = `init -q -b main p|clone https://git.example.test/a.git p|status -s|status --short|add -A|add --all|add -u|commit --allow-empty -q -m x|commit --amend --no-edit
echo 3 > f; git commit -a -m x|echo 3 > f; git commit -am x|log --oneline --graph --all --decorate|log --stat|log --name-only -p|log -n 1|log -3|log --author=mio --grep=n|log --merges|log --no-merges --first-parent --reverse|log --format=%h
show --stat|show --name-only|show --name-status|diff --staged|diff --cached --stat|diff --name-only main other|diff --name-status main other|diff main...other
branch -d other|branch -D other|branch -m other x|branch -M other x|branch -a|branch -r|branch --merged|branch --no-merged|switch -c x|switch --detach other|checkout -b x|checkout -- f
merge --no-ff -m x topic|switch other; git merge --ff-only topic|merge --squash topic|merge --no-edit topic|merge clash; git merge --abort|merge clash; echo 9 > f; git add f; git merge --continue
rebase --onto main other topic|rebase topic|rebase clash; git rebase --abort|rebase clash; git rebase --skip|rebase clash; echo 9 > f; git add f; git rebase --continue
cherry-pick topic|cherry-pick clash; git cherry-pick --abort|cherry-pick clash; git cherry-pick --skip|cherry-pick clash; echo 9 > f; git add f; git cherry-pick --continue
revert --no-edit HEAD|revert other --no-edit; git revert --abort|revert other --no-edit; git revert --skip|revert other --no-edit; echo 9 > f; git add f; git revert --continue
reset --soft other|reset --mixed other|reset --hard other|reset --merge other|reset f|restore --staged f|restore --worktree f|restore --source other f
echo 3 > f; git stash push -m x; git stash show; git stash apply --index; git stash drop|echo 3 > n; git stash -u; git stash pop|stash clear|stash list|tag -a v1 -m x|tag v1; git tag -d v1|tag -l|tag -n
fetch --all --prune --tags|pull --rebase|pull --no-rebase|pull --ff-only|pull --no-edit|push -u origin main|push --tags|push origin --delete main|push --force|push --force-with-lease|remote -v|reflog
rm --cached f|rm -r -f -q f|mv f g|clean -n -d -x|clean -f|ls-files|rev-parse --short HEAD|rev-parse --abbrev-ref HEAD|rev-parse --show-toplevel
status --porcelain -b|status -sb|status -s -uall|diff --check|branch -v|branch -vv|branch --show-current|switch other; git switch -|switch other; git checkout -|blame f|blame other f
merge clash; git checkout --ours f|merge clash; git checkout --theirs f|merge clash; git restore --ours f|merge clash; git restore --theirs f`.split(/[|\n]/);

test('Git の対応表のコマンドとオプションは、どれも実際に動く', () => {
  const failed = EXAMPLES.flatMap(line => { const text = show(`${line.startsWith('echo') ? '' : 'git '}${line}; echo "exit=$?"`, /^(init|clone)/.test(line) ? 'empty' : 's'); return text.trim().endsWith('exit=0') ? [] : [`${line} → ${text}`]; });
  assert.deepEqual(failed, []);
  const written = rows.flatMap(row => [...row.split('|')[1].matchAll(/git ([\w-]+)/g)].map(([, name]) => name));
  assert.deepEqual([...new Set(written)].sort(), Object.keys(GIT_COMMANDS).sort());
  const used = EXAMPLES.flatMap(line => `git ${line}`.split(';').map(item => item.trim()));
  for (const row of rows) {
    const names = [...row.split('|')[1].matchAll(/git ([\w-]+)/g)].map(match => match[1]);
    for (const [, option] of row.split('|')[2].matchAll(/`(--?[a-zA-Z0-9][\w-]*=?)`/g)) {
      assert.ok(used.some(line => names.some(name => line.startsWith(`git ${name}`)) && line.split(' ').some(word => word === option || (option.endsWith('=') && word.startsWith(option)))), `${names[0]} ${option} の例がありません`);
    }
  }
});
