import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRuntime } from '../../src/virtual/runtime.mjs';
import { openWorkspace } from './support/workspace.mjs';

const scenario = {
  id: 'lab', version: 1, cwd: '/lab', files: { '/lab/note.txt': 'draft' },
  git: { root: '/lab' },
  network: { hosts: { 'web.lab.test': '192.0.2.10', 'lost.lab.test': '192.0.2.99' }, reachable: ['192.0.2.10'], services: [{ address: '192.0.2.10', port: 80 }] },
  tasks: {
    save: { id: 'all', kind: 'all', conditions: [
      { id: 'text', kind: 'head_text_equals', path: '/lab/note.txt', text: 'draft' }, { id: 'clean', kind: 'index_clean' }] },
    check: { id: 'either', kind: 'any', conditions: [
      { id: 'refused', kind: 'observed', probe: 'tcp-check', target: '192.0.2.10', port: 81, outcome: 'refused' },
      { id: 'unknown', kind: 'observed', probe: 'resolve', target: 'none.lab.test', port: null, outcome: 'unknown_host' }] },
  },
};

test('v1 の契約：結果の形・エラー・複数の正しい手順', () => {
  for (const path of ['./note.txt', '/lab/note.txt', '../lab/note.txt']) {
    const sh = openWorkspace(scenario, { profile: 'v1' });
    assert.deepEqual(sh.try('pwd'), { code: 'OK', revision: 0, data: { cwd: '/lab' } });
    assert.deepEqual(sh.try('git status').data, { entries: [{ path: '/lab/note.txt', indexChange: 'none', workTreeChange: 'untracked' }] });
    assert.deepEqual(sh.try('git add ' + path), { code: 'OK', revision: 1, data: { path: '/lab/note.txt' } });
    assert.equal(sh.try('git add ' + path).revision, 1);
    assert.deepEqual(sh.runtime.evaluate(sh.id, 'save').data, { taskId: 'save', revision: 1, status: 'pending', unmetConditionIds: ['text', 'clean'] });
    assert.deepEqual(sh.try('git commit -m save').data, { commitNumber: 1 });
    assert.equal(sh.runtime.evaluate(sh.id, 'save').data.status, 'passed');
  }
  const sh = openWorkspace(scenario, { profile: 'v1' });
  const codes = {
    '': 'INVALID_INPUT', 'cat "x"': 'INVALID_INPUT', 'ls | cat': 'INVALID_INPUT', ls: 'UNSUPPORTED_COMMAND', 'git push': 'UNSUPPORTED_COMMAND',
    'pwd x': 'INVALID_ARGUMENT', 'cat /lab': 'IS_DIRECTORY', 'cat //lab/note.txt': 'INVALID_ARGUMENT', 'git add .': 'IS_DIRECTORY',
    'git add ../x': 'OUTSIDE_REPOSITORY', 'git commit -m x': 'NOTHING_STAGED', 'tcp-check web.lab.test 0': 'INVALID_ARGUMENT', 'resolve 300.1.1.1': 'INVALID_ARGUMENT',
  };
  for (const [line, code] of Object.entries(codes)) assert.deepEqual(sh.try(line), { code, revision: 0, data: null }, line);
  assert.equal(sh.code('a'.repeat(257)), 'INVALID_INPUT');
});

test('ネットワークの観測は、接続できなくても成功として記録する', () => {
  const sh = openWorkspace(scenario, { profile: 'v1' });
  assert.deepEqual(sh.try('tcp-check WEB.lab.test 80').data, { outcome: 'open', address: '192.0.2.10', port: 80 });
  assert.equal(sh.try('tcp-check 192.0.2.10 80').revision, 1);
  assert.equal(sh.try('tcp-check lost.lab.test 80').data.outcome, 'unreachable');
  assert.deepEqual(sh.try('tcp-check none.lab.test 80').data, { outcome: 'unknown_host', address: null, port: 80 });
  assert.deepEqual(sh.runtime.evaluate(sh.id, 'check').data.unmetConditionIds, ['either']);
  assert.equal(sh.try('tcp-check web.lab.test 81').data.outcome, 'refused');
  assert.equal(sh.runtime.evaluate(sh.id, 'check').data.status, 'passed');
  assert.equal(sh.try('resolve constructor').data.outcome, 'unknown_host');
});

test('リビジョンの不一致は、入力の誤りより先に返す', () => {
  const sh = openWorkspace(scenario);
  assert.deepEqual(sh.runtime.execute(sh.id, 5, '$'), { code: 'REVISION_CONFLICT', revision: 0, data: null });
  assert.equal(sh.runtime.execute('session-9', 0, 'pwd').code, 'SESSION_NOT_FOUND');
  assert.equal(sh.runtime.closeSession(sh.id).code, 'OK');
  assert.deepEqual(sh.runtime.snapshot(sh.id), { code: 'SESSION_NOT_FOUND', revision: null, data: null });
});

