import { dbeIds, planFields, plannedSql } from './src/core/dbe-plans.mjs';
import { createIntegratedPack, integratedIds } from './src/core/virtual-pack.mjs';
import { createSqlJsEngine } from './src/virtual/db/engine-sqljs.mjs';
import { available, checkWorkspace, createGame, dispatch, restore, scopedTasks, serialize } from './src/core/game.mjs';

const root = document.querySelector('#app');
const status = document.querySelector('#status');
const stages = { onboarding: '入社', common: '共通研修', placement: '配属', specialty: '専門研修', work: '実務' };
let pack;
let state;
let selectedTask;
let selectedSlot = '1';
const statusNames = {
  working: '作業中', paused: '中断', submitted: '提出済み', revision: '要修正', approved: '承認済み',
};

function node(parent, tag, text) {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = text;
  parent.append(result);
  return result;
}

function button(parent, text, handler) {
  const control = node(parent, 'button', text);
  control.addEventListener('click', handler);
  return control;
}

function update(type, extra = {}, redraw = true) {
  const result = dispatch(state, { type, expectedRevision: state.revision, ...extra }, pack);
  state = result.state;
  status.textContent = result.code === 'OK' ? '' : result.code;
  if (redraw) render();
  return result;
}

const store = new Promise((resolve, reject) => {
  const request = indexedDB.open('it-career-simulator', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('slots');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

async function slot(mode, value) {
  const db = await store;
  const key = selectedSlot;
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('slots', mode);
    const records = transaction.objectStore('slots');
    const request = mode === 'readonly' ? records.get(key) : records.put(value, key);
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

function withSave(operation) {
  return async () => {
    try { await operation(); } catch (error) { status.textContent = '保存操作に失敗しました。' + error.message; }
  };
}

function render() {
  root.replaceChildren();
  const saves = node(root, 'section');
  const label = node(saves, 'label', 'セーブスロット ');
  const slots = node(label, 'select');
  for (const id of ['1', '2', '3']) node(slots, 'option', id).value = id;
  slots.value = selectedSlot;
  slots.onchange = () => { selectedSlot = slots.value; };
  button(saves, '新規ゲーム', () => {
    state = createGame({ mode: 'player', pack }); selectedTask = undefined; render();
  });
  button(saves, '技術検証を開始', () => {
    state = createGame({ mode: 'technical', pack }); selectedTask = undefined; render();
  });
  button(saves, '読み込む', withSave(async () => {
    const data = await slot('readonly');
    if (data === undefined) { status.textContent = '空のスロットです。'; return; }
    state = restore(data, pack);
    selectedTask = undefined;
    status.textContent = '読み込みました。';
    render();
  }));
  if (!state) return;
  button(saves, '保存する', withSave(async () => {
    await slot('readwrite', serialize(state)); status.textContent = '保存しました。';
  }));
  const flow = node(root, 'section');
  node(flow, 'h2', stages[state.phase]);
  if (state.phase === 'placement') {
    for (const role of pack.roles) button(flow, role.name, () => update('selectRole', { role: role.id }));
  }
  const roleName = pack.roles.find(role => role.id === state.role)?.name;
  if (roleName) node(flow, 'p', roleName);
  if (state.phase !== 'work') button(flow, '次の段階へ', () => {
    selectedTask = undefined; update('advance');
  });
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
    for (const project of pack.projects) {
      const projectArea = node(root, 'section');
      node(projectArea, 'h2', project.id + ' ' + project.title);
      for (const deliverable of project.deliverables.filter(item => item.role !== state.role)) {
        const id = project.id + ':' + deliverable.id;
        const artifact = state.artifacts.find(item => item.id === id);
        if (artifact) {
          node(projectArea, 'h3', deliverable.title);
          node(projectArea, 'pre', artifact.data);
        } else {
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
  node(area, 'p', task.instructions);
  const act = (type, extra) => update(type, { taskId: task.id, ...extra });
  const attempt = state.attempts[task.id];
  if (!available(state, task, pack)) { node(area, 'p', '前提業務の承認が必要です。'); return; }
  if (!attempt) { button(area, '開始', () => act('start')); return; }
  if (attempt.report) {
    node(area, 'p', '評価 ' + (attempt.report.passed ? '合格' : '要修正') + '・' + attempt.report.code);
    for (const comment of attempt.report.comments ?? []) node(area, 'p', comment);
  }
  if (attempt.status === 'paused') { button(area, '再開', () => act('resume')); return; }
  if (attempt.status === 'submitted') { button(area, '上司のレビューを受ける', () => act('review')); return; }
  if (attempt.status === 'approved') return;
  const workspace = pack.workspace.get(task.id);
  if (workspace) {
    const files = node(area, 'section');
    const path = node(node(files, 'label', '仮想ファイルのパス '), 'input');
    const text = node(files, 'textarea');
    text.setAttribute('aria-label', '仮想ファイルの内容');
    button(files, 'ファイルを開く', () => {
      const result = workspace.readFile(state.attempts[task.id].virtualState, path.value);
      if (result.code === 'OK') text.value = result.data.text;
      status.textContent = result.code;
    });
    button(files, 'ファイルへ書き込む', () => update('writeVirtualFile', {
      taskId: task.id, path: path.value, text: text.value,
    }, false));
    if (task.id === 'CT-08') {
      const pulls = node(area, 'section');
      node(pulls, 'h3', '模擬 Pull Request');
      const number = node(node(pulls, 'label', 'PR 番号 '), 'input');
      number.type = 'number';
      number.value = '1';
      const results = node(pulls, 'pre');
      results.setAttribute('aria-live', 'polite');
      const pull = (type, extra) => {
        const result = update(type, { taskId: task.id, ...extra }, false);
        results.textContent = result.data ? JSON.stringify(result.data, null, 2) : result.code;
      };
      button(pulls, '模擬 PR を作成', () => pull('openVirtualPull', {
        pull: { source: 'feature/color', target: 'main', title: 'サイトの色を変更' },
      }));
      button(pulls, '模擬レビューを依頼', () => pull('requestVirtualReview', { number: Number(number.value) }));
      button(pulls, '模擬 PR を統合', () => pull('mergeVirtualPull', { number: Number(number.value) }));
    }
  }
  const fields = planFields(task.id);
  if (fields.length) {
    const controls = node(area, 'fieldset');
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
    node(area, 'h3', '生成されたSQL');
    const preview = node(area, 'pre');
    const display = text => {
      preview.textContent = plannedSql(task.id, text) ?? 'すべての項目を選ぶと表示されます。';
    };
    display(attempt.workspace);
    for (const [, select] of inputs) {
      select.onchange = () => {
        const text = JSON.stringify(Object.fromEntries(inputs.map(([id, input]) => [id, input.value])));
        const result = update('edit', { taskId: task.id, text }, false);
        if (result.code === 'OK') display(text);
      };
    }
  }
  if (!fields.length && !task.networkConditions && !workspace) {
    const editor = node(area, 'textarea');
    editor.setAttribute('aria-label', '作業領域');
    editor.value = attempt.workspace;
    editor.oninput = () => update('edit', { taskId: task.id, text: editor.value }, false);
  }
  if (workspace || task.terminalConditions || task.networkConditions || task.role === 'programmer') {
    const form = node(area, 'form');
    const label = node(form, 'label', '仮想端末 ');
    const input = node(label, 'input');
    input.autocomplete = 'off';
    input.maxLength = 256;
    input.placeholder = task.networkConditions ? 'resolve web.lab.test' : 'pwd';
    node(form, 'button', '実行').type = 'submit';
    const output = node(area, 'pre');
    output.setAttribute('aria-live', 'polite');
    form.addEventListener('submit', event => {
      event.preventDefault();
      const result = update('command', { taskId: task.id, line: input.value }, false);
      output.textContent = result.data ? JSON.stringify(result.data, null, 2) : result.code;
      input.select();
    });
  }
  for (const choice of task.dialogue) {
    button(area, choice.label, () => act('talk', { choice: choice.id }));
    if (attempt.dialogue.includes(choice.id)) node(area, 'p', choice.reply);
  }
  for (const item of task.guidance.slice(0, attempt.guidance)) node(area, 'p', item.text);
  button(area, '指導を受ける', () => act('hint'));
  button(area, '公開テスト', () => {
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
  button(area, attempt.submissions ? '再提出' : '提出', () => act('submit'));
}

try {
  const response = await fetch('./fixtures/foundation-pack.json');
  if (!response.ok) throw new Error('教材を読み込めませんでした。');
  const base = await response.json();
  const lessonsResponse = await fetch('./fixtures/terminal-lessons.json');
  if (!lessonsResponse.ok) throw new Error('共通研修の教材を読み込めませんでした。');
  const networkResponse = await fetch('./fixtures/network-lessons.json');
  if (!networkResponse.ok) throw new Error('仮想ネットワークの教材を読み込めませんでした。');
  async function loadRecord(id, type) {
    const response = await fetch('/src/virtual/training/' + type + '/' + id + '.json');
    if (!response.ok) throw new Error(id + ' の教材を読み込めませんでした。');
    return response.json();
  }
  const records = new Map(await Promise.all([...integratedIds, ...dbeIds].map(async id => [id, {
    task: await loadRecord(id, 'tasks'), cases: await loadRecord(id, 'cases'),
  }])));
  const sql = await globalThis.initSqlJs({ locateFile: () => '/sqlite/sql-wasm.wasm' });
  pack = createIntegratedPack(base, await lessonsResponse.json(), await networkResponse.json(),
    records, createSqlJsEngine(sql));
  render();
} catch (error) {
  status.textContent = error.message;
}
