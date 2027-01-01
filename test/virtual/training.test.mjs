import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { CATALOG } from '../../src/virtual/training/catalog.mjs';
import { databaseExtension } from '../../src/virtual/training/evaluate-database.mjs';
import { evaluateSql, explainUnmet, reviewOf, workspaceScenario } from '../../src/virtual/training/evaluate.mjs';
import { submissions } from './support/submissions.mjs';
import { wasmEngine } from './support/wasm-engine.mjs';
import { openWorkspace } from './support/workspace.mjs';

const directory = new URL('../../src/virtual/training/', import.meta.url);
const load = (kind, id) => JSON.parse(readFileSync(new URL(`${kind}/${id}.json`, directory), 'utf8'));
const evaluate = (id, submission) => evaluateSql({ cases: load('cases', id), submission, engine: wasmEngine, extension: databaseExtension });

for (const [id, { right, wrong }] of Object.entries(submissions)) {
  test(`${id}：書き方の違う正解は合格し、よくある誤りは不合格になる`, () => {
    for (const submission of right) {
      const result = evaluate(id, submission);
      assert.deepEqual(result.results.filter(item => !item.passed), []);
      assert.equal(reviewOf(load('tasks', id), result).verdict, 'approved');
    }
    for (const [submission, caseId] of wrong) {
      const result = evaluate(id, submission);
      assert.equal(result.status, 'pending');
      assert.equal(result.results.find(item => item.caseId === caseId).passed, false, `${caseId}: ${JSON.stringify(submission)}`);
      assert.equal(reviewOf(load('tasks', id), result).verdict, 'changes_requested');
    }
  });
}

test('非公開ケースの失敗では、理由の詳細を返さない', () => {
  const failed = evaluate('DBE-01', 'SELECT 1').results.filter(item => !item.visible);
  assert.ok(failed.length > 0);
  for (const item of failed) assert.deepEqual(Object.keys(item).sort(), ['caseId', 'feedback', 'passed', 'step', 'visible']);
});

const workspace = id => {
  const [task, cases] = [load('tasks', id), load('cases', id)];
  const sh = openWorkspace(workspaceScenario(task, cases));
  return { ...sh, get id() { return sh.id; }, unmet: () => sh.runtime.evaluate(sh.id, id).data.unmetConditionIds, cases };
};

test('CT-01：どの場所から、どの順で操作しても合格できる', () => {
  for (const lines of [
    ['mkdir documents/2026', 'mv inbox/report.txt inbox/minutes.txt documents/2026', 'cp inbox/budget.csv backup', 'rm inbox/old.tmp'],
    ['cd inbox', 'rm old.tmp', 'cat budget.csv > ../backup/budget.csv', 'mkdir -p /home/trainee/documents/2026', 'cp *t.txt minutes.txt ../documents/2026', 'rm report.txt minutes.txt'],
  ]) {
    const sh = workspace('CT-01');
    lines.forEach(sh.run);
    assert.deepEqual(sh.unmet(), []);
  }
  const sh = workspace('CT-01');
  sh.run('mkdir documents/2026');
  sh.run('cp inbox/report.txt documents/2026');
  sh.run('mv inbox/budget.csv backup');
  sh.run('rm inbox/memo.txt');
  assert.deepEqual(sh.unmet(), ['minutes-moved', 'report-gone', 'minutes-gone', 'budget-kept', 'temporary-removed', 'memo-kept']);
});

