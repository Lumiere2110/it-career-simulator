import { addAdvancedDbe, advancedDbeIds } from './src/core/advanced-dbe.mjs';
import { addPracticalCurriculum, stageOf, withFrames } from './src/core/practical-curriculum.mjs';
import { addProgrammerRevision, addTrialCurriculum } from './src/core/trial-curriculum.mjs';
import { createOfficeShell } from './src/ui/career-shell.mjs';
import { loadNpcDialogueCatalog } from './src/ui/office3d/config.mjs';
import { addNetworkCareer } from './src/core/network-career.mjs';
import { createWasmEngine } from './src/virtual/db/engine-wasm.mjs';
import { dbeIds, planFields, plannedSql } from './src/core/dbe-plans.mjs';
import { createIntegratedPack, integratedIds } from './src/core/virtual-pack.mjs';
import { createSqlJsEngine } from './src/virtual/db/engine-sqljs.mjs';
import { unifiedDiff } from './src/virtual/textdiff.mjs';
import { adviceFor } from './src/virtual/training/advice.mjs';
import { available, canTakeOrders, checkWorkspace, createGame, curriculumFor, dispatch, missingPrerequisites, phaseProgress, restore, scopedTasks, serialize } from './src/core/game.mjs';
import { createEditor } from './src/core/code-editor.mjs';
import { messagesOf } from './src/core/messages.mjs';
import { createSqlDesk } from './src/core/sql-desk.mjs';
import { createLibrary } from './src/core/library-view.mjs';
import { createSaveStore } from './src/core/save-store.mjs';
import { createStudyView } from './src/core/study-view.mjs';
import { createWorkbench } from './src/core/workbench.mjs';

const root = document.querySelector('#app');
const status = document.querySelector('#status');
const guide = document.querySelector('#office-guide');
const stages = { onboarding: '入社', common: '共通研修', placement: '配属', specialty: '専門研修', work: '実務' };
const SLOTS = ['1', '2', '3'];
const AUTOSAVE = 3000;
let catalog;
let pack;
let state;
let selectedTask;
let lab;
let freeSqlOffered = false; // サーバーが許しているか
let freeSql = false;        // 注意に同意したか
// 練習用ファイルの、まだ書き込んでいない入力。{ taskId, state, text }。別のゲームの入力が残らないよう、state で照合する。
let practiceDraft;
let selectedSlot = '1';
let slotInfo = new Map();
const order = { number: '', closing: null }; // 継続業務を受ける欄の入力
let library; // 技術資料と用語集
const talk = { catalog: null }; // 3D オフィスの会話の文
const shell = createOfficeShell({
  root, getContext: () => ({
    task: pack?.tasks.find(task => task.id === selectedTask), phase: stages[state?.phase], dialogues: talk.catalog,
  }),
});
const store = createSaveStore();

function panel(parent, id) {
  const container = node(parent, 'section');
  container.className = 'career-panel';
  container.dataset.workApp = id;
  return container;
}
const statusNames = {
  working: '作業中', paused: '中断', submitted: '提出済み', revision: '要修正', approved: '承認済み',
};
const problems = {
  PROJECT_INPUT_REQUIRED: 'メールを開き、ほかの職種の担当者から成果物を受け取ってください。',
  SAVE_LIMIT: '作業の量が保存できる大きさを超えるため、この操作はできません。大きなファイルや、要らないスナップショットを減らしてください。',
  LIMIT_EXCEEDED: '回数か数の上限に達しました。',
  INVALID_TOPOLOGY: 'ネットワークの構成として読み取れません。括弧、カンマ、" の閉じ忘れや、機器・ポートの名前を確かめてください。',
  INVALID_WORKSPACE: '入力が長すぎるか、読み取れない文字があります。',
  ORDER_LOCKED: '継続業務は、基本業務がすべて承認されてから受けられます。', ORDER_ALREADY_TAKEN: 'その番号の業務は、もう受けています。別の番号にしてください。',
  ORDER_LIMIT: '受けている継続業務が上限です。終わった業務を片付けてください。', ORDER_UNAVAILABLE: 'その番号の業務は作れませんでした。別の番号にしてください（番号は 1〜99999）。',
  TASK_LOCKED: '先に取り組む業務があります。', PHASE_LOCKED: 'この段階に、まだ承認されていない研修があります。',
};

function node(parent, tag, text) {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = text;
  parent.append(result);
  return result;
}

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
  control.type = 'button';
  control.addEventListener('click', handler);
  return control;
}

function update(type, extra = {}, redraw = true) {
  const result = dispatch(state, { type, expectedRevision: state.revision, ...extra }, pack);
  if (practiceDraft?.state === state) practiceDraft.state = result.state;
  if (result.state !== state) autosaveLater();
  state = result.state;
  status.textContent = result.code === 'OK' ? '' : problems[result.code] ?? pullMessages[result.code] ?? `${adviceFor(result.code)}（${result.code}）`;
  if (redraw) render();
  return result;
}

