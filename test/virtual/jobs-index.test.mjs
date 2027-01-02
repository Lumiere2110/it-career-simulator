import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWorkspaceAdapter } from '../../src/virtual/adapter.mjs';
import { createJob, JOB_TEMPLATES, listJobs, standardJobs } from '../../src/virtual/jobs/index.mjs';
import { operationOf } from '../../src/virtual/jobs/workspace.mjs';
import { linux } from '../../src/virtual/os/kernel.mjs';
import { openWorkspace } from './support/workspace.mjs';

test('追加実務は DB 33・OS 20・Git 15 の68種で、正式な ID を名乗らない', () => {
  const count = prefix => JOB_TEMPLATES.filter(item => item.key.startsWith(prefix)).length;
  assert.deepEqual([count('X-DB-'), count('X-OS-'), count('X-GIT-'), JOB_TEMPLATES.length], [33, 20, 15, 68]);
  assert.equal(new Set(standardJobs().map(job => job.task.id)).size, 68);
  for (const { task } of standardJobs()) {
    assert.equal(task.status, 'proposal');
    assert.ok(task.instructions.length && task.guidance.length >= 3 && task.dialogue.length, task.id);
    for (const field of ['level', 'experience', 'difficulty', 'timeLimit']) assert.equal(field in task, false, task.id);
  }
  assert.equal(listJobs().some(item => 'solution' in item), false);
  assert.equal(createJob('X-OS-99'), null);
  for (const seed of ['', '../a', 'x'.repeat(33), { a: 1 }]) assert.equal(createJob('X-OS-01', seed), null);
});

test('端末の業務は、途中で保存しても続けられ、リセットすると最初に戻る', () => {
  for (const template of JOB_TEMPLATES.filter(item => item.kind !== 'sql')) {
    const { task, cases, solution } = createJob(template.key, 'save');
    const open = () => createWorkspaceAdapter(task, cases, { system: linux });
    const first = open().create();
    let state = first;
    for (const step of solution.answer) { // 1手ごとに、JSON に保存して別の環境で開き直す
      const [name, args] = operationOf(step);
      ({ state } = open()[name](JSON.parse(JSON.stringify(state)), ...args));
    }
    assert.equal(open().evaluate(state).passed, true, template.key);
    assert.notEqual(state, first);
    assert.equal(open().create(), first, `${template.key} リセット`);
    assert.equal(open().valid(state.slice(0, -2)), false);
    assert.equal(open().valid(state.replace('"scenario', '"scenarix')), false, template.key);
  }
});

test('Git: ファイルを指定したコミット、log の書式、pull と rm の指定', () => {
  const sh = openWorkspace({ id: 'g', version: 1, cwd: '/w', files: { '/w/a': '1\n', '/w/b': '1\n' }, git: { root: '/w', commits: [{ key: 'x', author: '佐藤', message: '最初', files: { a: '0\n', b: '0\n' } }], branches: { main: 'x' }, remote: { main: 'x' } }, tasks: {} });
  sh.run('git add a');
  sh.run('git commit -q -m 片方 b');
  assert.equal(sh.run("git log -n 1 --format='%an %s%%' --name-only"), 'trainee 片方%\n\nb\n');
  assert.equal(sh.run('git diff --staged --name-only'), 'a\n');
  assert.equal(sh.code('git commit -am x a'), 'INVALID_ARGUMENT');
  assert.equal(sh.code("git log --format='%ad'"), 'INVALID_ARGUMENT');
  sh.run('git pull --no-rebase --no-edit');
});
