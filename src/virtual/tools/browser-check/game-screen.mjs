// ゲーム本体のページの中で、ボタンと入力欄だけを使って共通研修を進める。ゲームの内部の関数や状態は使わない。
// 部品は、画面の中にあり、ほかの窓に隠れていないときだけ押せる（利用者と同じ条件）。
// 段階ごとにページを読み込み直し、保存したデータの続きから進める。
const KEY = 'game-check';
const progress = JSON.parse(sessionStorage.getItem(KEY) ?? '{"at":0,"results":[],"problems":[]}');
let running = false; // この確認の準備で止まったら、時間切れを待たずに知らせる
addEventListener('error', event => { progress.problems.push(event.message); if (!running) fetch('/check/report', { method: 'POST', body: JSON.stringify({ agent: navigator.userAgent, total: -1, ...progress }) }); });
addEventListener('unhandledrejection', event => progress.problems.push(String(event.reason)));
addEventListener('securitypolicyviolation', event => progress.problems.push(`CSP ${event.violatedDirective} ${event.blockedURI}`));

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(test, what) {
  const limit = performance.now() + 8_000;
  for (;;) {
    const value = test();
    if (value) return value;
    if (performance.now() > limit) throw new Error(`${what()}（画面: ${(document.querySelector('.os-window.focused') ?? document.body).innerText.slice(-400)}）`);
    await pause(10);
  }
}
const squash = text => text.replace(/\s+/g, ' ').trim();
const shown = element => element.getClientRects().length > 0;

function reach(element, name) {
  element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const { left, top, width, height } = element.getBoundingClientRect();
  const hit = document.elementFromPoint(left + width / 2, top + height / 2);
  if (!hit || !(element === hit || element.contains(hit))) throw new Error(`「${name}」が、ほかの部品に隠れているか、画面の外にあります（${hit?.outerHTML.slice(0, 120)}）`);
  return element;
}
// 名前の同じ部品が2つあると利用者は迷うので、1つに決まらなければ失敗にする。
function one(list, name) {
  if (list.length !== 1) throw new Error(`「${name}」が ${list.length} 個あります`);
  return list[0];
}
const named = (name, scope) => [...scope.querySelectorAll('button')].filter(item => shown(item) && squash(item.textContent) === name);
async function press(name, scope = document) {
  await until(() => named(name, scope).length, () => `「${name}」ボタンが出ません`);
  const control = reach(one(named(name, scope), name), name);
  if (control.disabled) throw new Error(`「${name}」ボタンが押せない状態です`);
  control.focus();
  control.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  control.click();
}
function type(label, value, scope = document) {
  const fields = [...scope.querySelectorAll('input, textarea')].filter(item => shown(item) && (item.getAttribute('aria-label') ?? squash(item.closest('label')?.textContent ?? '')) === label);
  const field = reach(one(fields, label), label);
  if (field.maxLength >= 0 && value.length > field.maxLength) throw new Error(`「${label}」に入力できる長さを超えています`);
  field.focus();
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  return field;
}

// PC 画面のアプリ。「アプリ一覧」から開くと、一番手前に出る。
const windowOf = title => document.querySelector(`.os-window[aria-label="${title}"]`);
async function app(title) {
  await press('アプリ一覧');
  const launcher = document.querySelector('#app-launcher');
  const item = one([...launcher.querySelectorAll('button')].filter(button => button.textContent.includes(title)), title);
  reach(item, title).click();
  return windowOf(title);
}
const says = (title, pattern) => until(() => pattern.test(windowOf(title)?.innerText ?? ''), () => `「${title}」に ${pattern} が出ません`);

// 練習は「社内チャット」、自分の作業は「ターミナル」「ファイル管理」「コードエディター」「Git管理」で行う。
// 練習の操作は、終わると画面が作り直される。それを待ってから次へ進む。
async function practise(action) {
  const before = windowOf('社内チャット').querySelector('.career-panel');
  await action(windowOf('社内チャット'));
  await until(() => !before.isConnected, () => '練習の操作が終わりません');
}
const rehearse = async (...list) => { for (const line of list) await practise(async scope => { type('練習用仮想端末', line, scope); await press('練習コマンドを実行', scope); }); };
const mentor = pattern => says('社内チャット', pattern);
// 画面に残る出力のうち、今のコマンドの分だけを返す。
async function run(line) {
  const terminal = windowOf('ターミナル');
  const log = terminal.querySelector('pre');
  const before = log.textContent.startsWith('$ に') ? '' : log.textContent;
  type('仮想端末', line, terminal);
  await press('実行', terminal);
  return log.textContent.startsWith(before) ? log.textContent.slice(before.length) : log.textContent;
}
async function shell(...list) {
  await app('ターミナル');
  let output;
  for (const line of list) output = await run(line);
  return output;
}
const status = () => document.querySelector('#status').textContent;
// ファイル管理の一覧から開き、コードエディターで直す。保存は自動。ほかの欄へ移ると、すぐ書き込まれる。
async function rewrite(path, change) {
  const scope = await app('ファイル管理');
  const control = one([...scope.querySelectorAll('.file-tree button')].filter(item => item.title === `${path} を開く`), path);
  reach(control, path).click();
  const editor = windowOf('コードエディター');
  const field = editor.querySelector('textarea.code-area');
  const after = change(field.value);
  if (after === field.value) throw new Error(`${path} に直す所がありません: ${field.value}`);
  field.focus();
  field.value = after;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  field.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }));
  if (status()) throw new Error(`${path} を保存できません: ${status()}`);
}
async function pull(name, pattern) {
  const scope = await app('Git管理');
  await press(name, scope);
  await says('Git管理', pattern);
}