test('セッションどうしは分離され、表示用の値から状態を変えられない', () => {
  const sh = openWorkspace(scenario);
  const other = sh.runtime.createSession('lab', 1).data.sessionId;
  sh.run('rm note.txt');
  assert.equal(sh.runtime.readFile(other, 'note.txt').data.text, 'draft');
  const before = sh.snapshot();
  const view = sh.runtime.inspect(sh.id).data;
  view.nodes.length = 0;
  view.git.head.branch = 'broken';
  assert.equal(sh.snapshot(), before);
});

test('壊れた保存データは拒否し、既存のセッションを変えない', () => {
  const sh = openWorkspace(scenario);
  sh.run('git add note.txt');
  sh.run('git commit -m one');
  sh.run('resolve web.lab.test');
  const saved = sh.snapshot();
  const edit = change => { const data = JSON.parse(saved); change(data, data.state); return JSON.stringify(data); };
  const cases = {
    INVALID_SAVE: [
      '', '{', 'null', '[]', saved.replace('"revision":', '"revision":0,"revision":'), 'x'.repeat(2 ** 20 + 1),
      edit(d => { d.extra = 1; }), edit(d => { d.revision = -1; }), edit((d, s) => { s.cwd = '/none'; }), edit(d => { d.schemaVersion = 1; }),
      edit((d, s) => { s.nodes.push(s.nodes.at(-1)); }), edit((d, s) => { s.nodes.at(-1).path = '/lab/../x'; }),
      edit((d, s) => { s.nodes.at(-1).path = '/none/x'; }), edit((d, s) => { s.nodes.at(-1).text = 99; }),
      edit((d, s) => { s.nodes.at(-1).mode = 4096; }), edit((d, s) => { s.git = null; }),
      edit((d, s) => { s.git.commits[0].parents = [s.git.commits[0].id]; }), edit((d, s) => { s.git.branches[0][1] = 'f'.repeat(16); }),
      edit((d, s) => { s.git.conflicts = ['/lab/note.txt']; }), edit((d, s) => { s.observations.push(s.observations[0]); }),
      edit((d, s) => { s.observations[0].port = 1; }), edit((d, s) => { s.network.provider = 'other'; }),
    ],
    UNSUPPORTED_SAVE_VERSION: [edit(d => { d.schemaVersion = 0; }), edit(d => { d.schemaVersion = 3; })],
    SCENARIO_MISMATCH: [edit(d => { d.scenarioVersion = 2; }), edit(d => { d.scenarioId = '__proto__'; })],
  };
  for (const [code, list] of Object.entries(cases)) {
    list.forEach((json, i) => assert.equal(sh.runtime.restore(json).code, code, `${code} ${i}`));
  }
  assert.equal(sh.snapshot(), saved);
  const restored = sh.runtime.restore(saved);
  assert.equal(restored.revision, sh.revision());
  assert.equal(sh.runtime.snapshot(restored.data.sessionId).data, saved);
});

test('上限を超える更新は、部分的な変更を残さない', () => {
  const sh = openWorkspace(scenario);
  assert.equal(sh.call('writeFile', 'big', 'あ'.repeat(21845)).code, 'OK');
  const before = sh.snapshot();
  assert.equal(sh.call('writeFile', 'big', 'あ'.repeat(21846)).code, 'LIMIT_EXCEEDED');
  assert.equal(sh.code('cat big big > both'), 'LIMIT_EXCEEDED');
  assert.equal(sh.snapshot(), before);
  for (let i = 0; i < 508; i += 1) assert.equal(sh.call('writeFile', 'f' + i, '').code, 'OK');
  assert.equal(sh.code('touch one-more'), 'LIMIT_EXCEEDED');
});

test('ネットワークの実装を差し替えられる', () => {
  const network = {
    id: 'fake', commands: { ping: 'ping <host>' }, create: () => ({ count: 0 }), validate: state => Number.isInteger(state.count),
    execute: ({ state }) => ({ code: 'OK', stdout: 'pong\n', state: { count: state.count + 1 }, observations: [{ kind: 'ping', target: 'a', port: null, outcome: 'ok' }] }),
  };
  const sh = openWorkspace({ ...scenario, tasks: {} }, { network });
  assert.equal(sh.run('ping a | wc -l'), '1\n');
  assert.equal(JSON.parse(sh.snapshot()).state.network.state.count, 1);
  assert.equal(sh.runtime.restore(sh.snapshot()).code, 'OK');
  assert.equal(sh.code('resolve a'), 'UNSUPPORTED_COMMAND');
});

