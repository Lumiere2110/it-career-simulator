import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createDatabase } from '../../src/virtual/db/database.mjs';
import { linux } from '../../src/virtual/os/kernel.mjs';
import { LABS } from '../../src/virtual/training/labs.mjs';
import { recordsKind } from '../../src/virtual/training/lesson-records.mjs';
import { createLesson, directSql } from '../../src/virtual/training/lesson.mjs';
import { confirmed, onLinux, PRIMERS } from '../../src/virtual/training/primer.mjs';
import { submissions } from './support/submissions.mjs';
import { wasmEngine } from './support/wasm-engine.mjs';

const load = (kind, id) => JSON.parse(readFileSync(new URL(`../../src/virtual/training/${kind}/${id}.json`, import.meta.url), 'utf8'));
const command = line => ({ type: 'operate', name: 'command', args: [line] });
const write = (path, text) => ({ type: 'operate', name: 'writeFile', args: [path, text] });
const answer = (step, text) => ({ type: 'operate', name: 'answer', args: [step, text] });

function open(id, options = {}) {
  const lesson = createLesson({ task: load('tasks', id), cases: load('cases', id), sql: directSql(wasmEngine, createDatabase), ...options });
  let state = lesson.create();
  const log = [];
  return {
    lesson, log, get state() { return state; },
    async try(action) {
      const before = JSON.stringify(state);
      const result = await lesson.act(state, action);
      assert.equal(JSON.stringify(state), before);
      // 毎回、保存と復元を通す。
      state = JSON.parse(JSON.stringify(result.state));
      assert.equal(lesson.valid(state), true);
      log.push(...result.events);
      return result;
    },
    async act(action) { const result = await this.try(action); assert.equal(result.code, 'OK', JSON.stringify(action)); return result; },
    async demo() { while (state.stage === 'demo') await this.act({ type: 'next' }); },
  };
}
const said = result => result.events.filter(item => item.type === 'say').map(item => item.text).join('\n');

const menu = lunch => `朝=パン\n昼=${lunch}\n夜=魚\n`;
const guided = {
  'CT-01': ['cd desk', 'cp photo.txt ../box', 'mv letter.txt ../box', 'rm junk.tmp', 'cp ../box/plan.txt.bak plan.txt'].map(command),
  'CT-02': ['grep ERROR /srv/demo/web.log > error.txt', 'cp /srv/demo/conf/old/b.conf .', 'chmod 744 /srv/demo/start.sh', 'chmod 600 /srv/demo/night.log'].map(command),
  'CT-06': [answer('cheap-books', 'SELECT title, price FROM books WHERE price <= 3000 ORDER BY price'), answer('first-floor', "SELECT title FROM books WHERE shelf_id IN (SELECT shelf_id FROM shelves WHERE place = '1階')"),
    answer('count-per-shelf', 'SELECT place, (SELECT count(*) FROM books b WHERE b.shelf_id = s.shelf_id) AS book_count FROM shelves s')],
  'CT-08': [command('git switch -c feature/dinner'), write('menu.txt', menu('カレー')), command('git add .'), command('git commit -m 昼を変更'), command('git pull origin main'), write('menu.txt', menu('カレーうどん')),
    command('git add .'), command('git commit'), command('git push'), { type: 'operate', name: 'openPull', args: [{ title: '昼を変更', source: 'feature/dinner', target: 'main' }] }],
};
const site = 'title=社内研修サイト\ncolor=green\nlang=ja\n';
const operate = (name, ...args) => ({ type: 'operate', name, args });
const solo = {
  'CT-02': ['grep ERROR /srv/app/logs/app.log > errors.txt', 'grep -r debug=true /srv/app/conf', 'mkdir review', 'cp /srv/app/conf/web.conf /srv/app/conf/batch/night.conf review', 'chmod u+x /srv/app/scripts/backup.sh'].map(command),
  'CT-08': [command('git switch -c feature/color'), write('config.txt', site.replace('社内', '')), command('echo "- color を green に変更" >> CHANGELOG.md'), command('git add -A'), command('git commit -m "色を green に変更"'),
    command('git pull origin main'), write('config.txt', site), command('git add -A'), command('git commit'), command('git push'),
    operate('openPull', { title: '色を変更', source: 'feature/color', target: 'main' }), operate('requestReview', 1), operate('mergePull', 1)],
  'CT-01': ['mkdir documents/2026', 'mv inbox/report.txt inbox/minutes.txt documents/2026', 'cp inbox/budget.csv backup', 'rm inbox/old.tmp'].map(command),
  'CT-06': Object.entries(submissions['CT-06'].right[0]).map(([step, sql]) => answer(step, sql)),
};

