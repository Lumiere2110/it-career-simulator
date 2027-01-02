// 自主練習。仮想 Linux、Git、DB、長期プロジェクトを、仮想PCの各アプリから使う。
// ゲームの進行とは別で、承認、成果物、保存データには何も残さない。ページを閉じると消える。
// DB は専用の Worker で動かす。自由入力の SQL は、画面側（main.mjs）の sql() が true の間だけ使える。
// ふだんは、用意したデータを決まった操作で調べることだけができる。
import { completeLine, createHistory } from '../virtual/completion.mjs';
import { createWorkspaceAdapter } from '../virtual/adapter.mjs';
import { createSqlClient } from '../virtual/browser/sql-client.mjs';
import { createJob, listJobs } from '../virtual/jobs/index.mjs';
import { linux } from '../virtual/os/kernel.mjs';
import { createRecordsAdapter } from '../virtual/projects/kit.mjs';
import { text } from '../virtual/training/evaluate.mjs';

const WASM = '/src/virtual/db/vendor/sqlite3.wasm';
const SEED = /^[\w-]{1,20}$/;
const MENU = [['os', '仮想 Linux'], ['git', 'Git と PR'], ['db', 'DB の調査（SQL の入力なし）'], ['sql', 'DB の実務（自由入力の SQL）'],
  ['work', 'DB の継続業務（自由入力の SQL）'], ['project', '長期プロジェクト（自由入力の SQL を含む）']];
const lines = value => value.split('\n').map(line => line.trim()).filter(Boolean);
const startOf = ({ starter: { editor } }) => typeof editor === 'string' ? { sql: editor } : Array.isArray(editor) ? { sql: text(editor) }
  : Object.fromEntries(Object.entries(editor ?? { sql: '' }).map(([step, sql]) => [step, text(sql)]));