const study = createStudyView({ node, button, redraw: () => render(), say: text => { status.textContent = text; } });
const workbench = createWorkbench({
  node, button, panel, dispatch: update, attemptOf: id => state.attempts[id],
  reveal: id => shell.reveal(id), say: text => { status.textContent = text; },
});
const sqlDesk = createSqlDesk({ node, button, panel, dispatch: update, attemptOf: id => state.attempts[id], say: text => { status.textContent = text; } });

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

// --- 保存。手動の3つと、自動保存。どちらも同じ形で、ほかのスロットには触らない。
const describe = () => ({
  at: new Date().toISOString(), phase: stages[state.phase], role: pack.roles.find(item => item.id === state.role)?.name ?? null,
  approved: Object.values(state.attempts).filter(item => item.status === 'approved').length, mode: state.mode,
});
let autosaveTimer = 0;
function autosaveLater() {
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(autosave, AUTOSAVE);
}
async function autosave() {
  clearTimeout(autosaveTimer);
  if (!state || !state.revision) return;
  try {
    await store.save('auto', serialize(state), shell.layout(), describe());
    slotInfo.set('auto', { used: true, info: describe() });
  } catch (error) { status.textContent = '自動保存ができませんでした。手動で保存するか、ファイルに書き出してください。' + error.message; }
}
addEventListener('pagehide', () => { workbench.flush(); autosave(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) autosave(); });
const withSave = operation => async () => {
  try { await operation(); } catch (error) { status.textContent = '保存操作に失敗しました。' + error.message; }
};
const SAVE_ERRORS = { INVALID_SAVE: 'このセーブは壊れているか、この版では読めません。元のデータは消していません。「1つ前の保存」か「自動保存」を試してください。', PACK_MISMATCH: 'このセーブは、別の版の教材で作られています。元のデータは消していません。', UNSUPPORTED_SAVE_VERSION: 'このセーブは、新しい版のゲームで作られています。ページを読み込み直して、最新の版で開いてください。' };
function begin(next) {
  workbench.release();
  workbench.forget();
  sqlDesk.forget();
  closeLab();
  study.stop();
  study.forget(selectedTask);
  state = next;
  pack = curriculumFor(state, catalog);
  selectedTask = undefined;
}
async function open(key, name) {
  const { data, layout } = await store.load(key);
  if (data === undefined) { status.textContent = '空のスロットです。'; return; }
  let loaded;
  try { loaded = restore(data, catalog); } catch (error) { status.textContent = SAVE_ERRORS[error.message] ?? error.message; return; }
  if (SLOTS.includes(key) && JSON.parse(data).packVersion !== catalog.version) await store.keepBefore(key, data);
  begin(loaded);
  shell.load(layout);
  status.textContent = name ? `${name}を読み込みました。` : '読み込みました。';
  render();
}
const refreshSlots = async () => { slotInfo = await store.list([...SLOTS, 'auto']); };
const when = info => info ? `${info.phase}${info.role ? '・' + info.role : ''}・承認 ${info.approved} 件・${new Date(info.at).toLocaleString('ja-JP', { dateStyle: 'short', timeStyle: 'short' })}` : '保存あり';