for (const [id, title, options] of Object.keys(guided).flatMap(name => [[name, '実演、誘導、自主作業、提出、修正まで進む', () => ({})], ...(name === 'CT-06' ? [] : [[name, '仮想 Linux でも同じ手順で進む', () => ({ task: onLinux(load('tasks', name)), system: linux, primer: PRIMERS[name], confirmed })]])])) {
  test(`${id}：${title}`, async () => {
    const run = open(id, options());
    await run.demo();
    assert.equal(run.state.stage, 'guided');
    assert.ok(run.log.some(item => item.type === 'demo'));
    const reached = [];
    for (const action of guided[id]) { await run.act(action); reached.push(run.state.stage === 'guided' ? run.state.step : 'solo'); }
    assert.deepEqual(reached, id === 'CT-08' ? [1, 1, 1, 2, 2, 2, 2, 3, 3, 'solo'] : id === 'CT-01' ? [1, 2, 3, 4, 'solo'] : id === 'CT-02' ? [1, 2, 3, 'solo'] : [1, 2, 'solo']);
    assert.equal(run.state.stage, 'solo');
    assert.equal(run.log.filter(item => item.type === 'step_done').length, load('tasks', id).lesson.guided.length);
    await run.act({ type: 'submit' });
    assert.equal((await run.try(command('pwd'))).code, 'INVALID_TRANSITION');
    assert.ok(said(await run.act({ type: 'review' })).length > 0);
    assert.equal(run.state.stage, 'revision');
    for (const action of solo[id]) await run.act(action);
    await run.act({ type: 'submit' });
    assert.equal(said(await run.act({ type: 'review' })), load('tasks', id).review.approved);
    assert.equal(run.state.stage, 'approved');
    assert.equal(run.state.submissions, 2);
  });
}

// 確認項目を使い、誤ったまま出して、指摘された所だけを直す。
for (const [id, { first, looks, comments, fix }] of Object.entries({
  'CT-02': {
    first: ['grep -v INFO /srv/app/logs/app.log > errors.txt', 'cp -r /srv/app/conf review', 'chmod 777 /srv/app/scripts/backup.sh'].map(command),
    looks: ['cat errors.txt', 'ls review', 'ls -l /srv/app/scripts'],
    comments: ['errors-collected', 'mail-not-copied', 'script-executable'],
    fix: ['grep ERROR /srv/app/logs/app.log > errors.txt', 'rm review/mail.conf', 'chmod 744 /srv/app/scripts/backup.sh'].map(command),
  },
  'CT-08': {
    // 競合を直すところまで終えたが、レビューと統合を忘れて提出する。
    first: solo['CT-08'].slice(0, -2), looks: ['git diff', 'cat config.txt', 'git status', 'git log --oneline'], comments: null, fix: solo['CT-08'].slice(-2),
  },
})) {
  for (const [name, options] of [['簡易ターミナル', () => ({})], ['仮想 Linux', () => ({ task: onLinux(load('tasks', id)), system: linux })]]) {
    test(`${id}：確かめてから提出し、指摘された所だけを直して合格する（${name}）`, async () => {
      const run = open(id, { ...options(), primer: PRIMERS[id], confirmed });
      await run.demo();
      for (const action of guided[id]) await run.act(action);
      for (const action of first) await run.act(action);
      assert.equal((await run.act({ type: 'check' })).data.ready, false);
      for (const line of looks) await run.act(command(line));
      // 見たかどうかだけを数える。内容が正しいとは言わない。
      assert.equal((await run.act({ type: 'check' })).data.ready, true);
      await run.act({ type: 'submit' });
      assert.equal(run.state.report.passed, false);
      const { feedback } = load('cases', id);
      if (comments) assert.deepEqual([...run.state.report.comments].sort(), comments.map(key => feedback[key]).sort());
      assert.ok(said(await run.act({ type: 'review' })).includes(run.state.report.comments[0]));
      assert.equal(run.state.stage, 'revision');
      for (const action of fix) await run.act(action);
      assert.equal((await run.act({ type: 'check' })).data.ready, false, '直した後は、確かめ直しになる');
      await run.act({ type: 'submit' });
      assert.equal(said(await run.act({ type: 'review' })), load('tasks', id).review.approved);
      assert.deepEqual([run.state.stage, run.state.submissions], ['approved', 2]);
      assert.equal((await run.try(command('pwd'))).code, 'INVALID_TRANSITION');
    });
  }
}

