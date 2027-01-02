import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, changeView, createRecords, incidentView, reviewChange, reviewIncident, ticketView, validRecords } from '../../src/virtual/business/records.mjs';
import { createDelivery } from '../../src/virtual/cicd/pipeline.mjs';
import { basicRunners, shellRunner } from '../../src/virtual/cicd/runners.mjs';
import { linux } from '../../src/virtual/os/kernel.mjs';
import { openWorkspace } from './support/workspace.mjs';

test('同僚の PR: 差分を読んで指摘すると、同僚が直して再び依頼できる', () => {
  const code = 'let a = 1;\nlet password = "abc";\n';
  const shell = openWorkspace({
    id: 'review', version: 1, cwd: '/w',
    tasks: { t: { id: 'all', kind: 'all', conditions: [
      { id: 'found', kind: 'review_given', source: 'feature', verdict: 'changes_requested', points: [{ path: '/w/app.js', lines: [2] }] },
      { id: 'merged', kind: 'pull_status', source: 'feature', target: 'main', status: 'merged' },
    ] } },
    git: {
      root: '/w', commits: [{ key: 'a', author: 'npc:sato', message: '最初', files: { 'app.js': 'let a = 1;\n' } }, { key: 'b', parents: ['a'], author: 'npc:aoki', message: '接続', files: { 'app.js': code } }],
      branches: { main: 'a' }, remote: { main: 'a', feature: 'b' }, tracking: { main: 'a' },
      events: [
        { id: 'open', after: 'fetch', actions: [{ pull: { title: '接続の追加', source: 'feature', target: 'main', author: 'npc:aoki' } }] },
        { id: 'fix', after: 'request-changes', actions: [{ commit: { branch: 'feature', author: 'npc:aoki', message: '設定から読む', files: { 'app.js': 'let a = 1;\nlet password = config.password;\n' } } }] },
      ],
    },
  });
  shell.run('git fetch');
  const { data } = shell.runtime.pullDiff(shell.id, 1);
  assert.match(data.files[0].diff, /\+let password = "abc"/);
  assert.equal(shell.call('submitReview', 1, [{ comment: '直書き', path: '/w/app.js', line: 9 }]).code, 'INVALID_ARGUMENT');
  shell.call('submitReview', 1, [{ comment: 'パスワードを直接書かないでください', path: '/w/app.js', line: 2 }]);
  assert.equal(shell.call('mergePull', 1).code, 'REVIEW_REQUIRED');
  shell.reopen();
  assert.match(shell.runtime.pullDiff(shell.id, 1).data.files[0].diff, /config\.password/);
  shell.call('submitReview', 1, []);
  shell.call('mergePull', 1);
  assert.equal(shell.runtime.evaluate(shell.id, 't').data.status, 'passed');
});

const definition = {
  id: 'site',
  stages: [
    { id: 'lint', title: '静的解析', runner: 'lint', config: { rules: [{ id: 'no-debug', files: '.sh', pattern: 'DEBUG', message: '確認用の行が残っています' }] } },
    { id: 'unit', title: '単体テスト', runner: 'shell', needs: ['lint'], config: { lines: ['sh test.sh'] } },
    { id: 'build', title: 'ビルド', runner: 'bundle', needs: ['unit'], config: { output: 'site', required: ['app.conf'] } },
  ],
  environments: [
    { id: 'staging', title: '検証', check: { runner: 'settings', config: { artifact: 'site', file: 'app.conf', expect: { port: '\\d+' } } } },
    { id: 'production', title: '本番', branch: 'main', requires: 'staging', approval: ['npc:lead'], settings: {}, check: { runner: 'settings', config: { artifact: 'site', file: 'app.conf', expect: { port: '80\\d\\d' } } } },
  ],
};
const delivery = createDelivery(definition, { runners: { ...basicRunners, shell: shellRunner(linux) } });
const files = (port, extra = '') => ({ 'app.conf': `port=${port}\n`, 'test.sh': `${extra}grep -q '^port=' app.conf || exit 3\necho ok\n` });