test('CT-02：複数の方法で調べられ、余計な変更は見つかる', () => {
  for (const lines of [
    ['grep ERROR /srv/app/logs/app.log > errors.txt', 'mkdir review', 'cp /srv/app/conf/web.conf /srv/app/conf/batch/night.conf review', 'chmod u+x /srv/app/scripts/backup.sh'],
    ['cat /srv/app/logs/app.log | grep ERROR | sort > errors.txt', 'cp -r /srv/app/conf review', 'rm review/mail.conf', 'chmod 700 /srv/app/scripts/backup.sh'],
  ]) {
    const sh = workspace('CT-02');
    lines.forEach(sh.run);
    assert.deepEqual(sh.unmet(), []);
  }
  const sh = workspace('CT-02');
  sh.run('grep -v INFO /srv/app/logs/app.log > errors.txt');
  sh.run('cp -r /srv/app/conf review');
  sh.run('chmod 777 /srv/app/scripts/backup.sh');
  sh.run('echo > /srv/app/logs/app.log');
  assert.deepEqual(sh.unmet(), ['errors-collected', 'mail-not-copied', 'script-executable', 'log-kept']);
});

test('CT-08：競合を解消して PR を統合するまで進められる', () => {
  const pull = { title: '色を変更', source: 'feature/color', target: 'main' };
  const merged = 'title=社内研修サイト\ncolor=green\nlang=ja\n';
  const sh = workspace('CT-08');
  sh.run('git switch -c feature/color');
  sh.call('writeFile', 'config.txt', merged.replace('社内', ''));
  sh.run('git add config.txt');
  sh.run('git commit -m "色を green に変更"');
  sh.run('git push');
  sh.call('openPull', pull);
  assert.deepEqual(sh.call('requestReview', 1).data.review.comments.map(item => item.id), ['review-title', 'review-changelog']);
  assert.equal(sh.try('git pull origin main').data.result, 'conflict');
  // 印を残したままコミットすると、レビューで止まる。
  sh.run('git add .');
  sh.run('git commit');
  sh.run('git push');
  assert.ok(sh.call('requestReview', 1).data.review.comments.some(item => item.id === 'review-markers'));
  sh.call('writeFile', 'config.txt', merged);
  sh.run('echo "- color を green に変更" >> CHANGELOG.md');
  sh.run('git add -A');
  sh.run('git commit -m "レビューの指摘に対応"');
  sh.run('git push');
  assert.equal(sh.call('requestReview', 1).data.review.verdict, 'approved');
  assert.deepEqual(explainUnmet(sh.cases, sh.unmet()).length, 4);
  assert.equal(sh.call('mergePull', 1).code, 'OK');
  assert.deepEqual(sh.unmet(), []);
});

test('教材データ：公開と非公開の対応、ID、反応文がそろっている', () => {
  const ids = readdirSync(new URL('tasks/', directory)).sort();
  assert.deepEqual(readdirSync(new URL('cases/', directory)).sort(), ids);
  for (const id of ids.map(name => name.replace('.json', ''))) {
    const [task, cases] = [load('tasks', id), load('cases', id)];
    for (const key of ['id', 'role', 'phase', 'title', 'instructions', 'prerequisites', 'starter', 'guidance', 'dialogue', 'review', 'evaluator']) assert.ok(key in task, `${id}.${key}`);
    assert.deepEqual([task.id, cases.taskId, task.evaluator.cases], [id, id, id]);
    if (task.evaluator.id === 'virtual.postgres') assert.ok(cases.cases.every(item => item.probes.every(probe => probe.feedback)), id);
    else if (task.evaluator.id === 'virtual.sql') assert.ok(cases.cases.every(item => item.checks.length && item.checks.every(check => check.feedback)), id);
    else assert.ok(workspace(id).unmet().every(unmet => cases.feedback[unmet]), id);
  }
});

test('一覧：全教材の状態が合い、使える業務だけで順に進められる', () => {
  assert.deepEqual(CATALOG.map(item => item.id + '.json').sort(), readdirSync(new URL('tasks/', directory)).sort());
  const ready = new Set(CATALOG.filter(item => item.status === 'ready').map(item => item.id));
  const done = new Set();
  for (const { id, status } of CATALOG) assert.equal(load('tasks', id).status ?? 'ready', status, id);
  for (let size = -1; size !== done.size;) {
    size = done.size;
    for (const id of ready) if (load('tasks', id).prerequisites.every(item => done.has(item))) done.add(id);
  }
  assert.deepEqual([...done].sort(), [...ready].sort());
});