test('操作の誤りに応じて助言し、段階は進めない', async () => {
  const files = open('CT-01');
  await files.act({ type: 'skip' });
  assert.match(said(await files.try(command('cd desc'))), /見つからない/);
  await files.act(command('cd desk'));
  assert.match(said(await files.act(command('mv photo.txt ../box'))), /mv は移動/);
  assert.match(said(await files.act({ type: 'hint' })), /cp photo\.txt/);
  await files.act(command('cp ../box/photo.txt .'));
  assert.equal(files.state.step, 2);
  await files.act({ type: 'restart' });
  assert.equal(files.state.step, 0);

  const shell = open('CT-02');
  await shell.act({ type: 'skip' });
  for (const line of ['cat /srv/demo/web.log > error.txt', 'grep ERROR /srv/demo/web.log > error.txt', 'cp /srv/demo/conf/old/b.conf .']) await shell.act(command(line));
  assert.match(said(await shell.act(command('chmod 777 /srv/demo/start.sh'))), /危険/);

  const sql = open('CT-06');
  await sql.act({ type: 'skip' });
  const wrong = await sql.try(answer('cheap-books', 'SELECT title price, FROM books'));
  assert.deepEqual([wrong.code, sql.state.step], ['SYNTAX_ERROR', 0]);
  assert.match(said(wrong), /書き方/);
  assert.equal(JSON.parse(sql.state.practice)['cheap-books'], 'SELECT title price, FROM books');
  await sql.act(answer('cheap-books', 'SELECT title, price FROM books WHERE price < 3000 ORDER BY price'));
  assert.equal(sql.state.step, 0);
  for (const action of [answer('nothing', 'SELECT 1'), command('pwd'), { type: 'operate', name: 'create', args: [] }, { type: 'x' }]) assert.equal((await sql.try(action)).code, 'INVALID_ACTION');
});

test('仮想 Linux でも、失敗したコマンドの文に合わせて助言する', async () => {
  const shell = async (id, cases) => {
    const run = open(id, { task: onLinux(load('tasks', id)), system: linux });
    await run.act({ type: 'skip' }); await run.act({ type: 'skip' });
    for (const [line, pattern] of cases) {
      const result = await run.act(command(line));
      if (pattern) assert.match(said(result), pattern, line); else assert.equal(said(result), '', `${line} ${result.data.stderr}`);
    }
  };
  await shell('CT-02', [
    ['cd none', /見つからない/], ['cd /srv/app/logs/app.log', /それはファイル/], ['cat /srv', /フォルダーだよ/], ['cp /srv/app/conf x', /-r/], ['rmdir /srv', /中身が残っている/], ['mkdir /srv', /同じ名前/], ['mkdir a/b', /mkdir -p/],
    ['touch /etc/x', /権限が足りない/], ['echo x > /etc/x', /権限が足りない/], ['/srv/app/scripts/backup.sh', /chmod u\+x/], ['foo', /つづり/], ['ls -Z', /help/], ['cp a', /help/], ['grep', /help/], ['chmod 999 /srv', /help/], ['cat "a', /引用符/],
    ['cp /srv/app/logs/app.log /srv/app/logs/app.log', /同じ/], ['sudo ls', /sudo なし/], ['set -u; echo $zz', /変数/], ['git status', /Git で管理/],
    // パイプや ; の途中の失敗も、終了コードは 0 だが伝える。先に起きたほうだけ。
    ['cat none | sort', /見つからない/], ['cat none; foo', /見つからない/],
    // 失敗ではない結果、隠したエラー、プログラムが自分で出したエラーには、何も言わない。
    ['grep zzz /srv/app/logs/app.log', null], ['test -f none', null], ['cat none 2>/dev/null', null], ['echo "invalid total" >&2; false', null], ['ls', null],
  ]);
  await shell('CT-08', [
    ['git switch nothing', /git branch/], ['git switch -c main', /git switch で切り替え/], ['git commit -m x', /git add/], ['git push origin main', /./], ['git add none', /見つからない/], ['git commit', /help/],
    ['git switch -c feature/color', null], ['echo color=red > config.txt', null], ['git commit -am a', null], ['git pull origin main', null], ['git commit -m b', /競合が残っている/], ['git switch main', /統合の途中/], ['git merge --abort', null], ['git status', null],
  ]);

  // 誘導では、教材の指摘を先に出し、できたときは褒めるだけにする。
  const run = open('CT-02', { task: onLinux(load('tasks', 'CT-02')), system: linux });
  await run.act({ type: 'skip' });
  assert.match(said(await run.act(command('cat /srv/demo/none'))), /見つからない/);
  const wrong = said(await run.act(command('cat /srv/demo/web.log > error.txt; cat none')));
  assert.match(wrong, /関係のない行/);
  assert.doesNotMatch(wrong, /見つからない/);
  assert.doesNotMatch(said(await run.act(command('grep ERROR /srv/demo/web.log > error.txt; cat none'))), /見つからない/);
  assert.equal(run.state.step, 1);
});