function renderSaves() {
  const saves = node(root, 'section');
  const label = node(saves, 'label', 'セーブスロット ');
  const slots = node(label, 'select');
  for (const id of SLOTS) { const item = slotInfo.get(id); node(slots, 'option', `${id}（${item?.used ? when(item.info) : '空き'}）`).value = id; }
  slots.value = selectedSlot;
  slots.onchange = () => { selectedSlot = slots.value; render(); };
  const start = mode => () => {
    begin(createGame({ mode, pack: catalog }));
    shell.start();
    render();
  };
  if (!state) {
    button(saves, '新規ゲーム', start('player')).className = 'study-main';
    button(saves, '技術検証を開始', start('technical'));
  }
  button(saves, '読み込む', withSave(() => open(selectedSlot)));
  const auto = slotInfo.get('auto');
  if (auto?.used && !state) button(saves, `続きから（自動保存: ${when(auto.info)}）`, withSave(() => open('auto', '自動保存')));
  if (state) {
    button(saves, '保存する', withSave(async () => {
      workbench.flush();
      await store.save(selectedSlot, serialize(state), shell.layout(), describe());
      await refreshSlots();
      render();
      status.textContent = '保存しました。';
    }));
  }
  const more = node(saves, 'details');
  node(more, 'summary', 'ほかの保存と読み込み');
  const here = slotInfo.get(selectedSlot);
  if (state) { button(more, '新規ゲーム', start('player')); button(more, '技術検証を開始', start('technical')); }
  if (auto?.used && state) button(more, `自動保存を読み込む（${when(auto.info)}）`, withSave(() => open('auto', '自動保存')));
  if (here?.previous) button(more, `スロット ${selectedSlot} の、1つ前の保存を読み込む`, withSave(() => open('previous:' + selectedSlot, '1つ前の保存')));
  if (here?.before) button(more, `スロット ${selectedSlot} の、切り替え前の控えを読み込む`, withSave(() => open('before:' + selectedSlot, '切り替え前の控え')));
  if (state) button(more, 'ファイルに書き出す', () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([serialize(state)], { type: 'application/json' }));
    link.download = 'it-career-save.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  });
  const file = node(node(more, 'label', '書き出したファイルを読み込む '), 'input');
  file.type = 'file';
  file.accept = 'application/json,.json';
  file.onchange = withSave(async () => {
    const chosen = file.files[0];
    if (!chosen) return;
    if (chosen.size > 4 * 1024 * 1024) { status.textContent = 'ファイルが大きすぎます。'; return; }
    let loaded;
    try { loaded = restore(await chosen.text(), catalog); } catch (error) { status.textContent = 'このファイルは読み込めません。' + (SAVE_ERRORS[error.message] ?? error.message); return; }
    begin(loaded);
    shell.load();
    status.textContent = 'ファイルから読み込みました。残すには「保存する」を押してください。';
    render();
  });
}

// --- 研修の画面に渡す操作
function table(parent, { columns, rows }) {
  const grid = node(parent, 'table');
  const head = node(grid, 'tr');
  for (const column of columns) node(head, 'th', column);
  for (const row of rows) { const line = node(grid, 'tr'); for (const value of row) node(line, 'td', value === null ? 'NULL' : String(value)); }
}
function studyActions(task, lesson) {
  const practise = async (action, quiet = false) => {
    const before = state;
    const current = selectedTask;
    const rehearsal = state.attempts[task.id].practice ?? lesson.create();
    const result = await lesson.act(rehearsal, action);
    if (state !== before || selectedTask !== current) return;
    if (result.state !== rehearsal && update('updatePractice', { taskId: task.id, practice: result.state }, false).code !== 'OK') return;
    if (quiet) return;
    // 書き込んだ後と、練習を最初に戻した後は、ファイルの内容を出し直す。
    if (result.code === 'OK' && (['skip', 'restart', 'replay'].includes(action.type) || action.name === 'writeFile')) practiceDraft = undefined;
    study.heard(task.id, result);
    status.textContent = result.code === 'OK' ? '' : adviceFor(result.code);
    render();
  };
  return {
    table, glossary: term => { library.look(term); shell.reveal('docs'); }, practise,
    study: page => update('study', { taskId: task.id, page }),
    reflect: answer => update('reflect', { taskId: task.id, answer }),
    editor: (parent, options) => createEditor(parent, { node, button, tools: false, ...options }),
    terminal(parent, _, rehearsal) { renderPracticeTools(parent, task, lesson, rehearsal, practise); },
  };
}
function renderPracticeTools(section, task, lesson, rehearsal, practise) {
  const operate = (name, ...args) => practise({ type: 'operate', name, args });
  const form = node(section, 'form');
  const input = node(node(form, 'label', '練習用仮想端末 '), 'input');
  input.autocomplete = 'off';
  input.spellcheck = false;
  node(form, 'button', '練習コマンドを実行').type = 'submit';
  form.onsubmit = event => { event.preventDefault(); operate('command', input.value); };
  if (task.id === 'CT-08') {
    const text = node(node(section, 'label', '練習用 menu.txt '), 'textarea');
    const draft = () => practiceDraft?.taskId === task.id && practiceDraft.state === state;
    // 中身を読むだけなので、act が返す状態は使わない。練習は進まない。
    const read = async () => {
      const result = await lesson.act(rehearsal, { type: 'operate', name: 'command', args: ['cat menu.txt'] });
      if (!text.isConnected || draft()) return;
      text.value = result.code === 'OK' ? result.data.stdout : '';
      text.placeholder = result.code === 'OK' ? '' : '今いる場所に menu.txt がありません。';
    };
    text.oninput = () => { practiceDraft = { taskId: task.id, state, text: text.value }; };
    if (draft()) text.value = practiceDraft.text; else read();
    button(section, '今の内容を開く', () => { practiceDraft = undefined; read(); });
    button(section, '練習ファイルへ書き込む', () => operate('writeFile', 'menu.txt', text.value));
    button(section, '練習 PR を作成', () => operate('openPull', { title: '夕食メニュー', source: 'feature/dinner', target: 'main' }));
  }
}