async function newGame(name, slot) {
  const select = await until(() => document.querySelector('#title-game select'), () => 'タイトル画面が出ません');
  reach(select, 'セーブスロット').value = slot;
  select.dispatchEvent(new Event('change'));
  await press(name);
  // 入社の日。希望の職種を答え、施設を順に回る。
  const office = document.querySelector('#office-guide');
  await press('データベースエンジニア', office);
  for (let i = 0; i < 5; i += 1) {
    await until(() => office.innerText.includes(`（${i + 1}/5）`), () => '案内が進みません');
    reach([...office.querySelectorAll('button')].find(item => item.textContent.endsWith('へ移動')), '案内').click();
  }
  await press('自席の PC で研修を始める', office);
  await until(() => document.querySelector('#desktop-task-badge') && windowOf('業務管理'), () => 'PC が開きません');
  if (!windowOf('業務管理').getClientRects().length) await press('PC画面へ');
}
async function load(slot) {
  const select = await until(() => document.querySelector('#title-game select'), () => 'タイトル画面が出ません');
  reach(select, 'セーブスロット').value = slot;
  select.dispatchEvent(new Event('change'));
  await press('読み込む');
  await until(() => status() === '読み込みました。', () => `読み込めません: ${status()}`);
}
async function chooseSlot(slot) {
  const select = windowOf('業務管理').querySelector('select');
  select.value = slot;
  select.dispatchEvent(new Event('change'));
}
async function saveTo(slot) { await app('業務管理'); await chooseSlot(slot); await save(); }
async function save() {
  const scope = await app('業務管理');
  await press('保存する', scope);
  await until(() => status() === '保存しました。', () => `保存できません: ${status()}`);
}
async function openTask(id, label) {
  const scope = await app('業務管理');
  const find = () => [...scope.querySelectorAll('button')].filter(item => item.textContent.startsWith(id + ' '));
  const button = one(find(), id);
  if (!button.textContent.endsWith('・' + label)) throw new Error(`${id} の状態が違います: ${button.textContent}`);
  await press(squash(button.textContent), scope);
  return scope;
}
// 導入、用語、実演を、ボタンだけで最後まで進める。
async function learn(id) {
  const scope = await openTask(id, '未着手');
  await press('開始', scope);
  await app('社内チャット');
  const chat = () => windowOf('社内チャット');
  for (let i = 0; i < 20 && !named('実演を見る', chat()).length && !named('作業を始める', chat()).length; i += 1) await practise(panel => press('次へ ▶', panel));
  const last = named('実演を見る', chat()).length ? '実演を見る' : '作業を始める';
  await practise(panel => press(last, panel));
  if (last === '作業を始める') return;
  await mentor(/上司の実演 1 \//);
  for (let i = 0; i < 60; i += 1) {
    const next = one(named('次へ ▶', chat()), '次へ ▶');
    if (next.disabled) break;
    next.click();
  }
  const go = ['いっしょに練習する', '自分で作業する'].find(name => named(name, chat()).length);
  if (!go) throw new Error('実演が終わりません: ' + chat().innerText.slice(-300));
  await practise(panel => press(go, panel));
}
const demonstrate = async id => { await learn(id); await mentor(/いっしょに練習 1 \//); };
async function submit(name) {
  const scope = await app('提出・レビュー');
  await press(name, scope);
  await press('上司のレビューを受ける', scope);
}
async function returned(...patterns) {
  await submit('提出');
  await says('提出・レビュー', /評価 要修正/);
  for (const pattern of patterns) await says('提出・レビュー', pattern);
  await save();
}
async function approve(id) {
  await submit('再提出');
  await says('提出・レビュー', /評価 合格/);
  if (named('再提出', document).length) throw new Error('合格した後も、提出できる状態です');
  await says('社内チャット', /振り返り/);
  await openTask(id, '承認済み');
  await save();
}
const expectText = (actual, expected) => { if (!actual.includes(expected)) throw new Error(`結果に ${expected} がありません: ${actual}`); };

// 練習のない業務。欄を直して提出し、差し戻された後、読み込み直して合格する。前の業務の承認を受けて、初めて開ける。
async function fill(title, label, rewriteText, apply) {
  const scope = await app(title);
  const field = [...scope.querySelectorAll('textarea')].find(item => (item.getAttribute('aria-label') ?? squash(item.closest('label')?.textContent ?? '')) === label);
  if (!field) throw new Error(`「${title}」に「${label}」の欄がありません`);
  type(label, rewriteText(field.value), scope);
  if (apply) await press(apply, scope);
  if (status()) throw new Error(`「${title}」の入力が受け付けられません: ${status()}`);
  return scope;
}
// いっしょに練習する段階。答えは /check/answers.json（ゲームは配信しない）。
const answers = await (await fetch('/check/answers.json')).json();
async function exercise(id) {
  const steps = answers.guided[id] ?? [];
  for (const [i, step] of steps.entries()) {
    await mentor(new RegExp(`いっしょに練習 ${i + 1} / ${steps.length}`));
    if (step.code) await practise(async scope => { type('練習のコード', step.code, scope); await press('練習のテストを実行', scope); });
    else if (step.sql) await practise(async scope => { const field = scope.querySelector('textarea.code-area'); reach(field, '練習の SQL').focus(); field.value = step.sql; field.dispatchEvent(new Event('input', { bubbles: true })); await press('練習の SQL を実行', scope); });
    else if (step.line) await rehearse(step.line);
    else {
      await practise(scope => press(step.wrong, scope));
      await practise(scope => press(step.right, scope));
    }
  }
  if (steps.length) await mentor(/ここからは、自分の作業環境/);
}
// SQL を書く。手順がいくつかある業務では、手順を切り替えて、それぞれに書く。
async function writeSql(id, sql) {
  const scope = await app('SQL管理');
  for (const [step, text] of Object.entries(typeof sql === 'string' ? { main: sql } : sql)) {
    if (step !== 'main') await press(answers.sql[id].titles[step], scope);
    const field = scope.querySelector('textarea.code-area');
    reach(field, 'SQL').focus();
    field.value = text;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }
  if (status()) throw new Error('SQL を保存できません: ' + status());
}
const queried = (id, slot = '1') => [
  [`${id}: 導入、実演、練習を終え、誤った SQL が差し戻される`, async () => {
    await load(slot);
    await learn(id);
    await exercise(id);
    await writeSql(id, answers.sql[id].wrong);
    await press(id === 'DBE-11' ? '2つの取引を同時に動かす（Ctrl+Enter）' : '実行（Ctrl+Enter）', windowOf('SQL管理'));
    if (id !== 'DBE-11') for (const page of ['表とデータ', '設計（ER 図・定義書・索引）', '最初との違い', '履歴', '控えと CSV', '実行結果']) await press(page, windowOf('SQL管理'));
    await returned(/./);
  }],
  [`${id}: ページを読み込み直し、SQL を直して合格する`, async () => {
    await load(slot);
    await openTask(id, '要修正');
    await writeSql(id, answers.sql[id].right);
    await press('提出の前に確かめる（公開テスト）', await app('提出・レビュー'));
    await says('提出・レビュー', /公開テストは合格/);
    await approve(id);
  }],
];
async function report(id, right) {
  for (const [name, value, on] of answers.forms[id][right ? 'right' : 'wrong']) {
    const input = [...(await app('コードエディター')).querySelectorAll('input')].find(item => item.name === `${id}-${name}` && item.value === value);
    if (input.checked !== on) { reach(input, value); input.click(); }
  }
  if (status()) throw new Error('報告書に記入できません: ' + status());
}
// 報告書・確認書でまとめる研修。足りない報告が差し戻され、読み込み直して合格する。
const reported = (id, slot = '1') => [
  [`${id}: 導入、実演、練習を終え、選び間違えた報告書が差し戻される`, async () => {
    await load(slot);
    await learn(id);
    await exercise(id);
    await report(id, false);
    await returned(/./);
  }],
  [`${id}: ページを読み込み直し、報告書を直して合格し、振り返りに答える`, async () => {
    await load(slot);
    await openTask(id, '要修正');
    await report(id, true);
    await approve(id);
    const option = (await app('社内チャット')).querySelector('.study-choice');
    if (option) { reach(option, '振り返り').click(); await says('社内チャット', /その通り|もう一度考えて/); await save(); }
  }],
];
// プログラムを書く業務。エディター、テスト、1行ずつの実行、Git を使う。
const programmed = (id, slot = '1') => [
  [`${id}: 導入と実演を終え、誤ったプログラムが差し戻される`, async () => {
    await load(slot);
    await learn(id);
    await exercise(id);
    const { path, wrong, git, conflict, mutants } = answers.code[id];
    if (conflict) expectText(await shell('git merge main'), 'CONFLICT');
    await rewrite(path, () => wrong);
    const editor = windowOf('コードエディター');
    await press('テストを実行（Ctrl+Enter）', editor);
    await says('コードエディター', /公開テスト \d+ \/ \d+ 合格|読み取れませんでした/);
    if (!mutants) {
      await press('1行ずつ動かす', editor);
      await says('コードエディター', /1 \/ \d+ 手目|動かせる行がありません|行目/);
    }
    if (git) await commit('途中の変更');
    await returned(/./);
  }],
  [`${id}: ページを読み込み直し、直して記録し、合格する`, async () => {
    await load(slot);
    await openTask(id, '要修正');
    const { path, right, git } = answers.code[id];
    await rewrite(path, () => right);
    await press('テストを実行（Ctrl+Enter）', windowOf('コードエディター'));
    await says('コードエディター', /公開テストは例です/);
    if (git) await commit('指摘を直す');
    await approve(id);
  }],
];
async function commit(message) {
  const scope = await app('Git管理');
  await press('① 変更を選ぶ（git add）', scope);
  type('変更の説明（コミットメッセージ）', message, scope);
  await press('② 変更を記録（git commit）', scope);
  await says('Git管理', /変更はありません|nothing to commit|clean|コミットする変更/);
}
const networked = (id, slot) => [[`${id}: 直す前の構成が差し戻され、直した構成で合格する`, async () => {
  await load(slot);
  await openTask(id, '未着手');
  await press('開始', windowOf('業務管理'));
  const chat = await app('社内チャット');
  if (named('説明を飛ばす', chat).length) await practise(scope => press('説明を飛ばす', scope));
  await submit('提出');
  await says('提出・レビュー', /評価 要修正/);
  await save();
  await fill('ネットワーク管理', '仮想ネットワーク構成（JSON）', () => answers.network[id], '構成を適用');
  await approve(id);
}]];

const edited = (id, title, label, first, comments, fix, { apply, publicTest, look } = {}) => [
  [`${id}: 次の業務として開き、途中までの提出が差し戻される`, async () => {
    await load('1');
    const scope = await app('業務管理');
    await press('次に取り組む業務を開く', scope);
    expectText(document.querySelector('#desktop-task-badge').textContent, id);
    await learn(id);
    await exercise(id);
    await fill(title, label, first, apply);
    if (publicTest) {
      await press('提出の前に確かめる（公開テスト）', await app('提出・レビュー'));
      await says('提出・レビュー', publicTest === '合格' ? /公開テストは合格/ : /公開テスト 要修正/);
    }
    await returned(...comments);
  }],
  [`${id}: ページを読み込み直し、保存の続きから直して合格する`, async () => {
    await load('1');
    await openTask(id, '要修正');
    const scope = await fill(title, label, fix, apply);
    await look?.(scope);
    await approve(id);
  }],
];
const change = mutate => text => { const config = JSON.parse(text); mutate(config); return JSON.stringify(config, null, 2); };
const close = id => change(({ devices }) => { devices['SEC-FW'].acl.rules.find(rule => rule.id === id).enabled = false; });

const CONFIG = '/work/site/config.txt';
const teamwork = (mode, slot, prepare, finish) => [
  [`CT-08（${mode}）: 競合の練習を終え、承認前の統合を断られ、統合前の提出が差し戻される`, async () => {
    await prepare();
    await demonstrate('CT-08');
    const write = text => practise(async scope => { type('練習用 menu.txt', text, scope); await press('練習ファイルへ書き込む', scope); });
    await rehearse('git switch -c feature/dinner');
    // 差分案 integration/training-ui.patch を当てたゲームでは、ファイルの内容が出て、書きかけの入力も残る。
    const chat = () => windowOf('社内チャット');
    const draft = () => [...chat().querySelectorAll('textarea')].find(item => squash(item.closest('label').textContent).startsWith('練習用 menu.txt'));
    const improved = named('今の内容を開く', document).length > 0;
    const showsFile = text => until(() => draft()?.value === text, () => `練習用ファイルの欄が違います: ${JSON.stringify(draft()?.value)}`);
    if (improved) {
      await showsFile('朝=パン\n昼=そば\n夜=魚\n');
      type('練習用 menu.txt', '書きかけ', chat());
      await rehearse('git status');
      await showsFile('書きかけ');
      await press('ヒント', chat());
      await pause(50);
      await showsFile('書きかけ');
      await press('今の内容を開く', chat());
      await showsFile('朝=パン\n昼=そば\n夜=魚\n');
      progress.improved = true;
    }
    await write('朝=パン\n昼=カレー\n夜=魚\n');
    await rehearse('git add .', 'git commit -m 昼を変更', 'git pull origin main', 'cat menu.txt');
    await mentor(/<<<<<<<[^]*カレー[^]*うどん[^]*>>>>>>>/);
    if (improved) await until(() => /<<<<<<<[^]*カレー[^]*うどん/.test(draft().value), () => '競合の印が、練習用ファイルの欄に出ません');
    await write('朝=パン\n昼=カレーうどん\n夜=魚\n');
    await rehearse('git add .', 'git commit', 'git push');
    await practise(scope => press('練習 PR を作成', scope));
    await mentor(/ここからは、自分の作業環境/);

    await shell('git switch -c feature/color');
    await rewrite(CONFIG, text => text.replace('color=blue', 'color=green'));
    await shell('git add -A', 'git commit -m "色を green に変更"', 'git push');
    await pull('模擬 PR を作成', /"number": 1/);
    await pull('模擬 PR を統合', /REVIEW_REQUIRED/);
    if (improved && !/承認を受けて/.test(status())) throw new Error(`統合を断られた理由が出ません: ${status()}`);
    await pull('模擬レビューを依頼', /changes_requested[^]*CHANGELOG/);
    expectText(await shell('git pull origin main'), 'CONFLICT');
    await rewrite(CONFIG, text => { expectText(text, '<<<<<<<'); return 'title=社内研修サイト\ncolor=green\nlang=ja\n'; });
    await rewrite('/work/site/CHANGELOG.md', text => text + '- color を green に変更\n');
    await shell('git add -A', 'git commit -m "レビューの指摘に対応"', 'git push');
    await returned(/まだ統合されていません/);
  }],
  [`CT-08（${mode}）: ページを読み込み直し、承認を受けて統合し、合格する`, async () => {
    await load(slot);
    await openTask('CT-08', '要修正');
    await pull('模擬レビューを依頼', /"verdict": "approved"/);
    await pull('模擬 PR を統合', /"id": "[0-9a-f]{16}"/);
    await approve('CT-08');
    await finish?.();
  }],
];

// 共通研修の後。配属、専門研修、DB エンジニアの実務を、画面の操作だけで最後まで進める。
const choose = (label, value, scope) => {
  const control = reach(one([...scope.querySelectorAll('select')].filter(item => shown(item) && squash(item.closest('label').firstChild.textContent) === label), label), label);
  control.value = value;
  if (control.value !== value) throw new Error(`「${label}」に ${value} がありません`);
  control.dispatchEvent(new Event('change', { bubbles: true }));
};
const DBE = ['01', '02', '03', '04', '05', '06', '07', '09', '10', '11', '12', '13', '14', '15'].map(number => 'DBE-' + number);
// 職種間連携。資料を受け取り、確認のやり取りをしてから、自分の職種の分を仕上げる。
const joint = (suffix, slot, work) => ['PJ-01', 'PJ-02', 'PJ-03'].flatMap(project => [[`${project}-${suffix}: 資料を受け取るまで始められず、メールで受け取ると始められる`, async () => {
  await load(slot);
  await openTask(`${project}-${suffix}`, '未着手');
  await press('開始', windowOf('業務管理'));
  if (!/成果物を受け取って/.test(status())) throw new Error('資料がないのに始められます: ' + status());
  await press(`${project} の資料をまとめて受け取る`, await app('社内メール'));
  await says('社内メール', /業務仕様書.*営業/);
  await save();
}], ...work(`${project}-${suffix}`)]);
// 継続業務。番号を書いて受け、差し戻し、直し、承認、片付けまで進める。
const ordered = (template, slot, work) => {
  const id = `${template}@37`;
  return [[`${id}: 継続業務を、番号を指定して受ける`, async () => {
    await load(slot);
    const scope = await app('業務管理');
    type('業務の番号（空欄なら自動）', '37', scope);
    await press(`${template} ${answers.titles[template]}`, scope);
    await until(() => /番号 37/.test(status()), () => '受けられません: ' + status());
    expectText(document.querySelector('#desktop-task-badge').textContent, id);
    await save();
  }], ...work(id)];
};
const closed = (template, slot) => [`${template}@37: 承認された継続業務を片付けると、一覧から消える`, async () => {
  await load(slot);
  const scope = await app('業務管理');
  reach(scope.querySelector('.orders summary'), '片付ける').click();
  await press(`${template}@37・承認済み を片付ける`, scope);
  await press(`${template}@37・承認済み の作業の記録と提出物を消す`, scope);
  await until(() => !scope.innerText.includes(`${template}@37`), () => '片付きません');
  await save();
}];
const graduation = [...programmed('CT-09'), ...reported('CT-10')];
const career = [
  ['配属: DB エンジニアを選び、専門研修に合格して、実務へ進む', async () => {
    await load('1');
    const scope = windowOf('業務管理');
    await press('次の段階へ', scope);
    await says('業務管理', /入社のときの希望: データベースエンジニア/);
    await saveTo('3');
    await chooseSlot('1');
    await press('データベースエンジニア', windowOf('業務管理'));
    await press('次の段階へ', scope);
    await save();
  }],
  ...reported('DBE-D01'),
  ...reported('DBE-S01'),
  ['DB エンジニア: 実務へ進む', async () => {
    await load('1');
    const scope = await app('業務管理');
    await press('次の段階へ', scope);
    if ([...scope.querySelectorAll('button')].some(item => item.textContent.startsWith('DBE-08'))) throw new Error('公開を保留している DBE-08 が出ています');
    await save();
  }],
  ...DBE.flatMap(id => queried(id)),
  ...joint('DB', '1', id => queried(id)),
  ...['06', '07', '13'].flatMap(number => ordered(`CONT-DBE-${number}`, '1', id => queried(id))),
  closed('CONT-DBE-06', '1'),
];

// 自主練習。業務の記録と保存データには、何も残らない。
const LAB = '練習用の端末';
async function lab(kind, key) {
  const scope = await app('業務管理');
  choose('種類', kind, scope);
  choose('業務', key, scope);
  await press('この練習を始める', scope);
}
async function labRun(...list) {
  await app('ターミナル');
  for (const line of list) { type(LAB, line, windowOf('ターミナル')); await press('コマンドを実行', windowOf('ターミナル')); }
  return windowOf('ターミナル').querySelector('pre').textContent;
}
async function write(path, text) {
  const scope = await app('ファイル管理');
  type('練習用ファイルのパス', path, scope);
  type('練習用ファイルの内容', text, await app('コードエディター'));
  await press('練習用ファイルを保存', windowOf('コードエディター'));
  if (status()) throw new Error('保存できません: ' + status());
}
const graded = async pattern => { await press('練習を提出', await app('提出・レビュー')); await says('提出・レビュー', pattern); };
const practiceStages = [
  ['自主練習: 通常の進行では、自由入力の SQL を選べず、仮想 Linux の業務に合格できる', async () => {
    await load('1');
    const scope = await app('業務管理');
    await press('自主練習を開く', scope);
    await says('業務管理', /練習を選ぶ/);
    if (named('注意を読んで、自由入力の SQL を使う', document).length || scope.querySelector('option[value="sql"]')) throw new Error('通常の進行で、自由入力の SQL を使えます');
    await lab('os', 'X-OS-08');
    await graded(/評価 要修正/);
    expectText(await labRun('systemctl status catalog'), 'catalog');
    type(LAB, 'sudo journa', windowOf('ターミナル'));
    const input = windowOf('ターミナル').querySelector('input');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    if (input.value !== 'sudo journalctl ') throw new Error('補完されません: ' + input.value);
    await labRun('sudo journalctl -u catalog', "sudo sed -i 's/^cache_mb=0/cache_mb=256/' /etc/catalog/catalog.conf", 'sudo systemctl restart catalog', 'sleep 1h', 'systemctl is-active catalog; free -m');
    await graded(/評価 合格/);
    await press('業務に戻る', await app('業務管理'));
    await openTask('DBE-15', '承認済み');
  }],
  ['自主練習: Git の業務を、端末、エディター、PR の画面で合格する', async () => {
    await load('1');
    await press('自主練習を開く', windowOf('業務管理'));
    await says('業務管理', /練習を選ぶ/);
    await lab('git', 'X-GIT-04');
    await labRun('git switch -c feature/print');
    await write('settings.txt', 'print=on\n');
    await labRun("git commit -am '印刷を有効にする'", 'git push -u origin feature/print');
    const scope = await app('Git管理');
    type('PR の題名', '印刷を有効にする', scope);
    choose('変更したブランチ', 'feature/print', scope);
    await press('PR を作る', scope);
    await press('PR 1 の差分を見る', windowOf('Git管理'));
    await says('Git管理', /print=on/);
    await press('PR 1 のレビューを頼む', windowOf('Git管理'));
    await says('Git管理', /changes_requested/);
    await press('PR 1 を統合する', windowOf('Git管理'));
    expectText(status(), 'REVIEW_REQUIRED');
    await labRun("echo 'print_limit=30' >> settings.txt", "echo '- 印刷を有効にした' >> CHANGELOG.md", "git commit -am '指摘を反映'", 'git push');
    await press('PR 1 のレビューを頼む', await app('Git管理'));
    await press('PR 1 を統合する', windowOf('Git管理'));
    await says('Git管理', /merged/);
    await graded(/評価 合格/);
  }],
  ['自主練習: 許可したときだけ、注意に同意して、自由入力の SQL で業務を解き、止まらない SQL から復帰する', async () => {
    await load('2');
    await press('自主練習を開く', windowOf('業務管理'));
    await says('業務管理', /練習を選ぶ/);
    if (windowOf('業務管理').querySelector('option[value="sql"]')) throw new Error('同意の前に、自由入力の SQL を選べます');
    // ふつうに起動したサーバーでは、技術検証モードでも、同意のボタンそのものが出ない。
    progress.sqlOpen = (await (await fetch('/lab-config.json')).json()).freeSql;
    if (!progress.sqlOpen) { if (named('注意を読んで、自由入力の SQL を使う', document).length) throw new Error('許可していないのに、自由入力の SQL を使えます'); return; }
    await press('注意を読んで、自由入力の SQL を使う', windowOf('業務管理'));
    await lab('sql', 'X-DB-01');
    const sql = text => type('提出する SQL', text, windowOf('SQL管理'));
    const look = async (name, pattern) => { await until(() => status() !== '実行しています。', () => '前の SQL が終わりません'); await press(name, windowOf('SQL管理')); await until(() => status() !== '実行しています。', () => 'SQL が終わりません'); await says('SQL管理', pattern); };
    sql("DELETE FROM loans");
    await look('変わる行を先に調べる', /WHERE/);
    await look('練習用データで実行', /変更 \d+ 行/);
    sql('SELECT count(*) AS left_rows FROM loans');
    await look('練習用データで実行', /left_rows\s*0/);
    sql("ATTACH 'x' AS y");
    await look('練習用データで実行', /使えません|許可|実行できません|できない/);
    sql('WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n) SELECT max(x) FROM n');
    await look('練習用データで実行', /時間/);
    sql('SELECT count(*) AS left_rows FROM loans');
    await look('練習用データで実行', /left_rows\s*0/);
    sql("SELECT m.month, g.name, COALESCE(SUM(l.copies), 0) AS total FROM months m CROSS JOIN genres g LEFT JOIN loans l ON l.genre_id = g.id AND substr(l.loaned_on, 1, 7) = m.month GROUP BY m.month, g.id, g.name ORDER BY m.month, g.id");
    await graded(/評価 合格/);
  }],
  ['自主練習: SQL を入力せずに、DB の構造とデータを調べ、CSV を入れて元に戻す', async () => {
    await load('1');
    await press('自主練習を開く', windowOf('業務管理'));
    await says('業務管理', /練習を選ぶ/);
    await lab('db', 'X-DB-01');
    await says('SQL管理', /データベース管理/);
    if (/提出する SQL/.test(windowOf('SQL管理').innerText) || named('練習を提出', document).length) throw new Error('SQL を入力できます');
    const look = async (name, pattern) => { await press(name, windowOf('SQL管理')); await until(() => status() !== '実行しています。', () => 'DB の操作が終わりません'); await says('SQL管理', pattern); };
    await look('表と索引の一覧', /genres/);
    type('表の名前', 'genres', windowOf('SQL管理'));
    await look('表の中身', /文学/);
    type('取り込む CSV', 'id,name\n9,音楽\n', windowOf('SQL管理'));
    await look('CSV を表に取り込む', /imported/);
    await look('表の中身', /音楽/);
    await look('最初の状態に戻す', /成功/);
    await look('表の中身', /文学/);
    if (/音楽/.test(windowOf('SQL管理').innerText)) throw new Error('最初の状態に戻りません');
  }],
  ['自主練習: 許可したときだけ、長期プロジェクトの最初の工程を開き、提出しないと次へ進めない', async () => {
    if (!progress.sqlOpen) return;
    await load('2');
    await press('自主練習を開く', windowOf('業務管理'));
    await says('業務管理', /練習を選ぶ/);
    await press('注意を読んで、自由入力の SQL を使う', windowOf('業務管理'));
    choose('種類', 'project', windowOf('業務管理'));
    await press('プロジェクトの一覧を読み込む', windowOf('業務管理'));
    await until(() => windowOf('業務管理').querySelector('option[value="LP-01"]'), () => '一覧が出ません');
    await press('この練習を始める', windowOf('業務管理'));
    await until(() => windowOf('業務管理').innerText.includes('前の工程が先'), () => '工程が出ません');
    const steps = [...windowOf('業務管理').querySelectorAll('button')].filter(item => /・(未着手|前の工程が先)$/.test(item.textContent));
    if (steps[0].disabled || !steps[1].disabled) throw new Error('工程の順番が違います');
    steps[0].click();
    await says('SQL管理', /提出する SQL/);
    await press('練習を提出', await app('提出・レビュー'));
    await says('提出・レビュー', /評価 要修正/);
  }],
  ['自主練習の後も、ゲームの記録は変わらない', async () => {
    const data = slot => new Promise((resolve, reject) => { const request = indexedDB.open('it-career-simulator', 1); request.onerror = reject; request.onsuccess = () => { const got = request.result.transaction('slots').objectStore('slots').get(slot); got.onsuccess = () => { request.result.close(); resolve(got.result); }; }; });
    const before = await data('1');
    await load('1');
    await press('自主練習を開く', windowOf('業務管理'));
    await says('業務管理', /練習を選ぶ/);
    await lab('os', 'X-OS-01');
    await labRun('ls');
    await save();
    if (await data('1') !== before) throw new Error('自主練習で、保存データが変わりました');
  }],
];

// ほかの2職種。共通研修を終えた保存（スロット3）から、正式な順番で最後の業務まで進める。
const other = (role, name, training, work, prefix, suffix) => [
  [`配属: 共通研修を終えた保存から、${name}を選ぶ`, async () => {
    await load('3');
    await chooseSlot('2');
    await press(name, windowOf('業務管理'));
    await press('次の段階へ', windowOf('業務管理'));
    await save();
  }],
  ...training,
  [`${name}: 実務へ進む`, async () => {
    await load('2');
    await press('次の段階へ', windowOf('業務管理'));
    await openTask(`${prefix}-15`, '未解放');
    await save();
  }],
  ...Array.from({ length: 15 }, (_, i) => work(`${prefix}-${String(i + 1).padStart(2, '0')}`)).flat(),
  [`${name}: 15 件の基本業務が承認され、プロ業務の段階を終える`, async () => {
    await load('2');
    await says('業務管理', /すべての基本業務が承認されました/);
  }],
  ...joint(suffix, '2', work),
];

// 分けて動かすとき、共通研修を終えた所の保存を、スロットに入れる。
const { part, save: seeded } = await (await fetch('/check/part.json')).json();
const seed = slot => ['準備: 共通研修を終えた保存データを読み込む', async () => {
  await newGame('新規ゲーム', slot);
  const scope = await app('業務管理');
  const file = scope.querySelector('input[type="file"]');
  file.closest('details').open = true;
  const list = new DataTransfer();
  list.items.add(new File([seeded], 'save.json', { type: 'application/json' }));
  file.files = list.files;
  file.dispatchEvent(new Event('change'));
  await until(() => /読み込みました/.test(status()), () => '読み込めません: ' + status());
  await saveTo(slot);
}];
const START = [
  ['CT-01: 新規ゲームから、実演、誘導練習を終え、移動し忘れた提出が差し戻される', async () => {
    await newGame('新規ゲーム', '1');
    // 通常の進行では、前の業務の承認を受けるまで始められない。
    await openTask('CT-08', '未解放');
    await says('業務管理', /先に「CT-07/);
    if (named('開始', windowOf('業務管理')).length) throw new Error('未解放の業務を始められます');
    await learn('CT-01');
    await rehearse('cd desc');
    await mentor(/見つからない/);
    await rehearse('cd desk', 'mv photo.txt ../box');
    await mentor(/mv は移動/);
    await rehearse('cp ../box/photo.txt .', 'mv letter.txt ../box', 'rm junk.tmp', 'cp ../box/plan.txt.bak plan.txt');
    await mentor(/ここからは、自分の作業環境/);
    expectText(await shell('mkdir documents/2026', 'cp inbox/report.txt inbox/minutes.txt documents/2026', 'cp inbox/budget.csv backup', 'ls documents/2026'), 'report.txt');
    await returned(/report\.txt が inbox にも残って/, /old\.tmp が残って/);
  }],
  ['CT-01: ページを読み込み直し、保存の続きから直して合格する', async () => {
    await load('1');
    await openTask('CT-01', '要修正');
    await shell('rm inbox/report.txt inbox/minutes.txt inbox/old.tmp');
    await approve('CT-01');
  }],
  ['CT-02: 実演、誘導練習を終え、余計な行・ファイル・権限の提出が差し戻される', async () => {
    await load('1');
    await demonstrate('CT-02');
    await rehearse('cat /srv/demo/web.log > error.txt');
    await mentor(/関係のない行/);
    await rehearse('grep ERROR /srv/demo/web.log > error.txt', 'cat error.txt');
    await mentor(/09:20 ERROR stop/);
    await rehearse('cp /srv/demo/conf/old/b.conf .', 'chmod 777 /srv/demo/start.sh');
    await mentor(/危険/);
    await rehearse('chmod 744 /srv/demo/start.sh', 'chmod 600 /srv/demo/night.log');
    await mentor(/ここからは、自分の作業環境/);
    expectText(await shell('grep -v INFO /srv/app/logs/app.log > errors.txt', 'cp -r /srv/app/conf review', 'chmod 777 /srv/app/scripts/backup.sh', 'ls review'), 'mail.conf');
    await returned(/ERROR を含む行/, /debug=false/, /backup\.sh の権限/);
  }],
  ['CT-02: ページを読み込み直し、保存の続きから直して合格する', async () => {
    await load('1');
    await openTask('CT-02', '要修正');
    await shell('grep ERROR /srv/app/logs/app.log > errors.txt', 'rm review/mail.conf', 'chmod 744 /srv/app/scripts/backup.sh');
    await approve('CT-02');
  }],
  ...programmed('CT-03'),
  ...programmed('CT-04'),
  ...edited('CT-05', 'ネットワーク管理', '仮想ネットワーク構成（JSON）', change(({ devices }) => { devices['PC-TRAIN'].gateway = '192.168.1.1'; }), [/不合格の項目 .*DNS/],
    change(({ devices }) => { devices['PC-TRAIN'].dnsServer = '192.168.1.53'; }), { apply: '構成を適用', look: async scope => {
      await press('仮想パケットを追跡', scope);
      await says('ネットワーク管理', /1\/\d+ PC-TRAIN/);
      type('DNS の名前', 'portal.train.local', scope);
      await press('仮想 DNS を追跡', scope);
      await says('ネットワーク管理', /192\.168\.2\.10/);
    } }),
  ['CT-06: 実演、誘導練習を終え、社員のいない部署が抜ける集計が差し戻される', async () => {
    await load('1');
    await demonstrate('CT-06');
    const choose = sql => practise(scope => press(sql, scope));
    await choose('SELECT title, price FROM books WHERE price < 3000 ORDER BY price');
    await mentor(/いっしょに練習 1 \/ 3/);
    await choose('SELECT title, price FROM books WHERE price <= 3000 ORDER BY price');
    await mentor(/いっしょに練習 2 \/ 3/);
    await choose("SELECT b.title FROM books b JOIN shelves s ON b.shelf_id = s.shelf_id WHERE s.place = '1階'");
    await mentor(/いっしょに練習 3 \/ 3/);
    await choose('SELECT s.place, COUNT(b.book_id) AS book_count FROM shelves s LEFT JOIN books b ON s.shelf_id = b.shelf_id GROUP BY s.shelf_id, s.place');
    await mentor(/ここからは、自分の作業環境/);
    await writeSql('CT-06', answers.sql['CT-06'].wrong);
    await returned(/絞り込みの日付/);
  }],
  ['CT-06: ページを読み込み直し、保存の続きから直して合格する', async () => {
    await load('1');
    await openTask('CT-06', '要修正');
    // 終わらない SQL は、途中で止まる。
    await writeSql('CT-06', { ...answers.sql['CT-06'].right, aggregate: 'WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n) SELECT x FROM n' });
    await press('実行（Ctrl+Enter）', windowOf('SQL管理'));
    await says('SQL管理', /FORBIDDEN_SQL/);
    await writeSql('CT-06', answers.sql['CT-06'].right);
    await approve('CT-06');
  }],
  ...edited('CT-07', 'ネットワーク管理', '仮想ネットワーク構成（JSON）', close('ALLOW-TELNET-23'), [/不合格の項目/, /DBポートが開放/], close('ALLOW-DB-5432'), { apply: '構成を適用' }),
  ['社内技術資料: 20 テーマを開いて例を動かし、確認問題に答え、用語集を調べる', async () => {
    await load('1');
    const scope = await app('社内技術資料');
    await press('技術資料', scope);
    const themes = [...scope.querySelectorAll('.library h3 ~ button')].map(item => squash(item.textContent));
    if (themes.length !== 20) throw new Error(`テーマが ${themes.length} 件です`);
    for (const name of themes) {
      await press(name, scope);
      const first = scope.querySelector('.trial-command');
      if (first) { reach(first, '例の命令').click(); await until(() => scope.querySelector('.trial-output pre'), () => `${name} の例が動きません`); }
      else if (named('動かす', scope).length) { await press('動かす', scope); await until(() => scope.querySelector('.library [aria-live] > *'), () => `${name} の例が動きません`); }
      await press('◀ 資料の一覧へ', scope);
    }
    await press('SQL の基本', scope);
    await press('売れていない本棚が消える', scope);
    await says('社内技術資料', /✓ その通りです/);
    await press('LEFT JOIN', scope);
    await says('社内技術資料', /使う場面/);
    await press('技術資料', scope);
    await press('CT-06 データベース基礎', scope);
    if (document.querySelector('#desktop-task-badge').textContent !== 'CT-06') throw new Error('関連する業務が開きません');
  }],
  ...teamwork('通常の進行', '1', () => load('1'), async () => {
    const scope = await app('業務管理');
    await says('業務管理', /承認済み 8 \/ 10/);
    await press('次に取り組む業務を開く', scope);
    expectText(document.querySelector('#desktop-task-badge').textContent, 'CT-09');
  }),
  ...teamwork('技術検証モード', '2', () => newGame('技術検証を開始', '2')),
  ...graduation,
];
const PROGRAMMER = [...other('programmer', 'プログラマー', [...reported('PG-D01', '2'), ...programmed('PG-S01', '2')], id => programmed(id, '2'), 'PG', 'PG'), ...['03', '09', '13'].flatMap(number => ordered(`CONT-PG-${number}`, '2', id => programmed(id, '2'))), closed('CONT-PG-03', '2')];
const NETWORK = [...other('network', 'ネットワークエンジニア', [...reported('NE-D01', '2'), ...reported('NE-S01', '2')], id => networked(id, '2'), 'NE', 'NET'), ...['05', '09', '15'].flatMap(number => ordered(`CONT-NE-${number}`, '2', id => networked(id, '2'))), closed('CONT-NE-05', '2')];
// 保存の置き場所を直接書き換える。壊れた保存と、前の版の保存を作るためだけに使う。
const stored = (mode, work) => new Promise((resolve, reject) => {
  const open = indexedDB.open('it-career-simulator', 1);
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const transaction = open.result.transaction('slots', mode);
    const request = work(transaction.objectStore('slots'));
    transaction.oncomplete = () => { open.result.close(); resolve(request.result); };
    transaction.onerror = () => reject(transaction.error);
  };
});
const SAVES = [
  ['準備: 前の公開版のセーブを、スロット1に置く', () => stored('readwrite', slots => slots.put(seeded, '1'))],
  ['前の版のセーブを開き、新しい教材に切り替えて、業務を続けられる', async () => {
    await load('1');
    const scope = await app('業務管理');
    await openTask('DBE-01', '承認済み');
    await openTask('DBE-03', '要修正');
    await press('新しい教材に切り替える', scope);
    await until(() => /切り替えました/.test(status()), () => '切り替わりません: ' + status());
    await openTask('DBE-01', '承認済み');
    await openTask('DBE-03', '未着手');
    await press('開始', windowOf('業務管理'));
    await writeSql('DBE-03', answers.sql['DBE-03'].right);
    await save();
  }],
  ['切り替え前の控えを読み込むと、元の教材と途中の作業に戻る', async () => {
    if (await stored('readonly', slots => slots.get('before:1')) === undefined) throw new Error('控えがありません');
    await load('1');
    const scope = await app('業務管理');
    reach([...scope.querySelectorAll('summary')].find(item => item.textContent === 'ほかの保存と読み込み'), 'ほかの保存').click();
    await press('スロット 1 の、切り替え前の控えを読み込む', scope);
    await until(() => /切り替え前の控えを読み込みました/.test(status()), () => '読み込めません: ' + status());
    await openTask('DBE-03', '要修正');
    await until(() => named('新しい教材に切り替える', windowOf('業務管理')).length, () => '元の教材に戻りません');
  }],
  ['壊れた保存は、消さずに知らせ、1つ前の保存から戻せる', async () => {
    await load('1');
    await save();
    const good = await stored('readonly', slots => slots.get('1'));
    await stored('readwrite', slots => slots.put(good, 'previous:1'));
    const broken = good.slice(0, 500);
    await stored('readwrite', slots => slots.put(broken, '1'));
    const scope = await app('業務管理');
    await press('読み込む', scope);
    await until(() => /壊れているか/.test(status()), () => '知らせが出ません: ' + status());
    if (await stored('readonly', slots => slots.get('1')) !== broken) throw new Error('元のデータが変わりました');
    reach([...scope.querySelectorAll('summary')].find(item => item.textContent === 'ほかの保存と読み込み'), 'ほかの保存').click();
    await press('スロット 1 の、1つ前の保存を読み込む', scope);
    await until(() => /1つ前の保存を読み込みました/.test(status()), () => '戻せません: ' + status());
    await openTask('DBE-01', '承認済み');
  }],
];
const STAGES = {
  all: [...START, ...career, ...practiceStages, ...PROGRAMMER, ...NETWORK],
  start: START,
  database: [seed('1'), ['準備: 技術検証のセーブを作る', async () => { await newGame('技術検証を開始', '2'); await save(); }], ...career, ...practiceStages],
  programmer: [seed('3'), ...PROGRAMMER],
  network: [seed('3'), ...NETWORK],
  saves: SAVES,
}[part];

const [name, stage] = STAGES[progress.at];
const began = performance.now();
running = true;
let error;
try { await stage(); } catch (caught) { error = caught.message; }
progress.results.push({ name, passed: !error, error, ms: Math.round(performance.now() - began) });
progress.at += 1;
if (!error && progress.at < STAGES.length) {
  sessionStorage.setItem(KEY, JSON.stringify(progress));
  location.reload();
} else {
  await fetch('/check/report', { method: 'POST', body: JSON.stringify({ agent: navigator.userAgent, total: STAGES.length, ...progress }) });
}