test('壊れた進行状態は受け付けない', async () => {
  const run = open('CT-01');
  const good = run.state;
  for (const change of [{ stage: 'done' }, { step: 99 }, { step: -1 }, { version: 2 }, { work: '{}' }, { practice: good.work }, { submissions: 17 }, { stage: 'approved', report: { passed: false, comments: [] } }, { stage: 'submitted' }]) {
    assert.equal(run.lesson.valid({ ...good, ...change }), false, JSON.stringify(change).slice(0, 80));
  }
  assert.equal(run.lesson.valid(null), false);
});

test('提出の前に動作を確かめられる。SQL は見本のデータだけで動かす', async () => {
  const run = open('CT-06');
  assert.equal((await run.try({ type: 'check' })).code, 'INVALID_TRANSITION');
  await run.act({ type: 'skip' }); await run.act({ type: 'skip' });
  assert.ok(run.lesson.view(run.state).actions.includes('check'));
  assert.equal((await run.act({ type: 'check' })).data.ready, false);
  for (const [step, sql] of Object.entries({ ...submissions['CT-06'].right[0], filter: submissions['CT-06'].right[0].filter.replace('>=', '>') })) await run.act(answer(step, sql));
  const sample = await run.act({ type: 'check' });
  assert.equal(sample.data.ready, true, '見本では合うが、境目の値では誤る答え');
  assert.match(said(sample), /境目/);
  assert.equal(run.state.submissions, 0);
  await run.act({ type: 'submit' });
  assert.equal(run.state.report.passed, false);
});

test('端末では、確かめた項目を覚え、何かを変えると確かめ直しになる', async () => {
  const run = open('CT-01', { primer: PRIMERS['CT-01'], confirmed });
  await run.act({ type: 'skip' }); await run.act({ type: 'skip' });
  const passed = async () => (await run.act({ type: 'check' })).data.items.filter(item => item.passed).map(item => item.id);
  for (const action of solo['CT-01']) await run.act(action);
  assert.deepEqual(await passed(), []);
  await run.act(command('ls documents/2026'));
  await run.act(command('ls inbox backup'));
  assert.deepEqual(await passed(), ['moved', 'kept', 'copied']);
  await run.act(command('touch inbox/new.txt'));
  assert.deepEqual(await passed(), []);
  assert.equal(run.lesson.valid({ ...run.state, confirmed: ['other'] }), false);
  await run.act({ type: 'restart' });
  await run.act({ type: 'submit' });
  assert.equal(open('CT-01').lesson.view({ stage: 'solo', step: 0 }).actions.includes('check'), false, '確認項目を渡さない画面では、これまでどおり');
});

test('報告書では、書いていない欄だけを伝え、原因の正しさは言わない', async () => {
  const { task, cases } = LABS['CT-10-LAB'];
  const run = open('CT-06', { task, cases, kinds: { 'virtual.records': recordsKind }, primer: PRIMERS['CT-10-LAB'], confirmed });
  await run.act({ type: 'skip' }); await run.act({ type: 'skip' });
  const empty = await run.act({ type: 'check' });
  assert.equal(empty.data.items.length, 7);
  assert.ok(empty.data.items.every(item => !item.passed));
  await run.act({ type: 'operate', name: 'act', args: [{ type: 'incident.finding', text: '10:02 に上限を 5KB に変えていた' }] });
  assert.deepEqual((await run.act({ type: 'check' })).data.items.filter(item => item.passed).map(item => item.id), ['findings']);
});

