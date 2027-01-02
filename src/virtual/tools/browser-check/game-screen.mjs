// ゲーム本体のページの中で、ボタンと入力欄だけを使って共通研修を進める。ゲームの内部の関数や状態は使わない。
// 部品は、画面の中にあり、ほかの窓に隠れていないときだけ押せる（利用者と同じ条件）。
// 段階ごとにページを読み込み直し、保存したデータの続きから進める。
const KEY = 'game-check';
const progress = JSON.parse(sessionStorage.getItem(KEY) ?? '{"at":0,"results":[],"problems":[]}');
addEventListener('error', event => progress.problems.push(event.message));
addEventListener('unhandledrejection', event => progress.problems.push(String(event.reason)));
addEventListener('securitypolicyviolation', event => progress.problems.push(`CSP ${event.violatedDirective} ${event.blockedURI}`));

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(test, what) {
  const limit = performance.now() + 15_000;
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
async function run(line) {
  const terminal = windowOf('ターミナル');
  type('仮想端末', line, terminal);
  await press('実行', terminal);
  return terminal.querySelector('pre').textContent;
}
async function shell(...list) {
  await app('ターミナル');
  let output;
  for (const line of list) output = await run(line);
  return output;
}
const files = async path => { const scope = await app('ファイル管理'); type('仮想ファイルのパス', path, scope); await press('ファイルを開く', scope); };
const status = () => document.querySelector('#status').textContent;
async function rewrite(path, change) {
  await files(path);
  if (status() !== 'OK') throw new Error(`${path} を開けません: ${status()}`);
  await press('コードエディターで開く', windowOf('ファイル管理'));
  const editor = windowOf('コードエディター');
  const before = editor.querySelector('textarea').value;
  const after = change(before);
  if (after === before) throw new Error(`${path} に直す所がありません: ${before}`);
  type('仮想ファイルの内容', after, editor);
  await press('ファイルへ書き込む', editor);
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
  await press('PC画面へ');
  await press('次の段階へ', windowOf('業務管理'));
}
async function load(slot) {
  const select = await until(() => document.querySelector('#title-game select'), () => 'タイトル画面が出ません');
  reach(select, 'セーブスロット').value = slot;
  select.dispatchEvent(new Event('change'));
  await press('読み込む');
  await until(() => status() === '読み込みました。', () => `読み込めません: ${status()}`);
}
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
async function demonstrate(id, count) {
  const scope = await openTask(id, '未着手');
  await press('開始', scope);
  await app('社内チャット');
  await mentor(new RegExp(`実演 \\d/${count}`));
  for (let i = 0; i < count; i += 1) await practise(chat => press('次の実演', chat));
  await mentor(/誘導練習/);
}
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
const edited = (id, title, label, first, comments, fix, { apply, publicTest, look } = {}) => [
  [`${id}: 次の業務として開き、途中までの提出が差し戻される`, async () => {
    await load('1');
    const scope = await app('業務管理');
    await press('次に取り組む業務を開く', scope);
    expectText(document.querySelector('#desktop-task-badge').textContent, id);
    await press('開始', scope);
    await fill(title, label, first, apply);
    if (publicTest) {
      await press('公開テスト', await app('提出・レビュー'));
      expectText(status(), `公開テスト ${publicTest}`);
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
const SQL = {
  filter: "SELECT name, hired_on FROM employees WHERE hired_on >= '2026-01-01' ORDER BY hired_on",
  join: 'SELECT e.name, d.name AS department FROM employees e JOIN departments d ON d.department_id = e.department_id',
  aggregate: 'SELECT d.name AS department, count(e.employee_id) AS member_count FROM departments d LEFT JOIN employees e ON e.department_id = d.department_id GROUP BY d.department_id, d.name',
};

const CONFIG = '/work/site/config.txt';
const teamwork = (mode, slot, prepare, finish) => [
  [`CT-08（${mode}）: 競合の練習を終え、承認前の統合を断られ、統合前の提出が差し戻される`, async () => {
    await prepare();
    await demonstrate('CT-08', 11);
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
      await press('誘導ヒント', chat());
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
    await mentor(/自主作業/);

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
const STAGES = [
  ['CT-01: 新規ゲームから、実演、誘導練習を終え、移動し忘れた提出が差し戻される', async () => {
    await newGame('新規ゲーム', '1');
    // 通常の進行では、前の業務の承認を受けるまで始められない。
    await openTask('CT-08', '未解放');
    await says('業務管理', /先に「CT-07/);
    if (named('開始', windowOf('業務管理')).length) throw new Error('未解放の業務を始められます');
    await demonstrate('CT-01', 6);
    await rehearse('cd desc');
    await mentor(/見つからない/);
    await rehearse('cd desk', 'mv photo.txt ../box');
    await mentor(/mv は移動/);
    await rehearse('cp ../box/photo.txt .', 'mv letter.txt ../box', 'rm junk.tmp', 'cp ../box/plan.txt.bak plan.txt');
    await mentor(/自主作業/);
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
    await demonstrate('CT-02', 5);
    await rehearse('cat /srv/demo/web.log > error.txt');
    await mentor(/関係のない行/);
    await rehearse('grep ERROR /srv/demo/web.log > error.txt', 'cat error.txt');
    await mentor(/09:20 ERROR stop/);
    await rehearse('cp /srv/demo/conf/old/b.conf .', 'chmod 777 /srv/demo/start.sh');
    await mentor(/危険/);
    await rehearse('chmod 744 /srv/demo/start.sh', 'chmod 600 /srv/demo/night.log');
    await mentor(/自主作業/);
    expectText(await shell('grep -v INFO /srv/app/logs/app.log > errors.txt', 'cp -r /srv/app/conf review', 'chmod 777 /srv/app/scripts/backup.sh', 'ls review'), 'mail.conf');
    await returned(/ERROR を含む行/, /debug=false/, /backup\.sh の権限/);
  }],
  ['CT-02: ページを読み込み直し、保存の続きから直して合格する', async () => {
    await load('1');
    await openTask('CT-02', '要修正');
    await shell('grep ERROR /srv/app/logs/app.log > errors.txt', 'rm review/mail.conf', 'chmod 744 /srv/app/scripts/backup.sh');
    await approve('CT-02');
  }],
  ...edited('CT-03', 'コードエディター', '作業領域', text => text, [/公開テストの不合格ケース case-1/], text => text.replace('keep-name', 'trim-name'), { publicTest: '要修正' }),
  // 文字としての並べ替えは、1桁の数だけの公開ケースでは合ってしまう。
  ...edited('CT-04', 'コードエディター', '作業領域', text => text, [/非公開ケースにも不合格/], text => text.replace('sort-text', 'sort-numeric'), { publicTest: '合格' }),
  ...edited('CT-05', 'ネットワーク管理', '仮想ネットワーク構成（JSON）', change(({ devices }) => { devices['PC-TRAIN'].gateway = '192.168.1.1'; }), [/公開テストの不合格ケース dns/],
    change(({ devices }) => { devices['PC-TRAIN'].dnsServer = '192.168.1.53'; }), { apply: '構成を適用', look: async scope => {
      await press('仮想パケットを追跡', scope);
      await says('ネットワーク管理', /1\/\d+ PC-TRAIN/);
      type('DNS の名前', 'portal.train.local', scope);
      await press('仮想 DNS を追跡', scope);
      await says('ネットワーク管理', /192\.168\.2\.10/);
    } }),
  ['CT-06: 実演、誘導練習を終え、社員のいない部署が抜ける集計が差し戻される', async () => {
    await load('1');
    await demonstrate('CT-06', 6);
    const choose = sql => practise(scope => press(sql, scope));
    await choose('SELECT title, price FROM books WHERE price < 3000 ORDER BY price');
    await mentor(/誘導練習 1\/3/);
    await choose('SELECT title, price FROM books WHERE price <= 3000 ORDER BY price');
    await mentor(/誘導練習 2\/3/);
    await choose("SELECT b.title FROM books b JOIN shelves s ON b.shelf_id = s.shelf_id WHERE s.place = '1階'");
    await mentor(/誘導練習 3\/3/);
    await choose('SELECT s.place, COUNT(b.book_id) AS book_count FROM shelves s LEFT JOIN books b ON s.shelf_id = b.shelf_id GROUP BY s.shelf_id, s.place');
    await mentor(/自主作業/);
    await fill('SQL管理', '作業領域', () => JSON.stringify({ ...SQL, aggregate: SQL.aggregate.replace('LEFT JOIN', 'JOIN') }, null, 2));
    // 今のゲームは、用意した形の検索だけを動かす。結果の誤りではなく、形の違いとして断られる。
    // 差分案 integration/free-query.patch を当てたゲームは、結果で判定し、違う所を言葉で伝える。
    await returned(/UNSUPPORTED_QUERY_FORM|社員のいない部署も、0 人/, /公開テストの不合格ケース aggregate/);
    progress.freeQuery = !/UNSUPPORTED_QUERY_FORM/.test((await app('提出・レビュー')).innerText);
  }],
  ['CT-06: ページを読み込み直し、保存の続きから直して合格する', async () => {
    await load('1');
    await openTask('CT-06', '要修正');
    const answer = aggregate => fill('SQL管理', '作業領域', text => JSON.stringify({ ...JSON.parse(text), aggregate }, null, 2));
    if (progress.freeQuery) {
      await answer('WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n) SELECT x FROM n');
      await press('公開テスト', await app('提出・レビュー'));
      expectText(status(), 'UNSUPPORTED_QUERY_FORM');
    }
    await answer(progress.freeQuery ? SQL.aggregate.replace('GROUP BY d.department_id, d.name', 'GROUP BY d.department_id') : SQL.aggregate);
    await approve('CT-06');
  }],
  ...edited('CT-07', 'ネットワーク管理', '仮想ネットワーク構成（JSON）', close('ALLOW-TELNET-23'), [/公開テストの不合格ケース db/, /DBポートが開放/], close('ALLOW-DB-5432'), { apply: '構成を適用' }),
  ...teamwork('通常の進行', '1', () => load('1'), async () => {
    const scope = await app('業務管理');
    await says('業務管理', /承認済み 8 \/ 10/);
    await press('次に取り組む業務を開く', scope);
    expectText(document.querySelector('#desktop-task-badge').textContent, 'CT-09');
  }),
  ...teamwork('技術検証モード', '2', () => newGame('技術検証を開始', '2')),
];

const [name, stage] = STAGES[progress.at];
const began = performance.now();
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