export function createPracticeLab({ node, button, panel, say, draw, reveal, sql }) {
  let menu = { kind: 'os', key: '', seed: '1' };
  let job = null;      // { kind, task, cases, adapter, saved, drafts, hints, report, output, project }
  let project = null;  // { key, title, steps, seed, artifacts }
  let projects = null;
  let busy = false;
  let practice = null; // 評価する Worker
  let bench = null;    // 練習用のデータを置く Worker

  const grader = () => practice ??= createSqlClient({ workerUrl: '/src/virtual/browser/practice-worker.mjs', wasmUrl: WASM, timeout: 20_000 });
  const database = () => bench ??= createSqlClient({ workerUrl: '/src/virtual/browser/workbench-worker.mjs', wasmUrl: WASM });
  // 待っている間に別の業務へ移ったら、結果を捨てる。
  async function wait(work, done) {
    if (busy) return say('前の処理が終わるまで待ってください。');
    busy = true;
    const mine = job;
    say('実行しています。');
    let result;
    try { result = await work(); } catch (error) { result = { code: 'ERROR', message: String(error?.message ?? error) }; } finally { busy = false; }
    if (mine !== job) return;
    say(result.restarted ? '時間がかかりすぎたか、止めたため、最後に確定した状態からやり直せます。' + result.code : result.code === 'OK' || result.code === 'EVALUATED' ? '' : result.code);
    done(result);
  }

  function close() {
    practice?.close(); bench?.close();
    practice = bench = job = project = projects = null;
    busy = false;
  }
  async function open(kind, { task, cases }, step) {
    bench?.close(); bench = null;
    job = { kind, task, cases, step, hints: 0, report: null, output: '', results: null, history: createHistory() };
    if (kind === 'sql') job.drafts = startOf(task);
    else if (kind === 'db') job.drafts = {};
    else {
      job.adapter = kind === 'records' ? createRecordsAdapter({ cases }) : createWorkspaceAdapter(task, cases, { system: linux });
      job.saved = job.adapter.create();
    }
    say('');
    draw();
    reveal(['sql', 'db'].includes(kind) ? 'sql' : kind === 'records' ? 'docs' : 'terminal');
  }

  function start() {
    if (!SEED.test(menu.seed)) return say('番号は、英数字と - と _ だけの20文字までにしてください。');
    if (menu.kind === 'os' || menu.kind === 'git') return void open('workspace', createJob(menu.key, menu.seed));
    if (menu.kind === 'db') return void open('db', createJob(menu.key, menu.seed));
    if (!sql()) return;
    if (menu.kind === 'sql') return void open('sql', createJob(menu.key, menu.seed));
    if (menu.kind === 'work') {
      const number = Number(menu.key);
      return wait(() => grader().call('work', menu.seed, number), ({ data }) => { if (data) open('sql', data); });
    }
    return wait(() => grader().call('npcArtifacts', menu.key, menu.seed), ({ data }) => {
      if (!data) return;
      project = { ...projects.find(item => item.key === menu.key), seed: menu.seed, artifacts: data };
      draw();
    });
  }

  function submit(trial) {
    const mine = job;
    const finish = (report, artifact) => {
      mine.report = report;
      if (artifact) project.artifacts = [...project.artifacts.filter(item => item.id !== artifact.id), artifact];
      draw();
      reveal('review');
    };
    const submission = mine.kind === 'sql' ? (Object.keys(mine.drafts).join() === 'sql' ? mine.drafts.sql : mine.drafts) : mine.saved;
    if (mine.step && !trial) {
      return wait(() => grader().call('deliver', project.key, mine.step, project.artifacts, submission, project.seed),
        ({ code, data, subject }) => finish(data?.report ?? { passed: false, comments: [subject ?? code] }, data?.artifact));
    }
    if (mine.kind !== 'sql') return finish(mine.adapter.evaluate(mine.saved));
    return wait(() => grader().call('assess', { task: mine.task, cases: mine.cases, submission, mode: trial ? 'trial' : 'final' }),
      result => finish({ ...result, passed: result.passed === true, trial, comments: result.comments?.length || result.code === 'EVALUATED' ? result.comments : [result.code] }));
  }

  // 画面 ---------------------------------------------------------------
  const select = (parent, label, options, value, change) => {
    const control = node(node(parent, 'label', label + ' '), 'select');
    for (const [id, title] of options) node(control, 'option', title).value = id;
    control.value = value;
    control.onchange = () => change?.(control.value);
    return control;
  };
  const field = (parent, label, tag = 'input', value = '') => {
    const control = node(node(parent, 'label', label + ' '), tag);
    control.value = value;
    return control;
  };

  function drawMenu(root) {
    const area = node(root, 'section');
    node(area, 'h3', '練習を選ぶ');
    select(area, '種類', MENU.filter(([id]) => sql() || ['os', 'git', 'db'].includes(id)), menu.kind, kind => { menu = { ...menu, kind, key: '' }; project = null; draw(); });
    if (menu.kind === 'project' && !projects) {
      button(area, 'プロジェクトの一覧を読み込む', () => wait(() => grader().call('listProjects'), ({ data }) => { projects = data ?? null; draw(); }));
      return;
    }
    const options = menu.kind === 'work' ? Array.from({ length: 30 }, (_, i) => [String(i), `${i + 1} 番目`])
      : menu.kind === 'project' ? projects.map(({ key, title }) => [key, `${key} ${title}`])
        : listJobs().filter(item => item.kind === (menu.kind === 'db' ? 'sql' : menu.kind)).map(({ key, title }) => [key, `${key} ${title}`]);
    if (!options.some(([id]) => id === menu.key)) menu.key = options[0][0];
    select(area, '業務', options, menu.key, key => { menu.key = key; });
    const seed = field(area, '問題の番号', 'input', menu.seed);
    seed.maxLength = 20;
    seed.title = '番号を変えると、題材や数値の違う問題になります。同じ番号なら同じ問題です。';
    seed.oninput = () => { menu.seed = seed.value; };
    button(area, 'この練習を始める', start);
    if (!project) return;
    const steps = node(root, 'section');
    node(steps, 'h3', `${project.key} ${project.title}`);
    node(steps, 'p', project.summary);
    const has = id => project.artifacts.some(item => item.id === id);
    for (const step of project.steps) {
      const missing = step.needs.filter(id => !has(id));
      const control = button(steps, `${step.title}・${has(step.gives) ? '合格' : missing.length ? '前の工程が先' : '未着手'}`, () =>
        wait(() => grader().call('openStep', project.key, step.key, project.artifacts, project.seed), ({ data }) => { if (data) open(data.kind, data, step.key); }));
      control.disabled = missing.length > 0;
    }
  }

  function drawTask(root) {
    const { task } = job;
    node(root, 'h2', task.title);
    button(root, 'やり直す', () => open(job.kind, job, job.step));
    button(root, 'ほかの練習を選ぶ', () => { bench?.close(); bench = job = null; draw(); reveal('tasks'); });
    const docs = panel(root, 'docs');
    node(docs, 'pre', text(task.instructions));
    for (const note of task.fidelity?.notes ?? []) node(docs, 'p', '模擬: ' + note);
    const chat = panel(root, 'chat');
    for (const item of task.dialogue) node(chat, 'p', `${item.name}「${item.text}」`);
    for (const hint of task.guidance.slice(0, job.hints)) node(chat, 'p', hint);
    if (job.hints < task.guidance.length) button(chat, 'ヒントを見る', () => { job.hints += 1; draw(); });
    const review = panel(root, 'review');
    if (job.report) {
      node(review, 'p', (job.report.trial ? '試し実行 ' : '評価 ') + (job.report.passed ? '合格' : '要修正'));
      if (job.report.passed && !job.report.trial) node(review, 'p', task.review?.approved ?? '');
      for (const comment of job.report.comments ?? []) node(review, 'p', comment);
    }
    if (job.kind === 'sql') button(review, '公開ケースで試す', () => submit(true));
    if (job.kind === 'db') node(review, 'p', 'この練習は、データを調べるだけです。提出はありません。');
    else button(review, '練習を提出', () => submit(false));
    ({ sql: drawSql, db: drawSql, records: drawRecords, workspace: drawWorkspace })[job.kind](root);
  }

  // 仮想 Linux と Git
  function drawWorkspace(root) {
    const { adapter, history } = job;
    const view = adapter.inspect(job.saved);
    const operate = (name, ...args) => {
      const result = adapter[name](job.saved, ...args);
      job.saved = result.state;
      say(result.code === 'OK' ? '' : [result.code, result.subject].filter(Boolean).join('・'));
      return result;
    };
    const terminal = panel(root, 'terminal');
    const output = node(terminal, 'pre', job.output);
    output.setAttribute('aria-live', 'polite');
    const form = node(terminal, 'form');
    const input = field(form, '練習用の端末');
    input.autocomplete = 'off';
    input.maxLength = 4096;
    input.title = 'Tab で補完、↑ と ↓ で履歴。Tab で次の欄へ移るときは、先に Esc を押します。';
    node(form, 'button', 'コマンドを実行').type = 'submit';
    let leave = false;
    input.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'Escape') { leave = true; return; }
      if (event.key === 'Tab' && !event.shiftKey && !leave && input.value) {
        event.preventDefault();
        const done = completeLine(input.value, adapter.inspect(job.saved), input.selectionStart);
        input.value = done.line;
        input.setSelectionRange(done.cursor, done.cursor);
        if (done.candidates.length > 1) output.textContent = done.candidates.map(item => item.text).join('  ');
      } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault();
        input.value = event.key === 'ArrowUp' ? history.previous(input.value) : history.next(input.value);
      }
      if (event.key !== 'Shift') leave = false;
    });
    form.addEventListener('submit', event => {
      event.preventDefault();
      const line = input.value;
      history.add(line);
      const { code, data, subject } = operate('command', line);
      job.output = `${view.system ? view.system.user + '@' + view.system.hostname + ':' : ''}${view.cwd}$ ${line}\n` +
        (code === 'OK' ? [data.stdout, data.stderr].filter(Boolean).join('\n') : [code, subject].filter(Boolean).join('・'));
      draw();
    });

    const files = panel(root, 'files');
    node(files, 'p', '今の場所: ' + view.cwd);
    const path = field(files, '練習用ファイルのパス', 'input', job.path ?? '');
    const list = node(files, 'ul');
    for (const item of view.nodes.filter(one => one.type === 'file' && one.path.startsWith(view.cwd === '/' ? '/' : view.cwd + '/')).slice(0, 200)) {
      button(node(list, 'li'), item.path.slice(view.cwd === '/' ? 1 : view.cwd.length + 1), () => { path.value = item.path; load(); });
    }
    const editor = panel(root, 'editor');
    const content = field(editor, '練習用ファイルの内容', 'textarea', job.content ?? '');
    content.oninput = () => { job.content = content.value; };
    const load = () => {
      const { code, data } = adapter.readFile(job.saved, path.value);
      say(code === 'OK' ? '' : code);
      if (code !== 'OK') return;
      job.path = path.value;
      job.content = content.value = data.text;
      reveal('editor');
    };
    path.oninput = () => { job.path = path.value; };
    button(files, '練習用ファイルを開く', load);
    button(editor, '練習用ファイルを保存', () => { if (operate('writeFile', path.value, content.value).code === 'OK') draw(); });

    const git = panel(root, 'git');
    const remote = view.git?.remote;
    if (!view.git) node(git, 'p', 'この場所では、まだ Git を使っていません。端末の git init か git clone で始めます。');
    else node(git, 'p', '今のブランチ: ' + (view.git.head?.branch ?? '（ブランチの外）'));
    if (!remote) return;
    const title = field(git, 'PR の題名');
    const branches = Object.keys(remote.branches).map(name => [name, name]);
    const source = select(git, '変更したブランチ', branches, branches.find(([name]) => name !== 'main')?.[0] ?? '');
    const target = select(git, '取り込む先', branches, 'main');
    button(git, 'PR を作る', () => { operate('openPull', { title: title.value, source: source.value, target: target.value }); draw(); });
    for (const pull of remote.pulls) {
      const area = node(git, 'section');
      node(area, 'h3', `#${pull.number} ${pull.title}・${pull.status}`);
      for (const review of pull.reviews) node(area, 'p', `${review.verdict}: ${review.comments.map(item => item.comment).join(' ')}`);
      const diff = node(area, 'pre');
      button(area, `PR ${pull.number} の差分を見る`, () => {
        const { code, data } = adapter.pullDiff(job.saved, pull.number);
        diff.textContent = code === 'OK' ? (data.files ?? []).map(item => item.diff ?? item.text ?? JSON.stringify(item)).join('\n') || JSON.stringify(data, null, 2) : code;
      });
      if (pull.status !== 'open') continue;
      button(area, `PR ${pull.number} のレビューを頼む`, () => { operate('requestReview', pull.number); draw(); });
      button(area, `PR ${pull.number} を統合する`, () => { operate('mergePull', pull.number); draw(); });
      const at = field(area, '指摘するファイル');
      const line = field(area, '行');
      line.type = 'number';
      const comment = field(area, '指摘の内容');
      const waiting = job.comments ??= [];
      for (const item of waiting) node(area, 'p', `まとめて送る指摘: ${item.path ?? ''} ${item.line ?? ''} ${item.comment}`);
      button(area, '指摘を加える', () => { waiting.push({ comment: comment.value, ...(at.value && { path: at.value }), ...(line.value && { line: Number(line.value) }) }); draw(); });
      button(area, `PR ${pull.number} に修正を頼む`, () => {
        if (!waiting.length) return say('先に指摘を加えてください。');
        operate('submitReview', pull.number, waiting);
        job.comments = [];
        draw();
      });
      button(area, `PR ${pull.number} を承認する`, () => { operate('submitReview', pull.number, []); draw(); });
    }
  }

  // DB。下書きは提出用で、「練習用データ」は提出とは別の、試すための場所。
  function drawSql(root) {
    const area = panel(root, 'sql');
    const names = Object.keys(job.drafts);
    const inputs = names.map(name => {
      const input = field(area, names.length > 1 ? `提出する SQL（${name}）` : '提出する SQL', 'textarea', job.drafts[name]);
      input.maxLength = 16_000;
      input.spellcheck = false;
      input.oninput = () => { job.drafts[name] = input.value; };
      return input;
    });
    const which = names.length > 1 ? select(area, '試す文', names.map((name, i) => [String(i), name]), '0') : null;
    const current = () => inputs[Number(which?.value ?? 0)].value;
    const mine = job;
    const free = job.kind === 'sql';
    const ready = async () => {
      if (mine.opened && bench) return { code: 'OK' };
      const setup = text(mine.task.starter.setup ?? '');
      const result = await database().call('open', { practice: { title: '練習用データ', setup } });
      mine.opened = result.code === 'OK';
      return result;
    };
    const show = result => { mine.results = result; draw(); };
    const use = (method, args) => wait(async () => { const made = await ready(); return made.code === 'OK' ? database().call(method, ...args()) : made; }, show);
    if (free) {
      button(area, '練習用データで実行', () => use('execute', () => [current()]));
      button(area, '変わる行を先に調べる', () => use('preview', () => [current()]));
      button(area, '実行計画', () => use('plan', () => [current()]));
    }
    button(area, '止める', () => { if (!practice?.cancel() && !bench?.cancel()) say('実行中の SQL はありません。'); });
    const tools = node(area, 'details');
    node(tools, 'summary', 'データベース管理');
    tools.open = job.tools ?? !free;
    tools.ontoggle = () => { mine.tools = tools.open; };
    for (const [label, method] of [['表と索引の一覧', 'catalog'], ['ER 図のデータ', 'er'], ['テーブル定義書', 'definitions'], ['索引の点検', 'indexes'], ['整合性の検査', 'verify'],
      ['実行の履歴', 'history'], ['取引の状態', 'transaction'], ['控えを取る', 'backup'], ['控えの一覧', 'backups'], ['最初の状態との差', 'compare'], ['最初の状態に戻す', 'reset']]) {
      button(tools, label, () => use(method, () => []));
    }
    const backup = field(tools, '戻す控えの番号');
    backup.type = 'number';
    button(tools, '控えから戻す', () => use('restoreBackup', () => [Number(backup.value)]));
    const table = field(tools, '表の名前', 'input', job.table ?? '');
    table.oninput = () => { mine.table = table.value; };
    button(tools, '表の中身', () => use('records', () => [table.value]));
    if (free) button(tools, '検索結果を CSV にする', () => use('exportCsv', () => [current()]));
    const csv = field(tools, '取り込む CSV', 'textarea');
    button(tools, 'CSV を表に取り込む', () => use('importCsv', () => [table.value, csv.value]));
    const output = node(area, 'div');
    output.setAttribute('aria-live', 'polite');
    if (job.results) drawResult(output, job.results);
  }

  function drawResult(output, result) {
    const { code, diagnosis, results, columns, rows, ...rest } = result;
    node(output, 'p', code === 'OK' ? '成功' : diagnosis?.title ?? rest.title ?? code);
    if (code !== 'OK' && (diagnosis?.hint ?? rest.hint)) node(output, 'p', diagnosis?.hint ?? rest.hint);
    const table = item => {
      const grid = node(output, 'table');
      const head = node(grid, 'tr');
      for (const column of item.columns) node(head, 'th', column);
      for (const row of item.rows.slice(0, 200)) { const line = node(grid, 'tr'); for (const value of row) node(line, 'td', value === null ? 'NULL' : String(value)); }
      if (item.truncated || item.rows.length > 200) node(output, 'p', '結果の先頭部分を表示しています。');
    };
    for (const item of results ?? []) {
      if (item.kind === 'query' && item.columns) table(item);
      else node(output, 'p', item.code + (item.changes == null ? '' : '・変更 ' + item.changes + ' 行'));
    }
    if (columns && rows) table({ columns, rows });
    else if (!results && typeof (rest.text ?? rest.csv) === 'string') node(output, 'pre', rest.text ?? rest.csv);
    else if (!results && code === 'OK' && Object.keys(rest).length) node(output, 'pre', JSON.stringify(rest, null, 2));
  }

  // 障害報告と変更申請
  function drawRecords(root) {
    const area = panel(root, 'mail');
    const view = job.adapter.view(job.saved);
    const act = action => {
      const { code, subject, state } = job.adapter.act(job.saved, action);
      job.saved = state;
      say(code === 'OK' ? '' : ({ INVALID_ARGUMENT: '入力が足りないか、正しくありません', INCOMPLETE: '書いていない欄があります', REFUSED: '今の段階ではできません' }[code] ?? code) + (subject ? `（${subject}）` : ''));
      if (code === 'OK') draw();
    };
    node(area, 'h3', view.title);
    if (view.evidenceList) {
      for (const item of [view.symptom, view.impact].filter(Boolean)) node(area, 'p', item);
      for (const item of view.evidenceList) { node(area, 'h4', item.title); node(area, 'pre', item.text); }
      for (const item of view.findings) node(area, 'p', '事実: ' + item.text);
      const fact = field(area, '分かった事実');
      const source = select(area, '元の記録', [['', '選ばない'], ...view.evidenceList.map(item => [item.id, item.title])], '');
      button(area, '事実を残す', () => act({ type: 'incident.finding', text: fact.value, ...(source.value && { evidence: source.value }) }));
      const temporary = field(area, '暫定対応', 'input', view.temporary?.text ?? '');
      button(area, '暫定対応を記録', () => act({ type: 'incident.mitigate', text: temporary.value }));
      const cause = select(area, '原因', [['', '選んでください'], ...view.causes.map(item => [item.id, item.text])], view.cause ?? '');
      const boxes = view.evidenceList.map(item => { const box = field(area, '根拠: ' + item.title); box.type = 'checkbox'; box.checked = view.evidence.includes(item.id); return [item.id, box]; });
      button(area, '原因を決める', () => act({ type: 'incident.cause', cause: cause.value, evidence: boxes.filter(([, box]) => box.checked).map(([id]) => id) }));
      const permanent = field(area, '恒久対応', 'input', view.permanent?.text ?? '');
      const recovery = field(area, '復旧確認', 'input', view.recovery?.text ?? '');
      button(area, '解決にする', () => act({ type: 'incident.resolve', text: permanent.value, recovery: recovery.value }));
      const prevention = field(area, '再発防止', 'input', view.prevention?.text ?? '');
      button(area, '報告を閉じる', () => act({ type: 'incident.close', prevention: prevention.value }));
      if (['mitigated', 'resolved', 'closed'].includes(view.status)) button(area, '再調査に戻す', () => act({ type: 'incident.reopen' }));
      return;
    }
    node(area, 'p', { draft: '下書き', submitted: '申請済み' }[view.status] ?? view.status);
    if (view.status !== 'draft') return;
    const reason = field(area, '変更の理由', 'input', view.reason ?? '');
    const [impact, plan, rollback] = [['影響', view.impact], ['手順', view.plan], ['戻し方', view.rollback]].map(([name, value]) => field(area, `${name}（1行に1つ）`, 'textarea', value.join('\n')));
    button(area, '申請書を保存', () => act({ type: 'change.write', reason: reason.value, impact: lines(impact.value), plan: lines(plan.value), rollback: lines(rollback.value) }));
    button(area, '申請する', () => act({ type: 'change.submit' }));
  }

  return {
    close,
    render(root) {
      const area = node(root, 'section');
      node(area, 'h2', '自主練習');
      node(area, 'p', '業務の記録、承認、セーブには入りません。業務の内容は暫定です。ページを閉じるか、業務に戻ると消えます。');
      if (job) drawTask(area); else drawMenu(area);
    },
  };
}