test('CT-10 の演習：全部の欄を埋めて閉じた後に差し戻されても、指摘された所だけを直して合格する', async () => {
  const { task, cases } = LABS['CT-10-LAB'];
  const record = (type, extra) => operate('act', { type: 'incident.' + type, ...extra });
  const run = open('CT-06', { task, cases, kinds: { 'virtual.records': recordsKind }, primer: PRIMERS['CT-10-LAB'], confirmed });
  const missing = async () => (await run.act({ type: 'check' })).data.items.filter(item => !item.passed).map(item => item.id);
  await run.demo();
  assert.equal(run.log.filter(item => item.type === 'demo').length, task.lesson.demo.length);
  const reached = [];
  for (const action of [record('cause', { cause: 'cable', evidence: ['move', 'lamp'] }), record('resolve', { text: '線を差し直した', recovery: '総務の PC から印刷できた' }), record('close', { prevention: '移した後の試し刷りを手順に加える' })]) {
    await run.act(action);
    reached.push(run.state.stage === 'guided' ? run.state.step : run.state.stage);
  }
  assert.deepEqual(reached, [1, 2, 'solo']);
  // 自主作業は白紙から始まる。書くたびに、残りの欄が減る。
  const left = [await missing()];
  for (const action of [record('finding', { text: '413 が31件出ている', evidence: 'error' }), record('mitigate', { text: '前の設定に戻した' }), record('cause', { cause: 'disk-full', evidence: ['error', 'disk', 'mail'] }),
    record('resolve', { text: '上限を 5MB に直した', recovery: '4MB の画像を付けて送れた' }), record('close', { prevention: '設定の単位を、反映の前に検査する' })]) {
    await run.act(action);
    left.push(await missing());
  }
  assert.deepEqual(left.map(items => items.length), [7, 6, 5, 3, 1, 0]);
  const ready = await run.act({ type: 'check' });
  assert.equal(ready.data.ready, true);
  assert.doesNotMatch(said(ready), /ディスク|上限|社内報/, '原因が誤っていても、提出の前には教えない');
  await run.act({ type: 'submit' });
  assert.equal(run.state.report.passed, false);
  const review = said(await run.act({ type: 'review' }));
  assert.match(review, /記録を説明できません/);
  assert.match(review, /関係のない記録/);
  assert.equal(run.state.stage, 'revision');
  // 閉じた報告書は、再調査に戻してから直す。書いた内容は残る。
  const fix = record('cause', { cause: 'limit', evidence: ['config', 'error'] });
  const refused = await run.try(fix);
  assert.equal(refused.code, 'REFUSED');
  assert.match(said(refused), /再調査に戻す/);
  await run.act(record('reopen', {}));
  await run.act(fix);
  assert.deepEqual(await missing(), [], '直していない欄は残る');
  await run.act({ type: 'submit' });
  assert.equal(said(await run.act({ type: 'review' })), task.review.approved);
  assert.deepEqual([run.state.stage, run.state.submissions], ['approved', 2]);
  assert.equal((await run.try(record('mitigate', { text: 'x' }))).code, 'INVALID_TRANSITION');
});

test('報告書で断られた操作には、報告書に合った助言をする', async () => {
  const { task, cases } = LABS['CT-10-LAB'];
  const record = (type, extra = {}) => operate('act', { type: 'incident.' + type, ...extra });
  const run = open('CT-06', { task, cases, kinds: { 'virtual.records': recordsKind } });
  await run.act({ type: 'skip' }); await run.act({ type: 'skip' });
  const refused = async (action, code, pattern) => { const result = await run.try(action); assert.equal(result.code, code); assert.match(said(result), pattern); assert.doesNotMatch(said(result), /消そう|help|オプション/); };
  const resolve = record('resolve', { text: 'a', recovery: 'b' });
  await refused(record('mitigate', { text: 'a' }), 'REFUSED', /分かった事実/);
  await refused(resolve, 'REFUSED', /原因が決まっていない/);
  await refused(record('close', { prevention: 'a' }), 'REFUSED', /復旧確認/);
  await refused(record('cause', { cause: 'limit', evidence: [] }), 'INVALID_ARGUMENT', /記録を1つ以上/);
  await run.act(record('cause', { cause: 'limit', evidence: ['config'] }));
  await refused(record('reopen'), 'REFUSED', /調査の途中/);
  await run.act(record('mitigate', { text: 'a' }));
  await refused(record('mitigate', { text: 'b' }), 'REFUSED', /もう書いてある/);
  await refused(record('resolve', { text: 'a', recovery: '' }), 'INVALID_ARGUMENT', /両方/);
  await run.act(resolve);
  await refused(resolve, 'REFUSED', /再調査に戻す/);
  await run.act(record('close', { prevention: 'a' }));
  await refused(record('close', { prevention: 'a' }), 'REFUSED', /もう閉じている/);
  await refused(record('finding', { text: 'a' }), 'REFUSED', /再調査に戻す/);
});

test('用語と、始める理由が、5つの研修にそろっている', () => {
  for (const id of ['CT-01', 'CT-02', 'CT-06', 'CT-08', 'CT-10-LAB']) {
    const primer = PRIMERS[id];
    assert.ok(primer.why && primer.terms.length >= 6 && primer.terms.every(item => item.word && item.meaning && item.example), id);
    for (const item of primer.checks) assert.match(item.how, item.pattern, `${id} ${item.id}`);
  }
});