function render() {
  workbench.flush();
  workbench.release();
  shell.beforeRender();
  try { renderWorkspace(); } finally { shell.afterRender(); }
  renderGuide();
}

// --- 3D オフィスの案内。入社の日に、希望の職種を聞き、施設を順に回る。
const roomName = () => document.querySelector('#office-room-badge').textContent;
function renderGuide() {
  guide.replaceChildren();
  const show = (text, ...actions) => {
    guide.classList.remove('hidden');
    node(guide, 'p', text).setAttribute('role', 'status');
    for (const [name, run] of actions) button(guide, name, run).className = 'btn btn-secondary';
  };
  guide.classList.add('hidden');
  if (!state || lab) return;
  const toDesk = () => document.querySelector('#office-open-pc').click();
  if (state.phase === 'onboarding' && pack.tour) {
    const begun = () => { selectedTask = 'CT-01'; update('advance'); shell.reveal('chat'); };
    if (!state.goal) {
      show('上司の佐藤「入社おめでとう。今日から一緒に働く佐藤です。まず、興味のある職種を教えて。共通研修の後に、もう一度選び直せるよ。」',
        ...pack.roles.map(role => [role.name, () => update('setGoal', { role: role.id })]));
      return;
    }
    const seen = state.tour ?? [];
    const last = pack.tour.find(item => item.id === seen.at(-1));
    const next = pack.tour.find(item => !seen.includes(item.id));
    if (next) {
      show(`${last ? `${last.title}: ${last.text}　` : '佐藤「まず、オフィスを案内しよう。歩いて回っても、ボタンで移動してもいいよ。」　'}次は「${next.title}」です（${seen.length + 1}/${pack.tour.length}）。`,
        [`${next.title}へ移動`, () => { document.querySelector(`[data-go-fac="${next.id}"]`)?.click(); if (!state.tour?.includes(next.id)) update('tour', { place: next.id }); }],
        ['案内を終えて研修を始める', begun]);
      return;
    }
    show(`${last.title}: ${last.text}　佐藤「案内はこれで終わり。席に戻って、PC で最初の研修を始めよう。」`, ['自席の PC で研修を始める', begun]);
    return;
  }
  const task = pack.tasks.find(item => item.id === selectedTask);
  const progress = phaseProgress(state, pack);
  show(task ? `今の業務: ${task.title}（${statusNames[state.attempts[task.id]?.status] ?? '未着手'}）` : state.phase === 'work' ? '業務管理で、次の依頼を確かめましょう。' : `${stages[state.phase]}: 残り ${progress.pending.length} 件`, ['PC で続ける', toDesk]);
}
// 歩いて着いたときも、案内を進める。
function visit() {
  const next = state?.phase === 'onboarding' && state.goal && pack.tour?.find(item => !state.tour?.includes(item.id));
  if (!next) return;
  const pill = document.querySelector(`[data-go-fac="${next.id}"]`);
  if (pill && pill.textContent === roomName()) update('tour', { place: next.id });
}
new MutationObserver(() => visit()).observe(document.querySelector('#office-room-badge'), { childList: true, characterData: true, subtree: true });

// 次に何をすればよいかを、いつも1つだけ大きく出す。
function nextAction(task, attempt) {
  if (!attempt) return ['業務の説明を読み、「開始」を押してください。', '業務の説明を読む', () => shell.reveal('docs')];
  const lesson = pack.practice.get(task.id);
  const at = study.stepOf(attempt, pack.study?.get(task.id), lesson && withFrames(lesson));
  if (attempt.status === 'paused') return ['中断しています。「再開」を押すと、続きから始められます。'];
  if (at < 4) return [['上司の説明を読みましょう。', '使う言葉を確かめましょう。', '上司の実演を見ましょう。', 'いっしょに練習しましょう。'][at], '社内チャットを開く', () => shell.reveal('chat')];
  if (at === 6) return ['提出しました。レビューの結果を受け取りましょう。', '提出・レビューを開く', () => shell.reveal('review')];
  if (at === 7) return ['承認されました。上司と振り返りをしましょう。', '社内チャットを開く', () => shell.reveal('chat')];
  if (attempt.status === 'revision') return ['差し戻されました。指摘を読んで直し、もう一度提出しましょう。', '指摘を読む', () => shell.reveal('review')];
  const [app, name] = pack.code?.has(task.id) ? ['editor', 'コードエディター'] : pack.forms?.has(task.id) ? ['editor', '報告書']
    : pack.networkJobs.has(task.id) ? ['network', 'ネットワーク管理'] : pack.sql.has(task.id) ? ['sql', 'SQL管理'] : pack.workspace.has(task.id) || task.terminalConditions || task.networkConditions ? ['terminal', 'ターミナル'] : ['editor', 'コードエディター'];
  return [`自分の作業環境で進めましょう。終わったら「提出・レビュー」で確かめて提出します。`, `${name}を開く`, () => shell.reveal(app)];
}