test('CI: 失敗した検査の先は動かず、成功したときだけリリースができる', () => {
  let state = delivery.create();
  const step = (name, input) => { const result = delivery[name](state, input); state = result.state; return result; };
  assert.deepEqual(step('run', { commit: 'c1', branch: 'main', files: files('8080', '# DEBUG\n') }).data.stages.map(({ status }) => status), ['failed', 'skipped', 'skipped']);
  const unit = step('run', { commit: 'c2', branch: 'main', files: { ...files('x'), 'app.conf': '' } }).data;
  assert.deepEqual([unit.release, unit.stages[1].log.at(-1)], [null, '終了コード 3']);
  assert.equal(step('run', { commit: 'c3', branch: 'main', files: files('8080') }).data.release, 1);
  assert.equal(step('deploy', { release: 1, environment: 'production' }).code, 'NOT_VERIFIED');
  step('deploy', { release: 1, environment: 'staging' });
  assert.equal(step('deploy', { release: 1, environment: 'production' }).code, 'APPROVAL_REQUIRED');
  assert.equal(step('approve', { release: 1, environment: 'production', by: 'trainee' }).code, 'PERMISSION_DENIED');
  step('approve', { release: 1, environment: 'production', by: 'npc:lead' });
  assert.equal(step('deploy', { release: 1, environment: 'production' }).data.status, 'healthy');
  assert.equal(step('rollback', { environment: 'production' }).code, 'NO_PREVIOUS_RELEASE');

  // 検証環境では見つからない、本番だけの失敗。元の版へ戻せる。
  step('run', { commit: 'c4', branch: 'main', files: files('9000') });
  step('deploy', { release: 2, environment: 'staging' });
  step('approve', { release: 2, environment: 'production', by: 'npc:lead' });
  assert.equal(step('deploy', { release: 2, environment: 'production' }).data.status, 'failed');
  assert.deepEqual([step('rollback', { environment: 'production' }).data.release, delivery.overview(state).environments[1].current.status], [1, 'healthy']);
  step('run', { commit: 'c5', branch: 'feature', files: files('8081') });
  assert.equal(step('deploy', { release: 3, environment: 'production' }).code, 'WRONG_BRANCH');

  const saved = JSON.parse(JSON.stringify(state));
  assert.equal(delivery.valid(saved), true);
  saved.releases[0].artifacts.site = '{}';
  assert.equal(delivery.valid(saved), false, '成果物の差し替えを見つける');
});

test('CI のスクリプトが終わらないときも、上限で失敗になる', () => {
  const { data } = delivery.run(delivery.create(), { commit: 'c', branch: 'main', files: files('1', 'while true; do :; done\n') });
  assert.equal(data.stages[1].status, 'failed');
  assert.match(data.stages[1].log.at(-1), /LIMIT_EXCEEDED/);
});

const office = {
  people: [{ id: 'trainee', name: 'あなた' }, { id: 'npc:lead', name: '主任' }],
  tickets: [{ id: 'T-1', taskId: 'X', title: '設定の変更', requester: 'npc:lead', assignee: 'trainee', request: '変えてください', requirements: [{ id: 'r', text: '止めない' }], priority: 'high', related: ['I-1', 'C-1'], answers: [{ id: 'when', topic: 'いつまで', text: '夕方です', by: 'npc:lead' }] }],
  incidents: [{ id: 'I-1', title: '表示できない', reporter: 'npc:lead', symptom: '503', impact: '全員', evidence: [{ id: 'deploy', title: '設定の変更', text: '' }, { id: 'error', title: 'エラー', text: '' }, { id: 'mail', title: 'メール', text: '' }], causes: [{ id: 'config', text: '設定の誤り' }, { id: 'disk', text: '容量不足' }], expected: { cause: 'config', evidence: ['deploy', 'error'], temporary: true } }],
  changes: [{ id: 'C-1', title: 'port の変更', approvers: ['npc:lead'], expected: { impact: [['web']], planAtLeast: 3, order: [[['控え', 'バックアップ'], ['変更']]] } }],
};
const play = actions => actions.reduce((state, action) => { const result = act(state, { by: 'trainee', ...action }, office); assert.equal(result.code, 'OK', JSON.stringify(action) + result.code + result.subject); return result.state; }, createRecords(office));

