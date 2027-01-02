import { completeLine, createHistory } from './src/virtual/completion.mjs';
import { addAdvancedDbe, advancedDbeIds } from './src/core/advanced-dbe.mjs';
import { addProgrammerRevision, addTrialCurriculum } from './src/core/trial-curriculum.mjs';
import { createOfficeShell } from './src/ui/career-shell.mjs';
import { addNetworkCareer } from './src/core/network-career.mjs';
import { createWasmEngine } from './src/virtual/db/engine-wasm.mjs';
import { dbeIds, planFields, plannedSql } from './src/core/dbe-plans.mjs';
import { createIntegratedPack, integratedIds } from './src/core/virtual-pack.mjs';
import { createSqlJsEngine } from './src/virtual/db/engine-sqljs.mjs';
import { unifiedDiff } from './src/virtual/textdiff.mjs';
import { available, checkWorkspace, createGame, curriculumFor, dispatch, missingPrerequisites, phaseProgress, restore, scopedTasks, serialize } from './src/core/game.mjs';

const root = document.querySelector('#app');
const status = document.querySelector('#status');
const stages = { onboarding: '入社', common: '共通研修', placement: '配属', specialty: '専門研修', work: '実務' };
let catalog;
let pack;
let state;
let selectedTask;
let practiceFeedback;
let lab;
let freeSqlOffered = false; // サーバーが許しているか
let freeSql = false;        // 注意に同意したか
// 練習用ファイルの、まだ書き込んでいない入力。{ taskId, state, text }。別のゲームの入力が残らないよう、state で照合する。
let practiceDraft;
let selectedSlot = '1';
const shell = createOfficeShell({
  root, getContext: () => ({
    task: pack?.tasks.find(task => task.id === selectedTask), phase: stages[state?.phase],
  }),
});

function panel(parent, id) {
  const container = node(parent, 'section');
  container.className = 'career-panel';
  container.dataset.workApp = id;
  return container;
}
const statusNames = {
  working: '作業中', paused: '中断', submitted: '提出済み', revision: '要修正', approved: '承認済み',
};

function node(parent, tag, text) {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = text;
  parent.append(result);
  return result;
}

// 模擬 PR の操作が断られたときに、次にすることを伝える。
const pullMessages = {
  REVIEW_REQUIRED: 'まだ統合できません。先にレビューを依頼し、承認を受けてください。承認の後に push した変更も、もう一度レビューが必要です。',
  MERGE_CONFLICT: 'main と同じ行を変えているため、統合できません。main を自分のブランチに取り込み、競合を直して push してください。',
  NOTHING_TO_MERGE: 'main との違いがありません。コミットと push を済ませたか確かめてください。',
  REVISION_NOT_FOUND: 'ブランチがリモートにありません。ブランチの名前と、push を済ませたかを確かめてください。',
  ALREADY_EXISTS: '同じブランチの PR が、すでに開いています。新しく作らず、その PR を使ってください。',
  NOT_FOUND: 'その番号の PR はありません。PR 番号を確かめてください。',
  REFUSED: 'この PR は、すでに統合されています。',
};

function button(parent, text, handler) {
  const control = node(parent, 'button', text);
  control.addEventListener('click', handler);
  return control;
}

function update(type, extra = {}, redraw = true) {
  const result = dispatch(state, { type, expectedRevision: state.revision, ...extra }, pack);
  if (practiceDraft?.state === state) practiceDraft.state = result.state;
  state = result.state;
  status.textContent = result.code === 'OK' ? '' : {
    PROJECT_INPUT_REQUIRED: 'メールを開き、ほかの職種の担当者から成果物を受け取ってください。',
  }[result.code] ?? result.code;
  if (redraw) render();
  return result;
}