function renderWorkspace() {
  root.replaceChildren();
  renderSaves();
  if (!state) return;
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
  if (state.programmerCurriculum !== 3 && catalog.practical && state.trainingTrack === 'career') {
    node(flow, 'p', 'このセーブは、前の版の教材を使っています。実際に操作する新しい教材に切り替えられます。承認済みの業務は残り、作業中のプログラミング、SQL、報告書の業務だけが最初からになります。切り替える前のデータは、控えとして残します。');
    button(flow, '新しい教材に切り替える', withSave(async () => {
      await store.keepBefore(selectedSlot, serialize(state));
      const result = update('upgradeCurriculum', { practical: catalog.practical }, false);
      if (result.code === 'OK') { pack = curriculumFor(state, catalog); selectedTask = undefined; await refreshSlots(); }
      render();
      if (result.code === 'OK') status.textContent = '新しい教材に切り替えました。';
    }));
  }
  const progress = phaseProgress(state, pack);
  if (state.phase === 'onboarding') {
    node(flow, 'p', '上司「ようこそ。オフィスの案内は 3D オフィスで続けられるよ。先に研修へ進んでもいい。」');
  }
  if (state.phase === 'placement') {
    node(flow, 'p', '共通研修、お疲れさまでした。専門研修と実務で担当する職種を選んでください。');
    if (state.goal) node(flow, 'p', `入社のときの希望: ${pack.roles.find(role => role.id === state.goal)?.name}。変えてもかまいません。`);
    for (const role of pack.roles) {
      const choice = button(flow, role.name, () => update('selectRole', { role: role.id }));
      choice.setAttribute('aria-pressed', String(state.role === role.id));
    }
  }
  const roleName = pack.roles.find(role => role.id === state.role)?.name;
  const tasks = scopedTasks(state, pack);
  const openNext = next => button(flow, '次に取り組む業務を開く', () => { selectedTask = next.id; render(); });
  if (roleName) node(flow, 'p', roleName);
  if (state.phase !== 'work') {
    if (progress.total) {
      node(flow, 'p', '承認済み ' + (progress.total - progress.pending.length) + ' / ' + progress.total);
      const next = progress.pending.find(item => available(state, item, pack));
      if (next && next.id !== selectedTask) openNext(next);
    }
    const advance = button(flow, '次の段階へ', () => {
      selectedTask = undefined; update('advance');
    });
    advance.disabled = !progress.canAdvance;
    if (progress.canAdvance) advance.className = 'study-main';
  } else {
    // 段階は、承認された業務だけで決まる。経験値や点数はない。
    const graded = tasks.filter(task => stageOf(task.id));
    const done = graded.filter(task => state.attempts[task.id]?.status === 'approved');
    const next = graded.find(task => state.attempts[task.id]?.status !== 'approved' && available(state, task, pack));
    node(flow, 'p', next ? `今の段階: ${stageOf(next.id)}（承認済み ${done.length} / ${graded.length}）` : 'すべての基本業務が承認されました。プロとして、連携プロジェクトと継続業務を担当します。');
    if (next && next.id !== selectedTask) openNext(next);
  }
  if (tasks.length) {
    const list = node(root, 'section');
    node(list, 'h2', '業務一覧');
    let heading;
    for (const task of tasks) {
      const group = state.phase === 'work' ? stageOf(task.id) ?? (task.projectId ? '職種間連携' : '継続業務') : undefined;
      if (group !== heading) { node(list, 'h3', group); heading = group; }
      const stateLabel = statusNames[state.attempts[task.id]?.status] ?? '未着手';
      button(list, task.id + ' ' + task.title + '・' + (available(state, task, pack) ? stateLabel : '未解放'), () => {
        selectedTask = task.id; render();
      }).setAttribute('aria-current', String(task.id === selectedTask));
    }
  } else if (state.phase === 'work') {
    node(flow, 'p', 'この職種の実務教材は未収録です。');
  }
  if (canTakeOrders(state, pack)) renderOrders(node(root, 'section'));
  renderMail(panel(root, 'mail'));
  const task = tasks.find(item => item.id === selectedTask);
  if (!task) { library?.render(panel(root, 'docs')); return; }
  renderTask(task);
}

