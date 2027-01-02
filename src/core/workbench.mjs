// ファイル管理、コードエディター、Git 管理、ターミナル。4つとも、業務の同じ仮想環境を見る。
// どこで変えても、変更は仮想環境に入り、ほかの3つの画面にすぐ反映される。
import { completeLine, createHistory } from '../virtual/completion.mjs';
import { unifiedDiff } from '../virtual/textdiff.mjs';
import { adviceFor } from '../virtual/training/advice.mjs';
import { load, show, toGuest, hostTool } from '../programmer/code/interpreter.mjs';
import { TOOLS } from '../programmer/code/tools.mjs';
import { describeError, runCase } from '../programmer/code/run.mjs';
import { createEditor } from './code-editor.mjs';

const OUTPUT = 20_000;
const quote = text => /^[\w./-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`;
const explain = (line, code) => `${line.trim().split(/\s+/)[0]}: ${adviceFor(code)}${code === 'UNSUPPORTED_COMMAND' ? '（この研修環境にないだけで、実際の Linux や Git では使えることがあります）' : ''}`;

export function createWorkbench({ node, button, panel, dispatch, attemptOf, reveal, say }) {
  const memory = new Map(); // 業務ごとの、開いているファイルや画面の出力。保存データには入れない
  const keep = id => { if (!memory.has(id)) memory.set(id, { open: [], active: null, log: '', history: createHistory(), results: null, filter: '', message: '', trace: null }); return memory.get(id); };
  let flush = () => {};

  function render({ area, task, workspace, code, chat }) {
    const own = keep(task.id);
    const state = () => attemptOf(task.id).virtualState;
    const first = workspace.inspect(workspace.create());
    const home = first.cwd;
    const git = Boolean(first.git);
    let pending = null; // まだ書き込んでいない入力 { path, text }
    let timer = 0;
    const write = (path, text) => {
      const result = dispatch('writeVirtualFile', { taskId: task.id, path, text }, false);
      if (result.code !== 'OK') say(`${path} を保存できませんでした。${adviceFor(result.code)}`);
      return result.code === 'OK';
    };
    flush = () => {
      clearTimeout(timer);
      if (!pending) return true;
      const { path, text } = pending;
      pending = null;
      return write(path, text);
    };
    const read = path => { const result = workspace.readFile(state(), path); return result.code === 'OK' ? result.data.text : null; };
    const view = () => workspace.inspect(state());
    const short = path => path.startsWith(home + '/') ? path.slice(home.length + 1) : path;

    // 画面からの操作も、同じコマンドとして動かす。
    function run(line) {
      flush();
      const result = dispatch('command', { taskId: task.id, line }, false);
      const text = result.data ? [result.data.stdout, result.data.stderr].filter(Boolean).join('\n') : explain(line, result.code);
      own.log = (own.log + `$ ${line}\n${text}${text && !text.endsWith('\n') ? '\n' : ''}`).slice(-OUTPUT);
      refresh();
      return { text, ok: result.code === 'OK' && !result.data?.exitCode };
    }

    // --- ファイル管理
    const files = panel(area, 'files');
    const search = node(node(files, 'label', 'ファイルを探す（名前と中身） '), 'input');
    search.value = own.filter;
    const tree = node(files, 'ul');
    tree.className = 'file-tree';
    const fileNote = node(files, 'p');
    fileNote.setAttribute('role', 'status');
    const make = node(files, 'form');
    const name = node(node(make, 'label', '新しいファイルの名前 '), 'input');
    name.placeholder = 'notes.txt';
    node(make, 'button', 'ファイルを作る').type = 'submit';
    make.onsubmit = event => {
      event.preventDefault();
      const path = name.value.trim();
      if (!path) return;
      const full = path.startsWith('/') ? path : `${home}/${path}`;
      if (read(full) !== null) { fileNote.textContent = '同じ名前のファイルがあります。'; return; }
      const folder = full.slice(0, full.lastIndexOf('/'));
      if (folder && folder !== home) run(`mkdir -p ${quote(folder)}`);
      if (write(full, '')) { name.value = ''; refresh(); open(full); }
    };
    search.oninput = () => { own.filter = search.value; drawTree(); };
    function drawTree() {
      const { nodes, git: repository } = view();
      const wanted = own.filter.trim().toLowerCase();
      const bad = new Set(repository?.conflicts ?? []);
      tree.replaceChildren();
      const outside = nodes.filter(item => !item.path.startsWith(home + '/') && item.type !== 'directory' && !/^\/(?:bin|usr|etc|proc|dev|lib|sbin|var|tmp)\//.test(item.path));
      const inside = nodes.filter(item => item.path.startsWith(home + '/'));
      let count = 0;
      for (const item of [...inside, ...outside].sort((a, b) => a.path < b.path ? -1 : 1)) {
        const folder = item.type === 'directory';
        if (wanted && (folder || !(short(item.path).toLowerCase().includes(wanted) || (read(item.path) ?? '').toLowerCase().includes(wanted)))) continue;
        if (count++ >= 300) break;
        const row = node(tree, 'li');
        row.style.paddingLeft = `${Math.max(0, short(item.path).split('/').length - 1) * 1.1}rem`;
        if (folder) { node(row, 'span', `📁 ${short(item.path).split('/').pop()}/`); continue; }
        const control = button(row, `📄 ${wanted || !inside.includes(item) ? short(item.path) : short(item.path).split('/').pop()}${bad.has(item.path) ? '（競合）' : ''}`, () => open(item.path));
        control.title = `${item.path} を開く`;
        control.setAttribute('aria-current', String(item.path === own.active));
      }
      if (!count) node(tree, 'li', wanted ? '見つかりません。' : 'ファイルはありません。');
    }

    // --- コードエディター
    const editing = panel(area, 'editor');
    const tabs = node(editing, 'div');
    tabs.className = 'code-tabs';
    const place = node(editing, 'div');
    const results = node(editing, 'div');
    results.setAttribute('aria-live', 'polite');
    let editor = null;
    function open(path, line) {
      flush();
      if (read(path) === null) { say(`${path} は読めません。権限か、場所を確かめてください。`); return; }
      if (!own.open.includes(path)) own.open = [...own.open, path].slice(-8);
      own.active = path;
      drawEditor();
      drawTree();
      reveal('editor');
      if (line) editor.goto(line); else editor.element.focus();
    }
    function drawTabs() {
      tabs.replaceChildren();
      for (const path of own.open) {
        const tab = button(tabs, short(path), () => { flush(); own.active = path; drawEditor(); drawTree(); });
        tab.setAttribute('aria-pressed', String(path === own.active));
        if (own.open.length > 1) button(tabs, '×', () => { flush(); own.open = own.open.filter(item => item !== path); if (own.active === path) own.active = own.open[0]; drawEditor(); drawTree(); }).setAttribute('aria-label', `${short(path)} を閉じる`);
      }
      button(tabs, 'ファイル一覧', () => reveal('files'));
    }
    function drawEditor() {
      own.open = own.open.filter(path => read(path) !== null);
      if (!own.open.includes(own.active)) own.active = own.open[0] ?? null;
      drawTabs();
      place.replaceChildren();
      editor = null;
      if (!own.active) { node(place, 'p', '「ファイル一覧」から、開くファイルを選んでください。'); return; }
      const path = own.active;
      editor = createEditor(place, { node, button, label: `${short(path)} の内容`, value: read(path), plain: !/\.m?js$/.test(path) });
      const saved = node(place, 'p', '変更は、自動で保存されます。');
      saved.className = 'code-saved';
      editor.onChange(() => {
        pending = { path, text: editor.value() };
        saved.textContent = '保存しています…';
        clearTimeout(timer);
        timer = setTimeout(() => { if (flush()) saved.textContent = '保存しました。'; drawGit(); }, 350);
      });
      editor.element.addEventListener('blur', () => { if (pending && flush()) { saved.textContent = '保存しました。'; drawGit(); } });
      editor.element.addEventListener('keydown', event => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); flush(); saved.textContent = '保存しました。'; drawGit(); }
        if (code && (event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); test(); }
      });
      button(place, '変更した所を見る', () => {
        flush();
        const before = workspace.readFile(workspace.create(), path);
        const now = read(path);
        const old = before.code === 'OK' ? before.data.text : '';
        own.message = old === now ? '最初の状態から、変更はありません。' : unifiedDiff(short(path), old, now);
        own.results = null;
        own.trace = null;
        drawResults();
      });
      if (code) {
        button(place, 'テストを実行（Ctrl+Enter）', test).className = 'study-main';
        if (!code.spec.mutants) button(place, '1行ずつ動かす', () => debug(code.spec.cases.find(item => item.public)));
      }
    }
    function test() {
      flush();
      own.message = '';
      own.trace = null;
      own.results = workspace.test(state());
      if (!own.results) own.message = 'プログラムのファイルがありません。';
      drawResults();
    }
    function debug(item) {
      flush();
      const source = workspace.source(state());
      own.results = null;
      own.message = '';
      const result = runCase(code.spec, source ?? '', item, { trace: true });
      own.trace = { item, result, at: 0 };
      drawResults();
    }
    const jump = (parent, line) => { if (line && code) button(parent, `${line} 行目を開く`, () => open(workspace.path, line)); };
    function table(parent, { columns, rows }) {
      const grid = node(parent, 'table');
      const head = node(grid, 'tr');
      for (const column of columns) node(head, 'th', column);
      for (const row of rows) { const line = node(grid, 'tr'); for (const cell of row) node(line, 'td', cell === null ? 'NULL' : String(cell)); }
    }
    function drawResults() {
      results.replaceChildren();
      if (own.message) node(results, 'pre', own.message);
      if (own.results) {
        const { details, comments } = own.results;
        const good = details.filter(item => item.passed).length;
        node(results, 'h4', details.length ? `公開テスト ${good} / ${details.length} 合格` : 'プログラムを読み取れませんでした');
        if (!details.length) {
          for (const comment of comments) { const row = node(results, 'p', comment); row.className = 'result-ng'; jump(results, Number(/^(\d+) 行目/.exec(comment)?.[1])); }
        }
        for (const item of details) {
          const box = node(results, 'div');
          box.className = item.passed ? 'result-ok' : 'result-ng';
          node(box, 'strong', `${item.passed ? '✓ 合格' : '✗ 不合格'} ${item.id}`);
          if (item.input) node(box, 'pre', `入力　 ${item.input}\n期待　 ${item.expected}${item.error ? '' : `\n実際　 ${item.actual}`}`);
          if (item.error) { node(box, 'p', describeError(item.error)); jump(box, item.error.line); }
          else if (!item.passed && item.feedback) node(box, 'p', item.feedback);
          if (item.logs?.length) node(box, 'pre', '出力（console.log）\n' + item.logs.map(log => `${log.line} 行目: ${log.text}`).join('\n'));
          const example = code.spec.cases?.find(entry => entry.id === item.id);
          if (example && !code.spec.mutants) button(box, 'この入力で1行ずつ動かす', () => debug(example));
        }
        if (details.length && good === details.length) node(results, 'p', '公開テストは例です。仕様書の条件で、まだ確かめていない値はありませんか。提出すると、非公開のテストも動きます。');
      }
      if (own.trace) drawTrace();
      if (code && !code.spec.mutants) tryOut();
    }
    function drawTrace() {
      const { item, result } = own.trace;
      const box = node(results, 'div');
      box.className = 'code-trace';
      const draw = () => {
        const at = own.trace.at;
        const now = result.trace[at];
        const after = result.trace[at + 1];
        box.replaceChildren();
        node(box, 'h4', `1行ずつ動かす（ケース ${item.id}）`);
        if (!now) { node(box, 'p', result.error ? describeError(result.error) : '動かせる行がありません。'); return; }
        const last = !after;
        node(box, 'p', `${at + 1} / ${result.trace.length} 手目　${now.line} 行目を実行`);
        node(box, 'pre', workspace.source(state())?.split('\n')[now.line - 1]?.trim() ?? '');
        if ((after ?? now).variables.length) table(box, { columns: ['変数', 'この行の後の値'], rows: (after ?? now).variables });
        const logs = result.logs.slice(0, after?.logs);
        if (logs.length) node(box, 'pre', '出力\n' + logs.map(log => log.text).join('\n'));
        if (last) node(box, 'p', result.error ? '止まりました。' + describeError(result.error) : `結果 ${result.actual}（期待 ${result.expected}）`).className = result.passed ? 'result-ok' : 'result-ng';
        const go = index => { own.trace.at = Math.max(0, Math.min(result.trace.length - 1, index)); editor?.mark(result.trace[own.trace.at].line); draw(); };
        button(box, '◀ 1行戻る', () => go(at - 1)).disabled = at === 0;
        button(box, '1行進む ▶', () => go(at + 1)).disabled = last;
        button(box, '最後へ', () => go(result.trace.length - 1)).disabled = last;
        button(box, '閉じる', () => { own.trace = null; editor?.mark(null); drawResults(); });
      };
      draw();
    }
    // 自分で決めた入力で動かす。採点には関係しない。
    function tryOut() {
      const box = node(results, 'details');
      box.open = own.tryOpen === true;
      box.ontoggle = () => { own.tryOpen = box.open; };
      node(box, 'summary', '自分で決めた入力で試す');
      const field = node(node(box, 'label', '入力（JSON の形。文字は " で囲みます） '), 'textarea');
      field.rows = 4;
      field.value = own.tryText ?? JSON.stringify(code.spec.cases.find(item => item.public).input, null, 2);
      field.oninput = () => { own.tryText = field.value; };
      const output = node(box, 'pre');
      output.setAttribute('aria-live', 'polite');
      button(box, 'この入力で動かす', () => {
        flush();
        let input;
        try { input = JSON.parse(field.value); } catch { output.textContent = '入力を読み取れません。括弧、カンマ、" の閉じ忘れを確かめてください。'; return; }
        let result;
        try {
          const program = load(workspace.source(state()) ?? '', code.spec.limits);
          const tool = code.spec.tool && TOOLS[code.spec.tool](structuredClone(input));
          result = program.call(code.spec.entry, toGuest(input), ...(tool ? [hostTool(tool.members)] : []));
        } catch (error) { output.textContent = error.line ? describeError(error) : 'この入力では動かせません。公開テストの入力と同じ形にしてください。'; return; }
        output.textContent = [...result.logs.map(log => `出力 ${log.text}`), result.code === 'OK' ? `結果 ${show(toGuest(result.value), 1)}` : describeError(result.error)].join('\n');
      });
    }

    // --- Git 管理
    const repository = panel(area, 'git');
    const gitBox = node(repository, 'div');
    const gitOutput = node(repository, 'pre');
    gitOutput.setAttribute('aria-live', 'polite');
    const gitRun = (...lines) => {
      let text = '';
      for (const line of lines) { const result = run(line); text += `$ ${line}\n${result.text || '（出力なし）'}\n`; if (!result.ok) break; }
      gitOutput.textContent = text;
    };
    let message = '';
    function drawGit() {
      gitBox.replaceChildren();
      if (!git) { node(gitBox, 'p', 'この業務のフォルダーは、Git で管理していません。'); return; }
      const now = view().git;
      const status = workspace.command(state(), `git -C ${quote(now.root)} status --short`);
      const plain = status.code === 'OK' && !status.data.exitCode ? status : workspace.command(state(), 'git status');
      node(gitBox, 'p', `今のブランチ: ${now.head.branch ?? '（ブランチの外）'}${now.merging ? '　マージの途中です' : ''}`);
      if (now.conflicts.length) node(gitBox, 'p', '競合しているファイル: ' + now.conflicts.map(short).join('、') + '。エディターで <<<<<<< の印を探し、両方の変更が生きるように直してください。').className = 'result-ng';
      node(gitBox, 'pre', plain.data?.stdout || '変更はありません。');
      button(gitBox, '変更の中身を見る', () => gitRun('git diff'));
      button(gitBox, '履歴を見る', () => gitRun('git log --oneline'));
      button(gitBox, '作業ツリーを確認', () => gitRun('git status'));
      const form = node(gitBox, 'form');
      const field = node(node(form, 'label', '変更の説明（コミットメッセージ） '), 'input');
      field.maxLength = 200;
      field.value = message;
      field.placeholder = '例: 手数料を切り捨てに直す';
      field.oninput = () => { message = field.value; };
      button(form, '① 変更を選ぶ（git add）', () => gitRun('git add .')).type = 'button';
      node(form, 'button', '② 変更を記録（git commit）').type = 'submit';
      form.onsubmit = event => {
        event.preventDefault();
        if (!field.value.trim()) { gitOutput.textContent = '何を変えたかを、短く書いてください。後で履歴を読む人のための説明です。'; return; }
        const text = field.value.trim();
        message = '';
        gitRun(`git commit -m ${quote(text)}`);
      };
      if (now.remote && task.id !== 'CT-08') button(gitBox, '③ チームの置き場所へ送る（git push・任意）', () => gitRun('git push'));
    }

    // --- ターミナル
    const terminal = panel(area, 'terminal');
    const screen = node(terminal, 'pre');
    screen.setAttribute('aria-live', 'polite');
    screen.className = 'terminal-log';
    const form = node(terminal, 'form');
    const label = node(form, 'label');
    const prompt = node(label, 'span');
    const input = node(label, 'input');
    input.setAttribute('aria-label', '仮想端末');
    Object.assign(input, { autocomplete: 'off', spellcheck: false, maxLength: 1024, placeholder: 'help', title: 'Tab で補完、↑ と ↓ で履歴。Tab で次の欄へ移るときは、先に Esc を押します。' });
    node(form, 'button', '実行').type = 'submit';
    button(terminal, '使えるコマンドを見る', () => run('help'));
    button(terminal, '画面を消す', () => { own.log = ''; refresh(); });
    let leave = false;
    input.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'Escape') { leave = true; return; }
      if (event.key === 'Tab' && !event.shiftKey && !leave && input.value) {
        event.preventDefault();
        const done = completeLine(input.value, view(), input.selectionStart);
        input.value = done.line;
        input.setSelectionRange(done.cursor, done.cursor);
        if (done.candidates.length > 1) { screen.textContent = own.log + done.candidates.map(item => item.text).join('  '); screen.scrollTop = screen.scrollHeight; }
      } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault();
        input.value = event.key === 'ArrowUp' ? own.history.previous(input.value) : own.history.next(input.value);
      }
      if (event.key !== 'Shift') leave = false;
    });
    form.onsubmit = event => {
      event.preventDefault();
      if (!input.value.trim()) return;
      own.history.add(input.value);
      const line = input.value;
      input.value = '';
      run(line);
      input.focus();
    };

    // 仮想環境が変わった後に、4つの画面をそろえる。書いている途中の欄は、中身が違うときだけ直す。
    function refresh() {
      const { cwd } = view();
      prompt.textContent = `${cwd} $ `;
      screen.textContent = own.log || '$ にコマンドを入力して、Enter で実行します。help で一覧が出ます。';
      screen.scrollTop = screen.scrollHeight;
      if (editor && own.active && read(own.active) !== null) { if (read(own.active) !== editor.value()) editor.set(read(own.active)); } else drawEditor();
      drawTree();
      drawGit();
    }
    if (!own.open.length) {
      const main = code ? workspace.path : first.nodes.find(item => item.type === 'file' && item.path.startsWith(home + '/'))?.path;
      if (main && read(main) !== null) { own.open = [main]; own.active = main; }
    }
    drawEditor();
    drawResults();
    refresh();
    void chat;
  }

  return {
    render,
    flush: () => flush(),
    release() { flush = () => {}; },
    forget: id => { if (id) memory.delete(id); else memory.clear(); },
  };
}