test('教材の条件の書き間違いは、読み込み時に見つかる', () => {
  for (const condition of [{ id: 'a', kind: 'typo' }, { kind: 'index_clean' }, { id: 'a', kind: 'all', conditions: [] },
    { id: 'a', kind: 'any', conditions: [{ id: 'a', kind: 'index_clean' }] }]) {
    assert.throws(() => createRuntime({ scenarios: [{ ...scenario, tasks: { t: condition } }] }));
  }
});

test('無作為な操作でも、例外・部分的な更新・復元のずれが起きない', () => {
  let seed = 20270102;
  const pick = list => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return list[(seed >>> 8) % list.length]; };
  const paths = ['a', 'b', 'd', 'd/a', 'd/b', '.', '..', '/', '/lab', 'x/y', 'note.txt', '*'];
  const commands = ['ls', 'cat', 'touch', 'mkdir', 'mkdir -p', 'rm', 'rm -r', 'cd', 'git add', 'git restore', 'git restore --staged', 'chmod 644', 'chmod 755'];
  const fixed = ['git status', 'git commit -m m', 'git switch -c a', 'git switch -c b', 'git switch a', 'git switch b', 'git switch main',
    'git merge a', 'git merge b', 'git merge --abort', 'git log', 'git diff', 'git add -A', 'cd /lab', 'git branch -d a', 'git commit'];
  let sh = openWorkspace(scenario);
  for (let i = 0; i < 6000; i += 1) {
    const before = sh.snapshot();
    const revision = sh.revision();
    const line = pick([0, 1, 2, 3]) === 0 ? pick(fixed) : pick([0, 1, 2]) === 0 ? `${pick(['cp', 'cp -r', 'mv'])} ${pick(paths)} ${pick(paths)}`
      : pick([0, 1]) === 0 ? `echo ${pick(['1', '2', '3'])} ${pick(['>', '>>'])} ${pick(paths)}` : `${pick(commands)} ${pick(paths)}`;
    const result = sh.try(line);
    const after = sh.snapshot();
    const state = json => JSON.stringify(JSON.parse(json).state);
    if (result.code !== 'OK') assert.equal(after, before, line);
    assert.equal(sh.revision() - revision, state(after) === state(before) ? 0 : 1, line);
    if (i % 20 === 0) {
      sh.reopen();
      assert.equal(sh.snapshot(), after, line);
    }
    if (i % 600 === 599) sh = openWorkspace(scenario);
  }
});

test('v1 の保存データは v2 に移行し、作業ツリー・索引・HEAD・観測の区別を保つ', () => {
  const sh = openWorkspace(scenario);
  const file = text => [{ path: '/lab/note.txt', text }];
  const observations = [{ kind: 'resolve', target: 'web.lab.test', port: null, outcome: 'resolved' }];
  const save = (change = () => {}) => {
    const data = { schemaVersion: 1, scenarioId: 'lab', scenarioVersion: 1, revision: 7, state: {
      cwd: '/lab', directories: ['/', '/lab'], files: file('work'), git: { head: file('head'), index: file('index'), commitNumber: 3 }, observations } };
    change(data.state);
    return JSON.stringify(data);
  };
  const { code, revision, data } = sh.runtime.restore(save());
  assert.deepEqual([code, revision], ['OK', 7]);
  const id = data.sessionId;
  assert.deepEqual(sh.runtime.execute(id, 7, 'git status').data.entries, [{ path: '/lab/note.txt', indexChange: 'modified', workTreeChange: 'modified' }]);
  assert.equal(sh.runtime.execute(id, 7, 'git commit -m next').data.commitNumber, 4);
  assert.equal(JSON.parse(sh.runtime.snapshot(id).data).schemaVersion, 2);
  assert.deepEqual(sh.runtime.inspect(id).data.observations, observations);
  const empty = sh.runtime.restore(save(s => { s.git = { head: [], index: [], commitNumber: 0 }; })).data.sessionId;
  assert.equal(sh.runtime.execute(empty, 7, 'git log').code, 'NO_COMMITS');
  for (const change of [s => { s.git.head = file('x').concat(file('y')); }, s => { s.git.head[0].path = '/etc/x'; }, s => { s.git.commitNumber = 0; },
    s => { s.git = null; }, s => { s.files[0].path = '/none/x'; }, s => { s.extra = 1; }, s => { s.files[0].text = 5; }]) {
    assert.equal(sh.runtime.restore(save(change)).code, 'INVALID_SAVE');
  }
});