// 継続業務。何件でも、好きな種類を受けられる。点数や回数は記録しない。
function renderOrders(area) {
  area.className = 'orders';
  node(area, 'h2', '継続業務を受ける');
  node(area, 'p', '受けるたびに、条件、データ、原因の違う業務が届きます。番号を書くと、いつでも同じ業務をもう一度受けられます。');
  const input = node(node(area, 'label', '業務の番号（空欄なら自動） '), 'input');
  input.type = 'number'; input.min = 1; input.max = 99_999; input.value = order.number;
  input.oninput = () => { order.number = input.value; };
  const list = node(area, 'div');
  for (const item of pack.continuous.templates.filter(item => item.role === state.role)) button(list, `${item.id} ${item.title}`, () => {
    const seed = order.number === '' ? 1 + crypto.getRandomValues(new Uint32Array(1))[0] % 99_999 : Number(order.number);
    const result = update('takeOrder', { template: item.id, seed }, false);
    if (result.code === 'OK') { pack = curriculumFor(state, catalog); selectedTask = result.data.taskId; order.number = ''; status.textContent = `${item.title}（番号 ${seed}）を受けました。`; }
    render();
  });
  if (!state.orders?.length) return;
  const done = node(area, 'details');
  done.open = order.closing !== null;
  node(done, 'summary', `受けた継続業務を片付ける（${state.orders.length} 件）`);
  for (const id of state.orders.map(pack.continuous.id)) {
    const label = `${id}・${statusNames[state.attempts[id]?.status] ?? '未着手'}`;
    if (order.closing !== id) { button(done, `${label} を片付ける`, () => { order.closing = id; render(); }); continue; }
    button(done, `${label} の作業の記録と提出物を消す`, () => {
      order.closing = null;
      if (selectedTask === id) selectedTask = undefined;
      workbench.release(); workbench.forget(id); sqlDesk.forget(id); study.forget(id);
      if (update('closeOrder', { taskId: id }, false).code === 'OK') pack = curriculumFor(state, catalog);
      render();
    });
    button(done, 'やめる', () => { order.closing = null; render(); });
  }
}

function renderMail(mailbox) {
  if (pack.study) renderInbox(mailbox);
  if (state.phase !== 'work') return;
  for (const project of pack.projects) {
    const projectArea = node(mailbox, 'section');
    node(projectArea, 'h2', project.id + ' ' + project.title);
    const missing = project.deliverables.filter(item => item.role !== state.role && !state.artifacts.some(artifact => artifact.id === project.id + ':' + item.id));
    if (missing.length > 1) button(projectArea, `${project.id} の資料をまとめて受け取る`, () => { for (const item of missing) update('requestNpcArtifact', { projectId: project.id, deliverableId: item.id }, false); render(); });
    for (const deliverable of project.deliverables) {
      const id = project.id + ':' + deliverable.id;
      const artifact = state.artifacts.find(item => item.id === id);
      if (artifact) {
        const paper = node(projectArea, 'details');
        node(paper, 'summary', deliverable.title);
        node(paper, 'pre', artifact.data);
      } else if (deliverable.role !== state.role) {
        button(projectArea, deliverable.title + 'を受け取る', () => update('requestNpcArtifact', {
          projectId: project.id, deliverableId: deliverable.id,
        }));
      }
    }
  }
}

const opened = new Set(); // 開いたメール。この画面を開いている間だけ覚える
function renderInbox(mailbox) {
  const inbox = node(mailbox, 'section');
  inbox.className = 'inbox';
  node(inbox, 'h2', '受信トレイ');
  const messages = messagesOf(state, pack);
  if (!messages.length) node(inbox, 'p', '届いたメールはありません。');
  for (const message of messages) {
    const box = node(inbox, 'details');
    box.className = 'mail-' + message.kind;
    node(box, 'summary', `${message.subject}　${message.from}`);
    box.open = opened.has(message.id);
    box.ontoggle = () => opened[box.open ? 'add' : 'delete'](message.id);
    node(box, 'p', message.text).className = 'report-brief';
    button(box, '業務を開く', () => { selectedTask = message.taskId; render(); shell.reveal('tasks'); });
  }
}

function renderReport(review, task, attempt) {
  if (!attempt.report) return;
  node(review, 'p', '評価 ' + (attempt.report.passed ? '合格' : '要修正')).className = attempt.report.passed ? 'result-ok' : 'result-ng';
  for (const comment of new Set(attempt.report.comments)) node(review, 'p', comment);
  if (attempt.report.passed) return;
  const publicFailures = (attempt.report.cases ?? []).filter(item => !item.passed);
  if (publicFailures.length) node(review, 'p', '不合格の項目 ' + publicFailures.map(item => item.label ?? item.id).join('、'));
  for (const [code, text] of [['UNSUPPORTED_QUERY_FORM', 'この書き方の SQL は、この版ではまだ確かめられません（UNSUPPORTED_QUERY_FORM）。SQL として間違いとは限りません。実演や練習に出てきた書き方に直してください。']]) {
    if (attempt.report.code === code) node(review, 'p', text);
  }
  if (attempt.report.code === 'INVALID_JSON') {
    node(review, 'p', 'JSONの括弧・二重引用符・区切りを確認してから、公開テストを再実行してください。');
  } else if (attempt.report.code === 'INVALID_RULE') {
    node(review, 'p', '業務仕様書にある規則の種類と設定項目を確認し、公開テストで動作を確かめてください。');
  } else if (attempt.report.hiddenFailures > 0) {
    node(review, 'p', '非公開ケースにも不合格があります。仕様書の境界条件を確認し、公開例以外の入力も想定してください。');
  }
}

