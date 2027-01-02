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

// 共通研修の後。配属、専門研修、DB エンジニアの実務を、画面の操作だけで最後まで進める。
const operation = name => text => JSON.stringify({ ...JSON.parse(text), operation: name });
const choose = (label, value, scope) => {
  const control = reach(one([...scope.querySelectorAll('select')].filter(item => shown(item) && squash(item.closest('label').firstChild.textContent) === label), label), label);
  control.value = value;
  if (control.value !== value) throw new Error(`「${label}」に ${value} がありません`);
  control.dispatchEvent(new Event('change', { bubbles: true }));
};
const PLANS = {
  'DBE-01': [{ 注文の対象: 'active', 明細がない注文: 'include', 注文件数の数え方: 'orders' }, { 注文件数の数え方: 'rows' }],
  'DBE-05': [{ 会員のメールアドレス: 'unique', 本の在庫数: 'nonnegative', '貸出中の会員・本の削除': 'restrict', 返却日: 'ordered' }, { 本の在庫数: 'positive' }],
  'DBE-07': [{ 対象注文: 'open', 割引額の計算: 'subtotal', 変更手順: 'verify' }, { 変更手順: 'rollback' }],
};
const plansOf = id => PLANS[id] ?? [{ 実行案: '1' }, { 実行案: '0' }];
const plan = async values => { const scope = await app('SQL管理'); for (const [label, value] of Object.entries(values)) choose(label, value, scope); return scope; };
const DBE = ['01', '02', '03', '04', '05', '06', '07', '09', '10', '11', '12', '13', '14', '15'].map(number => 'DBE-' + number);
const career = [
  ...edited('CT-09', 'コードエディター', '作業領域', text => text, [/設定項目を確認/], operation('assert-boundaries')),
  ...edited('CT-10', 'コードエディター', '作業領域', text => text, [/設定項目を確認/], operation('report-summary')),
  ['配属: DB エンジニアを選び、専門研修に合格して、実務へ進む', async () => {
    await load('1');
    const scope = windowOf('業務管理');
    await press('次の段階へ', scope);
    await press('データベースエンジニア', scope);
    await press('次の段階へ', scope);
    await openTask('DBE-S01', '未着手');
    await press('開始', scope);
    await fill('コードエディター', '作業領域', operation('report-summary'));
    await submit('提出');
    await says('提出・レビュー', /評価 合格/);
    await press('次の段階へ', await app('業務管理'));
    if ([...scope.querySelectorAll('button')].some(item => item.textContent.startsWith('DBE-08'))) throw new Error('公開を保留している DBE-08 が出ています');
    await save();
  }],
  ...DBE.flatMap((id, index) => [[`${id}: 誤った計画が差し戻される`, async () => {
    const [right, wrong] = plansOf(id);
    await load('1');
    // DBE-11 と 13 は枝分かれなので、次の業務を止めない。
    const next = DBE.slice(index + 1).find(item => !['DBE-11', 'DBE-13'].includes(item));
    if (next && !['DBE-11', 'DBE-13'].includes(id)) await openTask(next, '未解放');
    await openTask(id, '未着手');
    await press('開始', windowOf('業務管理'));
    await press('選択したSQLを実行', await plan({ ...right, ...wrong }));
    await says('SQL管理', /SQL 実行結果 /);
    await submit('提出');
    await says('提出・レビュー', /評価 要修正/);
    await save();
  }], [`${id}: ページを読み込み直し、正しい計画で合格する`, async () => {
    await load('1');
    await openTask(id, '要修正');
    await plan(plansOf(id)[0]);
    await approve(id);
  }]]),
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
  ...career,
  ...practiceStages,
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