// 自主練習は、開いたときだけ読み込む。読み込めなくても、業務は続けられる。
async function openLab() {
  const before = state;
  try {
    const { createPracticeLab } = await import('/src/core/practice-lab.mjs');
    const config = await fetch('/lab-config.json').then(response => response.ok ? response.json() : null).catch(() => null);
    if (state !== before || lab) return;
    freeSqlOffered = config?.freeSql === true;
    lab = createPracticeLab({
      node, button, panel, draw: render, reveal: id => shell.reveal(id),
      say: text => { status.textContent = text; }, sql: () => state.mode === 'technical' && freeSqlOffered && freeSql,
    });
    selectedTask = undefined;
    status.textContent = '';
    render();
  } catch (error) { status.textContent = '自主練習を開けませんでした。' + error.message; }
}
function closeLab() {
  lab?.close();
  lab = undefined;
  freeSql = false;
}

const store = new Promise((resolve, reject) => {
  const request = indexedDB.open('it-career-simulator', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('slots');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

const histories = new Map();

async function slot(mode, value) {
  const db = await store;
  const key = selectedSlot;
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('slots', mode);
    const records = transaction.objectStore('slots');
    const layoutKey = 'career-layout:' + key;
    const read = mode === 'readonly';
    const request = read ? records.get(key) : records.put(value, key);
    const metadata = read ? records.get(layoutKey) : records.put(shell.layout(), layoutKey);
    transaction.oncomplete = () => resolve(read ? { data: request.result, layout: metadata.result } : undefined);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

function withSave(operation) {
  return async () => {
    try { await operation(); } catch (error) { status.textContent = '保存操作に失敗しました。' + error.message; }
  };
}

function renderPractice(area, task, attempt) {
  const lesson = pack.practice.get(task.id);
  if (!lesson) return;
  const section = node(area, 'section');
  const rehearsal = attempt.practice ?? lesson.create();
  const view = lesson.view(rehearsal);
  const title = { demo: '実演', guided: '誘導練習', solo: '自主作業' }[view.stage] ?? view.stage;
  node(section, 'h3', title + (view.steps ? ' ' + view.step + '/' + view.steps : ''));
  if (practiceFeedback?.taskId === task.id && practiceFeedback.state === state) {
    for (const event of practiceFeedback.events) {
      if (event.type === 'say') node(section, 'p', event.text);
      if (event.type === 'demo') node(section, 'pre', [event.line, event.shown && JSON.stringify(event.shown),
        typeof event.output === 'string' ? event.output : JSON.stringify(event.output)].filter(Boolean).join('\n'));
    }
    if (practiceFeedback.output) node(section, 'pre', practiceFeedback.output);
  }
  if (view.stage === 'solo') {
    node(section, 'p', 'この下の作業領域で課題を解き、提出してください。');
    return;
  }
  if (view.prompt) node(section, 'p', view.prompt);
  const apply = async action => {
    const before = state;
    const current = selectedTask;
    const result = await lesson.act(rehearsal, action);
    if (state !== before || selectedTask !== current) return;
    if (result.state !== rehearsal) {
      const updated = update('updatePractice', { taskId: task.id, practice: result.state }, false);
      if (updated.code !== 'OK') return;
    }
    // 書き込んだ後と、練習を最初に戻した後は、ファイルの内容を出し直す。
    if (result.code === 'OK' && (['skip', 'restart'].includes(action.type) || action.name === 'writeFile')) practiceDraft = undefined;
    practiceFeedback = { taskId: task.id, state, events: result.events ?? [],
      output: (result.data?.stdout ?? '').slice(0, 4096) };
    status.textContent = result.code === 'OK' ? '' : result.code;
    render();
  };
  button(section, 'この段階をスキップ', () => apply({ type: 'skip' }));
  if (view.stage === 'demo') {
    button(section, '次の実演', () => apply({ type: 'next' }));
    return;
  }
  button(section, '誘導ヒント', () => apply({ type: 'hint' }));
  button(section, '練習を初期化', () => apply({ type: 'restart' }));
  const operate = (name, ...args) => apply({ type: 'operate', name, args });
  const choices = lesson.options(rehearsal);
  if (choices.length) {
    for (const choice of choices) {
      button(section, choice, () => operate('answer', lesson.stepId(rehearsal), choice));
    }
    return;
  }
  const form = node(section, 'form');
  const input = node(node(form, 'label', '練習用仮想端末 '), 'input');
  node(form, 'button', '練習コマンドを実行').type = 'submit';
  form.onsubmit = event => { event.preventDefault(); operate('command', input.value); };
  if (task.id === 'CT-08') {
    const text = node(node(section, 'label', '練習用 menu.txt '), 'textarea');
    const draft = () => practiceDraft?.taskId === task.id && practiceDraft.state === state;
    // 中身を読むだけなので、act が返す状態は使わない。練習は進まない。
    const open = async () => {
      const result = await lesson.act(rehearsal, { type: 'operate', name: 'command', args: ['cat menu.txt'] });
      if (!text.isConnected || draft()) return;
      text.value = result.code === 'OK' ? result.data.stdout : '';
      text.placeholder = result.code === 'OK' ? '' : '今いる場所に menu.txt がありません。';
    };
    text.oninput = () => { practiceDraft = { taskId: task.id, state, text: text.value }; };
    if (draft()) text.value = practiceDraft.text; else open();
    button(section, '今の内容を開く', () => { practiceDraft = undefined; open(); });
    button(section, '練習ファイルへ書き込む', () => operate('writeFile', 'menu.txt', text.value));
    button(section, '練習 PR を作成', () => operate('openPull', { title: '夕食メニュー', source: 'feature/dinner', target: 'main' }));
  }
}

function render() {
  shell.beforeRender();
  try { renderWorkspace(); } finally { shell.afterRender(); }
}

function renderWorkspace() {
  root.replaceChildren();
  const saves = node(root, 'section');
  const label = node(saves, 'label', 'セーブスロット ');
  const slots = node(label, 'select');
  for (const id of ['1', '2', '3']) node(slots, 'option', id).value = id;
  slots.value = selectedSlot;
  slots.onchange = () => { selectedSlot = slots.value; };
  button(saves, '新規ゲーム', () => {
    closeLab(); state = createGame({ mode: 'player', pack: catalog }); pack = curriculumFor(state, catalog); selectedTask = undefined; shell.start(); render();
  });
  button(saves, '技術検証を開始', () => {
    closeLab(); state = createGame({ mode: 'technical', pack: catalog }); pack = curriculumFor(state, catalog); selectedTask = undefined; shell.start(); render();
  });
  button(saves, '読み込む', withSave(async () => {
    const { data, layout } = await slot('readonly');
    if (data === undefined) { status.textContent = '空のスロットです。'; return; }
    state = restore(data, catalog);
    closeLab();
    pack = curriculumFor(state, catalog);
    shell.load(layout);
    selectedTask = undefined;
    status.textContent = '読み込みました。';
    render();
  }));
  if (!state) return;
  button(saves, '保存する', withSave(async () => {
    await slot('readwrite', serialize(state)); status.textContent = '保存しました。';
  }));
  if (lab) {
    const area = node(root, 'section');
    button(area, '業務に戻る', () => { closeLab(); status.textContent = ''; render(); });
    if (state.mode === 'technical' && freeSqlOffered && !freeSql) {
      node(area, 'p', '自由入力の SQL は、安全性の確認が終わっていない試験用の機能です。Worker は完全な隔離ではなく、重い SQL でページが止まることがあります。始める前に、ゲームを保存してください。');
      button(area, '注意を読んで、自由入力の SQL を使う', () => { freeSql = true; render(); });
    }
    lab.render(root);
    return;
  }
  const flow = node(root, 'section');
  node(flow, 'h2', stages[state.phase]);
  if (state.phase === 'work' || state.mode === 'technical') button(flow, '自主練習を開く', openLab);
  if (state.mode === 'technical') {
    node(flow, 'p', '技術検証モード。個別業務の前提条件を省略できます。段階を進むには研修の承認が必要です。');
  }
  const progress = phaseProgress(state, pack);
  if (state.phase === 'onboarding') {
    node(flow, 'p', '上司「ようこそ。まず共通研修へ進みましょう。最初のファイル整理は、実演を見ながら進めます。」');
  }
  if (state.phase === 'placement') {
    node(flow, 'p', '専門研修と実務で担当する職種を選んでください。');
    for (const role of pack.roles) {
      const choice = button(flow, role.name, () => update('selectRole', { role: role.id }));
      choice.setAttribute('aria-pressed', String(state.role === role.id));
    }
  }
  const roleName = pack.roles.find(role => role.id === state.role)?.name;
  if (roleName) node(flow, 'p', roleName);
  if (state.phase !== 'work') {
    if (progress.total) {
      node(flow, 'p', '承認済み ' + (progress.total - progress.pending.length) + ' / ' + progress.total);
      const next = progress.pending.find(item => available(state, item, pack));
      if (next && next.id !== selectedTask) {
        button(flow, '次に取り組む業務を開く', () => { selectedTask = next.id; render(); });
      }
    }
    const advance = button(flow, '次の段階へ', () => {
      selectedTask = undefined; update('advance');
    });
    advance.disabled = !progress.canAdvance;
  }
  const tasks = scopedTasks(state, pack);
  if (tasks.length) {
    const list = node(root, 'section');
    node(list, 'h2', '業務一覧');
    for (const task of tasks) {
      const stateLabel = statusNames[state.attempts[task.id]?.status] ?? '未着手';
      button(list, task.id + ' ' + task.title + '・' + (available(state, task, pack) ? stateLabel : '未解放'), () => {
        selectedTask = task.id; render();
      });
    }
  } else if (state.phase === 'work') {
    node(flow, 'p', 'この職種の実務教材は未収録です。');
  }
  if (state.phase === 'work') {
    const mailbox = panel(root, 'mail');
    for (const project of pack.projects) {
      const projectArea = node(mailbox, 'section');
      node(projectArea, 'h2', project.id + ' ' + project.title);
      for (const deliverable of project.deliverables) {
        const id = project.id + ':' + deliverable.id;
        const artifact = state.artifacts.find(item => item.id === id);
        if (artifact) {
          node(projectArea, 'h3', deliverable.title);
          node(projectArea, 'pre', artifact.data);
        } else if (deliverable.role !== state.role) {
          button(projectArea, deliverable.title + 'を受け取る', () => update('requestNpcArtifact', {
            projectId: project.id, deliverableId: deliverable.id,
          }));
        }
      }
    }
  }
  const task = tasks.find(item => item.id === selectedTask);
  if (!task) return;
  const area = node(root, 'section');
  node(area, 'h2', task.title);
  node(panel(area, 'docs'), 'p', task.instructions);
  const act = (type, extra) => update(type, { taskId: task.id, ...extra });
  const attempt = state.attempts[task.id];
  if (!available(state, task, pack)) {
    const names = missingPrerequisites(state, task).map(id => {
      const prerequisite = pack.tasks.find(item => item.id === id);
      return prerequisite ? id + ' ' + prerequisite.title : id;
    });
    node(area, 'p', '先に「' + names.join('」「') + '」の承認を受けてください。');
    return;
  }
  if (!attempt) {
    if (task.id === 'CT-01' && pack.practice.get(task.id)) {
      node(area, 'p', '上司「実演でコマンドと結果を確認し、誘導練習を終えたら、自分の作業領域で提出用のファイルを整理しましょう。」');
    }
    button(area, '開始', () => act('start'));
    return;
  }
  const review = panel(area, 'review');
  if (attempt.report) {
    node(review, 'p', '評価 ' + (attempt.report.passed ? '合格' : '要修正') + '・' + attempt.report.code);
    for (const comment of attempt.report.comments ?? []) node(review, 'p', comment);
    if (!attempt.report.passed) {
      const publicFailures = (attempt.report.cases ?? []).filter(item => !item.passed);
      if (publicFailures.length) {
        node(review, 'p', '公開テストの不合格ケース ' + publicFailures.map(item => item.id).join('、'));
      }
      if (attempt.report.code === 'INVALID_JSON') {
        node(review, 'p', 'JSONの括弧・二重引用符・区切りを確認してから、公開テストを再実行してください。');
      } else if (attempt.report.code === 'INVALID_RULE') {
        node(review, 'p', '業務仕様書にある規則の種類と設定項目を確認し、公開テストで動作を確かめてください。');
      } else if (attempt.report.hiddenFailures > 0) {
        node(review, 'p', '非公開ケースにも不合格があります。仕様書の境界条件を確認し、公開例以外の入力も想定してください。');
      }
    }
  }
  if (attempt.submissions && !pack.workspace.get(task.id)) {
    button(review, '提出時との差分を表示', () => {
      const current = state.attempts[task.id];
      const submitted = number => state.artifacts.find(artifact => artifact.id === task.id + '-' + number)?.data;
      const last = submitted(current.submissions);
      const before = current.workspace === last && current.submissions > 1 ? submitted(current.submissions - 1) : last;
      if (before === undefined) output.textContent = '比較できる提出物がありません。';
      else if (before === current.workspace) output.textContent = '変更はありません。';
      else output.textContent = unifiedDiff(task.id, before, current.workspace);
    });
    const output = node(review, 'pre');
    output.setAttribute('aria-live', 'polite');
  }
  if (attempt.status === 'paused') { button(area, '再開', () => act('resume')); return; }
  if (attempt.status === 'submitted') { button(review, '上司のレビューを受ける', () => act('review')); return; }
  if (attempt.status === 'approved') return;
  const chat = panel(area, 'chat');
  renderPractice(chat, task, attempt);
  if (task.allowedOperations) {
    const guide = node(chat, 'details');
    node(guide, 'summary', '公開ケースを見る');
    const examples = (pack.cases[task.id] ?? []).filter(item => item.public);
    node(guide, 'pre', JSON.stringify(examples.map(({ input, expected }) => ({ input, expected })), null, 2));
  }
  const workspace = pack.workspace.get(task.id);
  if (workspace) {
    const files = panel(area, 'files');
    const path = node(node(files, 'label', '仮想ファイルのパス '), 'input');
    const text = node(panel(area, 'editor'), 'textarea');
    text.setAttribute('aria-label', '仮想ファイルの内容');
    button(files, 'ファイルを開く', () => {
      const result = workspace.readFile(state.attempts[task.id].virtualState, path.value);
      if (result.code === 'OK') text.value = result.data.text;
      status.textContent = result.code;
    });
    button(text.parentElement, 'ファイルへ書き込む', () => update('writeVirtualFile', {
      taskId: task.id, path: path.value, text: text.value,
    }, false));
    button(files, 'コードエディターで開く', () => shell.reveal('editor'));
    const pulls = panel(area, 'git');
    button(pulls, '作業ツリーを確認', () => {
      const result = update('command', { taskId: task.id, line: 'git status', }, false);
      gitStatus.textContent = result.data?.stdout ?? result.code;
    });
    const gitStatus = node(pulls, 'pre');
    if (task.id === 'CT-08') {
      node(pulls, 'h3', '模擬 Pull Request');
      const number = node(node(pulls, 'label', 'PR 番号 '), 'input');
      number.type = 'number';
      number.value = '1';
      const results = node(pulls, 'pre');
      results.setAttribute('aria-live', 'polite');
      const pull = (type, extra) => {
        const result = update(type, { taskId: task.id, ...extra }, false);
        const message = pullMessages[result.code];
        if (message) status.textContent = message;
        results.textContent = result.data ? JSON.stringify(result.data, null, 2) : message ? message + '（' + result.code + '）' : result.code;
      };
      button(pulls, '模擬 PR を作成', () => pull('openVirtualPull', {
        pull: { source: 'feature/color', target: 'main', title: 'サイトの色を変更' },
      }));
      button(pulls, '模擬レビューを依頼', () => pull('requestVirtualReview', { number: Number(number.value) }));
      button(pulls, '模擬 PR を統合', () => pull('mergeVirtualPull', { number: Number(number.value) }));
    }
  }
  const fields = planFields(task.planId ?? task.id, pack.variants);
  if (fields.length) {
    const sqlPanel = panel(area, 'sql');
    const controls = node(sqlPanel, 'fieldset');
    node(controls, 'legend', 'SQL 実行計画');
    let selection;
    try { selection = JSON.parse(attempt.workspace); } catch { selection = {}; }
    const inputs = fields.map(field => {
      const select = node(node(controls, 'label', field.label + ' '), 'select');
      node(select, 'option', '選択してください').value = '';
      for (const [value, label] of field.options) node(select, 'option', label).value = value;
      select.value = selection?.[field.id] ?? '';
      if (select.selectedIndex === -1) select.value = '';
      return [field.id, select];
    });
    node(sqlPanel, 'h3', '生成されたSQL');
    const preview = node(sqlPanel, 'pre');
    const display = text => {
      const sql = plannedSql(task.planId ?? task.id, text, pack.variants);
      preview.textContent = typeof sql === 'string' ? sql : sql
        ? Object.entries(sql).map(([step, statement]) => '-- ' + step + '\n' + statement).join('\n\n')
        : '実行計画を選ぶと表示されます。';
    };
    display(attempt.workspace);
    const output = node(sqlPanel, 'div');
    output.setAttribute('aria-live', 'polite');
    const run = inspectOnly => {
      const value = inspectOnly ? '{}' : state.attempts[task.id].workspace;
      const { code, schema, results, note } = pack.databasePreview.get(task.id)(value);
      output.replaceChildren();
      node(output, 'p', inspectOnly && code === 'CHOOSE_PLAN_OPTIONS' ? '初期スキーマ' : 'SQL 実行結果 ' + code);
      if (note) node(output, 'p', note);
      node(output, 'pre', JSON.stringify(schema, null, 2));
      for (const item of results) {
        if (item.kind !== 'query') {
          node(output, 'p', item.code + (item.changes == null ? '' : '・変更 ' + item.changes + ' 行'));
          continue;
        }
        const table = node(output, 'table');
        const heading = node(table, 'tr');
        for (const column of item.columns) node(heading, 'th', column);
        for (const row of item.rows) {
          const line = node(table, 'tr');
          for (const value of row) node(line, 'td', value === null ? 'NULL' : String(value));
        }
        if (item.truncated) node(output, 'p', '結果の先頭部分を表示しています。');
      }
    };
    button(sqlPanel, 'スキーマを表示', () => run(true));
    button(sqlPanel, '選択したSQLを実行', () => run(false));
    for (const [, select] of inputs) {
      select.onchange = () => {
        const text = JSON.stringify(Object.fromEntries(inputs.map(([id, input]) => [id, input.value])));
        const result = update('edit', { taskId: task.id, text }, false);
        if (result.code === 'OK') display(text);
      };
    }
  }
  const networkJob = pack.networkJobs.get(task.id);
  if (networkJob) {
    const networkPanel = panel(area, 'network');
    const label = node(networkPanel, 'label', '仮想ネットワーク構成（JSON）');
    const config = node(label, 'textarea');
    config.value = attempt.workspace;
    const output = node(networkPanel, 'pre');
    output.setAttribute('aria-live', 'polite');
    const display = result => {
      output.textContent = result.stdout ?? (result.data ? JSON.stringify(result.data, null, 2) : result.code);
    };
    button(networkPanel, '構成を適用', () => display(update('edit', { taskId: task.id, text: config.value }, false)));
    {
      const playback = node(networkPanel, 'div');
      const playbackFor = trace => {
        display(trace);
        playback.replaceChildren();
        if (trace.code !== 'OK') return;
        const hops = [...(trace.data.forwardHops ?? []), ...(trace.data.returnHops ?? [])];
        const caption = node(playback, 'p');
        const details = node(playback, 'pre');
        let index = 0;
        const show = () => {
          const hop = hops[index];
          caption.textContent = hop ? (index + 1) + '/' + hops.length + ' ' + hop.deviceId + '・' + hop.action + '・' + hop.detail : '経路なし';
          details.textContent = hop ? JSON.stringify(hop, null, 2) : '';
        };
        button(playback, '前のホップ', () => { index = Math.max(0, index - 1); show(); });
        button(playback, '次のホップ', () => { index = Math.min(hops.length - 1, index + 1); show(); });
        show();
      };
      const current = () => state.attempts[task.id].workspace;
      if (networkJob.probe) button(networkPanel, '仮想パケットを追跡', () => playbackFor(networkJob.trace(current())));
      const host = node(node(networkPanel, 'label', 'DNS の名前 '), 'input');
      host.maxLength = 253;
      button(networkPanel, '仮想 DNS を追跡', () => playbackFor(networkJob.diagnostic(current(), 'dns', host.value.trim())));
      button(networkPanel, '仮想 DHCP を追跡', () => playbackFor(networkJob.diagnostic(current(), 'dhcp')));
      button(review, '構成の変更差分を表示', () => {
        const changes = networkJob.diff(current());
        display({ code: 'OK', stdout: changes.map(change => change.summary).join('\n') || '構成変更はありません。' });
      });
    }
    const form = node(networkPanel, 'form');
    const input = node(node(form, 'label', '仮想ネットワーク端末 '), 'input');
    input.maxLength = 256;
    input.placeholder = 'help';
    node(form, 'button', '仮想コマンド実行').type = 'submit';
    form.onsubmit = event => {
      event.preventDefault();
      const result = update('command', { taskId: task.id, line: input.value }, false);
      display(result.data ?? result);
    };
  }
  if (!networkJob && !fields.length && !task.networkConditions && !workspace) {
    const editor = node(panel(area, task.id === 'CT-06' ? 'sql' : 'editor'), 'textarea');
    editor.setAttribute('aria-label', '作業領域');
    editor.value = attempt.workspace;
    editor.oninput = () => update('edit', { taskId: task.id, text: editor.value }, false);
  }
  if (workspace || task.terminalConditions || task.networkConditions || task.role === 'programmer') {
    const terminal = panel(area, 'terminal');
    const form = node(terminal, 'form');
    const label = node(form, 'label', '仮想端末 ');
    const input = node(label, 'input');
    input.autocomplete = 'off';
    input.maxLength = 256;
    input.placeholder = task.networkConditions ? 'resolve web.lab.test' : 'pwd';
    node(form, 'button', '実行').type = 'submit';
    const output = node(terminal, 'pre');
    output.setAttribute('aria-live', 'polite');
    if (workspace) {
      // 履歴は画面を開いている間だけ持つ。保存データの形は変えない。
      if (!histories.has(task.id)) histories.set(task.id, createHistory());
      const history = histories.get(task.id);
      input.maxLength = 1024;
      input.title = 'Tab で補完、↑ と ↓ で履歴。Tab で次の欄へ移るときは、先に Esc を押します。';
      let leave = false;
      input.addEventListener('keydown', event => {
        if (event.isComposing) return;
        if (event.key === 'Escape') { leave = true; return; }
        if (event.key === 'Tab' && !event.shiftKey && !leave && input.value) {
          event.preventDefault();
          const view = workspace.inspect(state.attempts[task.id].terminal ?? workspace.create());
          const done = completeLine(input.value, view, input.selectionStart);
          input.value = done.line;
          input.setSelectionRange(done.cursor, done.cursor);
          if (done.candidates.length > 1) output.textContent = done.candidates.map(item => item.text).join('  ');
        } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault();
          input.value = event.key === 'ArrowUp' ? history.previous(input.value) : history.next(input.value);
        }
        if (event.key !== 'Shift') leave = false;
      });
    }
    form.addEventListener('submit', event => {
      event.preventDefault();
      const result = update('command', { taskId: task.id, line: input.value }, false);
      if (workspace) histories.get(task.id).add(input.value);
      output.textContent = workspace && result.data ? '$ ' + input.value + '\n' + [result.data.stdout, result.data.stderr].filter(Boolean).join('\n')
        : result.data ? JSON.stringify(result.data, null, 2) : result.code;
      if (workspace) input.value = '';
      else input.select();
    });
  }
  for (const choice of task.dialogue) {
    button(chat, choice.label, () => act('talk', { choice: choice.id }));
    if (attempt.dialogue.includes(choice.id)) node(chat, 'p', choice.reply);
  }
  for (const item of task.guidance.slice(0, attempt.guidance)) node(chat, 'p', item.text);
  button(chat, '指導を受ける', () => act('hint'));
  button(review, '公開テスト', () => {
    const report = checkWorkspace(task, state.attempts[task.id], pack, true);
    status.textContent = '公開テスト ' + (report.passed ? '合格' : '要修正') + '・' + report.code;
    if (!report.passed && report.cases.length) {
      status.textContent += '・' + report.cases.filter(item => !item.passed).map(item => item.id).join(', ');
    }
  });
  if (!task.networkConditions) button(area, 'スナップショット', () => act('snapshot'));
  attempt.snapshots.forEach((_, index) => button(area, '復元 ' + (index + 1), () => act('restoreSnapshot', { index })));
  button(area, '初期化', () => act('reset'));
  button(area, '中断', () => act('pause'));
  button(review, attempt.submissions ? '再提出' : '提出', () => act('submit'));
}

try {
  async function loadJson(url, message) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(message);
    return response.json();
  }
  function loadRecord(id, type) {
    return loadJson('/src/virtual/training/' + type + '/' + id + '.json', id + ' の教材を読み込めませんでした。');
  }
  const [base, lessons, network] = await Promise.all([
    loadJson('./fixtures/foundation-pack.json', '教材を読み込めませんでした。'),
    loadJson('./fixtures/terminal-lessons.json', '共通研修の教材を読み込めませんでした。'),
    loadJson('./fixtures/network-lessons.json', '仮想ネットワークの教材を読み込めませんでした。'),
  ]);
  const records = new Map(await Promise.all([...integratedIds, ...dbeIds, ...advancedDbeIds].map(async id => {
    // The browser limits the concurrent fetches on this origin.
    const task = await loadRecord(id, 'tasks');
    const cases = await loadRecord(id, 'cases');
    return [id, { task, cases }];
  })));
  const sql = await globalThis.initSqlJs({ locateFile: () => '/sqlite/sql-wasm.wasm' });
  const wasmResponse = await fetch('/src/virtual/db/vendor/sqlite3.wasm');
  if (!wasmResponse.ok) throw new Error('データベースを初期化できませんでした。');
  const dbeEngine = await createWasmEngine({ wasm: await wasmResponse.arrayBuffer(), now: () => performance.now() });
  const [variants, trial, programmer] = await Promise.all([
    loadJson('/fixtures/dbe-variants.json', 'データベースの教材を読み込めませんでした。'),
    loadJson('/fixtures/trial-lessons.json', '試験版教材を読み込めませんでした。'),
    loadJson('/fixtures/programmer-curriculum.json', 'プログラマー教材を読み込めませんでした。'),
  ]);
  const integrated = addNetworkCareer(createIntegratedPack(base, lessons, network, records, createSqlJsEngine(sql), {
    dbeEngine,
    variants,
  }));
  catalog = addProgrammerRevision(addAdvancedDbe(addTrialCurriculum(integrated, trial, dbeEngine), records, dbeEngine), programmer);
  pack = catalog;
  render();
} catch (error) {
  status.textContent = error.message;
}