function renderForm(area, task, attempt) {
  const form = pack.forms.get(task.id);
  const sheet = panel(area, 'editor');
  node(sheet, 'h3', '報告書・確認書');
  node(sheet, 'p', task.instructions).className = 'report-brief';
  const value = form.read(attempt.workspace) ?? {};
  for (const field of form.fields) {
    const box = node(sheet, 'fieldset');
    box.className = 'report-field';
    node(box, 'legend', field.label + (field.type === 'many' ? '（いくつでも）' : '（1つ）'));
    for (const [option, text] of field.options) {
      const label = node(box, 'label');
      const input = node(label, 'input');
      input.type = field.type === 'many' ? 'checkbox' : 'radio';
      input.name = `${task.id}-${field.id}`;
      input.value = option;
      input.checked = field.type === 'many' ? value[field.id]?.includes(option) ?? false : value[field.id] === option;
      label.append(' ' + text);
      input.onchange = () => {
        const chosen = [...box.querySelectorAll('input:checked')].map(item => item.value);
        const next = { ...(form.read(state.attempts[task.id].workspace) ?? {}) };
        if (chosen.length) next[field.id] = field.type === 'many' ? chosen : chosen[0]; else delete next[field.id];
        update('edit', { taskId: task.id, text: JSON.stringify(next) }, false);
      };
    }
  }
}