test('チケット: 進行の状態は持たず、渡されたものを表示する', () => {
  const state = play([{ type: 'ticket.ask', ticket: 'T-1', topic: 'when' }, { type: 'ticket.worklog', ticket: 'T-1', text: '調べた' }, { type: 'ticket.deliver', ticket: 'T-1', name: '設定', reference: 'commit 1' }, { type: 'ticket.deliver', ticket: 'T-1', name: '設定', reference: 'commit 2' }]);
  const view = ticketView(state, office, 'T-1', { status: 'submitted' });
  assert.deepEqual([view.progress.status, view.questions[0].answer, view.deliverables[1].version, view.topics[0].asked, 'answers' in view], ['submitted', '夕方です', 2, true, false]);
  assert.equal('status' in state.tickets['T-1'], false);
  assert.equal(act(state, { type: 'ticket.worklog', ticket: 'T-1', by: 'だれか', text: 'x' }, office).code, 'PERMISSION_DENIED');
});

test('障害報告: 原因と根拠の選び方を調べ、足りない点を具体的に返す', () => {
  const on = (type, extra) => ({ type: 'incident.' + type, incident: 'I-1', ...extra });
  assert.equal(act(createRecords(office), { by: 'trainee', ...on('resolve', { text: 'a', recovery: 'b' }) }, office).code, 'REFUSED');
  const wrong = play([on('finding', { text: '503 が出ている', evidence: 'error' }), on('cause', { cause: 'disk', evidence: ['error', 'mail'] })]);
  assert.deepEqual(reviewIncident(wrong, office, 'I-1').problems.map(({ where }) => where), ['原因', '根拠', '根拠', '恒久対応', '復旧確認', '再発防止', '暫定対応']);
  const right = play([on('finding', { text: '確認' }), on('mitigate', { text: '前の設定に戻した' }), on('cause', { cause: 'config', evidence: ['deploy', 'error'] }), on('resolve', { text: '直した', recovery: '200 を確認' }), on('close', { prevention: '検査を追加' })]);
  assert.equal(reviewIncident(right, office, 'I-1').passed, true);
  assert.equal('expected' in incidentView(right, office, 'I-1'), false);
});

test('変更申請: 承認の前には実施できず、失敗したら戻す', () => {
  const on = (type, extra) => ({ type: 'change.' + type, change: 'C-1', ...extra });
  const draft = play([on('write', { reason: '競合', impact: ['web が止まる'], plan: ['port を変更', '控えを取る'], rollback: ['控えを戻す'] })]);
  assert.deepEqual(reviewChange(draft, office, 'C-1').problems.map(({ where }) => where), ['変更計画', '変更計画']);
  assert.equal(act(draft, { by: 'trainee', ...on('perform', { step: 0, ok: true }) }, office).code, 'REFUSED');
  const ready = play([on('write', { reason: '競合', impact: ['web が止まる'], plan: ['控えを取る', 'port を変更', '応答を確認'], rollback: ['控えを戻す'] }), on('submit')]);
  assert.equal(reviewChange(ready, office, 'C-1').passed, true);
  assert.equal(act(ready, { by: 'trainee', ...on('decide', { approved: true }) }, office).code, 'PERMISSION_DENIED');
  let { state } = act(ready, { ...on('decide', { approved: true }), by: 'npc:lead' }, office);
  for (const action of [on('perform', { step: 0, ok: true }), on('perform', { step: 1, ok: false })]) ({ state } = act(state, { by: 'trainee', ...action }, office));
  assert.equal(act(state, { by: 'trainee', ...on('perform', { step: 2, ok: true }) }, office).code, 'REFUSED');
  ({ state } = act(state, { by: 'trainee', ...on('rollback') }, office));
  assert.equal(changeView(state, office, 'C-1').status, 'rolled_back');
  assert.equal(validRecords(JSON.parse(JSON.stringify(state)), office), true);
  assert.equal(validRecords({ ...state, changes: { 'C-1': { ...state.changes['C-1'], approvals: [] } } }, office), false);
});