function renderTask(task) {
  const area = node(root, 'section');
  node(area, 'h2', task.title);
  const docs = panel(area, 'docs');
  node(docs, 'h3', '業務の説明');
  node(docs, 'p', task.instructions).className = 'report-brief';
  library?.render(docs, task);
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
  const [hint, label, go] = nextAction(task, attempt);
  const guideCard = node(area, 'section');
  guideCard.className = 'next-action';
  node(guideCard, 'strong', '次にすること');
  node(guideCard, 'p', hint);
  if (label) button(guideCard, label, go).className = 'study-main';
  if (!attempt) {
    node(area, 'p', task.instructions).className = 'report-brief';
    button(area, '開始', () => { act('start'); shell.reveal('chat'); }).className = 'study-main';
    return;
  }
  const review = panel(area, 'review');
  renderReport(review, task, attempt);
  const practice = pack.practice.get(task.id);
  const lesson = practice && withFrames(practice);
  const lessonData = pack.study?.get(task.id) ?? null;
  if (attempt.submissions && !pack.workspace.get(task.id) && !pack.forms?.has(task.id)) {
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
  const chat = panel(area, 'chat');
  study.render(chat, { task, attempt, study: lessonData, practice: lesson, actions: studyActions(task, lesson) });
  if (attempt.status === 'submitted') { button(review, '上司のレビューを受ける', () => act('review')).className = 'study-main'; return; }
  if (attempt.status === 'approved') return;
  if (task.allowedOperations) {
    const details = node(chat, 'details');
    node(details, 'summary', '公開ケースを見る');
    const examples = (pack.cases[task.id] ?? []).filter(item => item.public);
    node(details, 'pre', JSON.stringify(examples.map(({ input, expected }) => ({ input, expected })), null, 2));
  }
  const workspace = pack.workspace.get(task.id);
  if (workspace) {
    workbench.render({ area, task, workspace, code: pack.code?.get(task.id) ?? null, chat });
    if (task.id === 'CT-08') renderPulls(panelOf(area, 'git'), task);
  }
  if (pack.forms?.has(task.id)) renderForm(area, task, attempt);
  const sqlWork = pack.sqlWork?.get(task.id);
  if (sqlWork) sqlDesk.render({ area, task, work: sqlWork });
  const fields = sqlWork ? [] : planFields(task.planId ?? task.id, pack.variants);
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
  }  const networkJob = pack.networkJobs.get(task.id);
  if (networkJob) {
    const networkPanel = panel(area, 'network');
    const label = node(networkPanel, 'label', '仮想ネットワーク構成（JSON）');
    const config = node(label, 'textarea');
    config.value = attempt.workspace;
    const output = node(networkPanel, 'pre');
    output.setAttribute('aria-live', 'polite');
    const display = result => {
      output.textContent = result.stdout ?? (result.data ? JSON.stringify(result.data, null, 2) : problems[result.code] ?? result.code);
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
  }  if (!networkJob && !fields.length && !sqlWork && !task.networkConditions && !workspace && !pack.forms?.has(task.id)) {
    const editor = node(panel(area, task.id === 'CT-06' ? 'sql' : 'editor'), 'textarea');
    editor.setAttribute('aria-label', '作業領域');
    editor.value = attempt.workspace;
    editor.oninput = () => update('edit', { taskId: task.id, text: editor.value }, false);
  }
  if (!workspace && !pack.forms?.has(task.id) && (task.terminalConditions || task.networkConditions || task.role === 'programmer')) {
    const terminal = panel(area, 'terminal');
    const form = node(terminal, 'form');
    const input = node(node(form, 'label', '仮想端末 '), 'input');
    input.autocomplete = 'off';
    input.maxLength = 256;
    input.placeholder = task.networkConditions ? 'resolve web.lab.test' : 'pwd';
    node(form, 'button', '実行').type = 'submit';
    const output = node(terminal, 'pre');
    output.setAttribute('aria-live', 'polite');
    form.addEventListener('submit', event => {
      event.preventDefault();
      const result = update('command', { taskId: task.id, line: input.value }, false);
      output.textContent = result.data ? JSON.stringify(result.data, null, 2) : result.code;
      input.select();
    });
  }
  const help = node(chat, 'section');
  for (const choice of task.dialogue) {
    button(help, choice.label, () => act('talk', { choice: choice.id }));
    if (attempt.dialogue.includes(choice.id)) node(help, 'p', choice.reply);
  }
  for (const item of task.guidance.slice(0, attempt.guidance)) node(help, 'p', 'ヒント: ' + item.text);
  if (attempt.guidance < task.guidance.length) button(help, attempt.guidance ? `次のヒントをもらう（${attempt.guidance} / ${task.guidance.length}）` : 'ヒントをもらう', () => act('hint'));
  if (!pack.forms?.has(task.id)) button(review, '提出の前に確かめる（公開テスト）', () => {
    workbench.flush();
    const report = checkWorkspace(task, state.attempts[task.id], pack, true);
    check.replaceChildren();
    node(check, 'p', report.passed ? '公開テストは合格です。仕様書の条件も、もう一度見直しましょう。' : '公開テスト 要修正').className = report.passed ? 'result-ok' : 'result-ng';
    for (const item of report.cases ?? []) node(check, 'p', `${item.passed ? '✓' : '✗'} ${item.label ?? item.id}`);
    for (const comment of report.passed ? [] : report.comments ?? []) node(check, 'p', comment);
  });
  const check = node(review, 'div');
  check.setAttribute('aria-live', 'polite');
  button(review, attempt.submissions ? '再提出' : '提出', () => { workbench.flush(); act('submit'); }).className = 'study-main';
  const more = node(area, 'details');
  node(more, 'summary', '作業の控えと、やり直し');
  if (!task.networkConditions) button(more, 'スナップショット', () => act('snapshot'));
  attempt.snapshots.forEach((_, index) => button(more, '復元 ' + (index + 1), () => act('restoreSnapshot', { index })));
  button(more, '初期化', () => { workbench.release(); workbench.forget(task.id); sqlDesk.forget(task.id); act('reset'); });
  button(more, '中断', () => act('pause'));
}
const panelOf = (area, id) => area.querySelector(`[data-work-app="${id}"]`);

function renderPulls(pulls, task) {
  node(pulls, 'h3', '模擬 Pull Request');
  const number = node(node(pulls, 'label', 'PR 番号 '), 'input');
  number.type = 'number';
  number.value = '1';
  const results = node(pulls, 'pre');
  results.setAttribute('aria-live', 'polite');
  const pull = (type, extra) => {
    workbench.flush();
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
  catalog = addPracticalCurriculum(addProgrammerRevision(addAdvancedDbe(addTrialCurriculum(integrated, trial, dbeEngine), records, dbeEngine), programmer), { records, engine: dbeEngine });
  library = createLibrary({
    node, button, engine: dbeEngine, table,
    // 今の段階と職種の業務だけを開ける。ほかの業務は名前だけを見せる。
    taskInfo: id => ({ title: catalog.practical.tasks.find(item => item.id === id).title, open: Boolean(state) && scopedTasks(state, pack).some(item => item.id === id) }),
    openTask: id => { selectedTask = id; render(); shell.reveal('tasks'); },
  });
  pack = catalog;
  await refreshSlots().catch(() => { status.textContent = 'このブラウザーでは保存できません（プライベートウィンドウなど）。進行は、ファイルに書き出して残せます。'; });
  loadNpcDialogueCatalog().then(found => { talk.catalog = found; });
  render();
} catch (error) {
  status.textContent = error.message;
}
