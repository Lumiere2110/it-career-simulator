// 社内技術資料の画面。技術資料 20 テーマと用語集。試した結果は、業務にもセーブにも影響しない。
import { HANDBOOK } from '../content/handbook.mjs';
import { FIELDS, findTerm, GLOSSARY, searchGlossary } from '../content/glossary.mjs';
import { describeError } from '../programmer/code/run.mjs';
import { load, toGuest } from '../programmer/code/interpreter.mjs';
import { createWorkspaceAdapter } from '../virtual/adapter.mjs';
import { createEditor } from './code-editor.mjs';
import { sqlEnvironment } from './sql-task.mjs';

// 資料の中の端末。業務の端末とは別の、使い捨ての環境。
export function createTrialShell({ files, git }) {
  const cwd = git ? '/work/site' : '/work';
  const workspace = git ? { cwd, git: { root: cwd, commits: [{ key: 'base', author: '佐藤', message: '最初の版', files }], branches: { main: 'base' }, head: 'main' } } : { cwd, files };
  const adapter = createWorkspaceAdapter({ id: 'handbook', starter: { scenarioVersion: 1, workspace } }, { condition: { id: 'x', kind: 'all', conditions: [{ id: 'y', kind: 'file_exists', path: cwd }] }, feedback: {} });
  let state = adapter.create();
  return line => {
    const result = adapter.command(state, line);
    state = result.state;
    return { ok: result.code === 'OK' && !result.data.exitCode, text: result.code === 'OK' ? `${result.data.stdout}${result.data.stderr}` : `この命令は、ここでは使えません（${result.code}）。` };
  };
}
export function runTrialCode({ entry, input }, source) {
  let result;
  try { result = load(source).call(entry, toGuest(input)); } catch (error) { return { ok: false, text: describeError(error) }; }
  return { ok: result.code === 'OK', text: [...result.logs.map(log => log.text), result.code === 'OK' ? `結果 ${result.text}` : describeError(result.error)].join('\n') };
}

export function createLibrary({ node, button, engine, table, openTask, taskInfo }) {
  const own = { tab: 'handbook', theme: null, query: '', field: '', only: false, term: null };
  const sources = new Map();
  const answers = new Map();
  let place;

  function trialArea(parent, theme) {
    const { trial } = theme;
    node(parent, 'h3', '動かして試す');
    if (trial.kind === 'visual') { node(parent, 'p', 'この窓の下の方にある「視覚教材」で、通信の流れを1つずつ動かせます。'); return; }
    node(parent, 'p', 'ここで何をしても、業務やセーブには影響しません。');
    const output = document.createElement('div');
    output.setAttribute('aria-live', 'polite');
    const say = ({ ok, text }) => { node(output, 'pre', text || '（出力はありません）').className = ok ? '' : 'result-ng'; };
    if (trial.kind === 'shell') {
      let run = createTrialShell(trial);
      const list = node(parent, 'div');
      const enter = line => { node(output, 'p', `$ ${line}`).className = 'trial-line'; say(run(line)); output.scrollTop = output.scrollHeight; };
      for (const line of trial.lines) button(list, line, () => enter(line)).classList.add('trial-command');
      const form = node(parent, 'form');
      const input = node(node(form, 'label', '自分で打つ '), 'input');
      input.maxLength = 256; input.autocomplete = 'off';
      node(form, 'button', '実行').type = 'submit';
      form.onsubmit = event => { event.preventDefault(); if (input.value.trim()) enter(input.value); input.value = ''; };
      button(parent, '最初からやり直す', () => { run = createTrialShell(trial); output.replaceChildren(); });
      output.className = 'trial-output';
    } else {
      const start = trial.kind === 'sql' ? trial.sql : trial.code;
      if (trial.input) node(parent, 'p', `渡される値 input = ${JSON.stringify(trial.input)}`);
      const host = node(parent, 'div');
      let editor;
      const open = value => { host.replaceChildren(); editor = createEditor(host, { node, button, label: '試すコード', value, lines: 10, language: trial.kind === 'sql' ? 'sql' : 'js', tools: false }); editor.onChange(() => sources.set(theme.id, editor.value())); };
      open(sources.get(theme.id) ?? start);
      button(parent, '動かす', () => {
        output.replaceChildren();
        if (trial.kind === 'code') { say(runTrialCode(trial, editor.value())); return; }
        for (const item of sqlEnvironment(engine, trial.setup).sql('', editor.value()).output) { if (item.columns) table(output, item); else say({ ok: !item.failed, text: item.text }); }
      }).className = 'study-main';
      button(parent, '例に戻す', () => { sources.delete(theme.id); open(start); output.replaceChildren(); });
    }
    parent.append(output);
  }
  const tasksLine = (parent, ids) => {
    const box = node(parent, 'p', '関連する業務 ');
    for (const id of ids) { const { title, open } = taskInfo(id); if (open) button(box, `${id} ${title}`, () => openTask(id)); else node(box, 'span', `${id} ${title}（別の段階か職種） `); }
  };
  const termButtons = (parent, names) => { for (const name of names) button(parent, name, () => look(name)); };

  function drawTheme(area, theme) {
    button(area, '◀ 資料の一覧へ', () => { own.theme = null; draw(); });
    node(area, 'h2', theme.title);
    for (const text of theme.lead) node(area, 'p', text);
    node(area, 'h3', '実務では');
    node(area, 'p', theme.work);
    trialArea(area, theme);
    if (theme.visual && theme.trial.kind !== 'visual') node(area, 'p', 'この窓の下の方にある「視覚教材」でも、動きを見られます。');
    node(area, 'h3', '確認問題');
    node(area, 'p', theme.quiz.question);
    const reply = node(area, 'div');
    for (const [i, [text]] of theme.quiz.options.entries()) button(reply, text, () => { answers.set(theme.id, i); draw(); }).setAttribute('aria-pressed', String(answers.get(theme.id) === i));
    if (answers.has(theme.id)) { const at = answers.get(theme.id); node(area, 'p', `${at === theme.quiz.right ? '✓ その通りです。' : '✗ もう一度考えてみましょう。'}${theme.quiz.options[at][1]}`).className = at === theme.quiz.right ? 'result-ok' : 'result-ng'; }
    node(area, 'h3', '実物との違い');
    node(area, 'p', theme.differ);
    node(area, 'h3', '出てきた用語');
    termButtons(node(area, 'div'), theme.terms);
    tasksLine(area, theme.tasks);
  }
  function drawHandbook(area) {
    const theme = HANDBOOK.find(item => item.id === own.theme);
    if (theme) { drawTheme(area, theme); return; }
    let field;
    for (const item of HANDBOOK) {
      if (item.field !== field) { field = item.field; node(area, 'h3', field); }
      button(area, item.title, () => { own.theme = item.id; draw(); });
    }
  }
  function drawGlossary(area, task) {
    const form = node(area, 'div');
    const query = node(node(form, 'label', '探す言葉 '), 'input');
    query.type = 'search';
    query.value = own.query;
    const field = node(node(form, 'label', ' 分野 '), 'select');
    node(field, 'option', 'すべて').value = '';
    for (const name of FIELDS) node(field, 'option', name).value = name;
    field.value = own.field;
    const only = document.createElement('input');
    const list = node(area, 'div');
    if (task) { const label = node(form, 'label', ` ${task.id} に関係する語だけ `); only.type = 'checkbox'; only.checked = own.only; label.append(only); only.onchange = () => { own.only = only.checked; show(); }; }
    const show = () => {
      list.replaceChildren();
      const found = searchGlossary(own.query, { field: own.field, task: task && own.only ? task.id : '' });
      node(list, 'p', `${found.length} 語（全部で ${GLOSSARY.length} 語）`).className = 'study-count';
      for (const item of found) {
        const box = node(list, 'details');
        node(box, 'summary', item.term);
        box.open = own.term === item.term || (own.query !== '' && found.length <= 3);
        node(box, 'p', item.short);
        node(box, 'p', `使う場面: ${item.scene}`);
        node(box, 'p', `例: ${item.example}`);
        const themes = HANDBOOK.filter(theme => theme.terms.includes(item.term));
        if (themes.length) { const line = node(box, 'p', '技術資料 '); for (const theme of themes) button(line, theme.title, () => { own.tab = 'handbook'; own.theme = theme.id; draw(); }); }
        tasksLine(box, item.tasks);
      }
      list.querySelector('details[open]')?.scrollIntoView({ block: 'nearest' });
    };
    query.oninput = () => { own.query = query.value; own.term = null; show(); };
    field.onchange = () => { own.field = field.value; show(); };
    show();
  }
  function draw() {
    const { host, task } = place;
    host.replaceChildren();
    const tabs = node(host, 'div');
    tabs.className = 'code-tabs';
    for (const [id, name] of [['handbook', '技術資料'], ['glossary', '用語集']]) button(tabs, name, () => { own.tab = id; draw(); }).setAttribute('aria-pressed', String(id === own.tab));
    const area = node(host, 'div');
    if (own.tab === 'handbook') drawHandbook(area); else drawGlossary(area, task);
  }
  function look(name) {
    const found = findTerm(name);
    Object.assign(own, { tab: 'glossary', query: found ? found.term : name, field: '', only: false, term: found?.term ?? null });
    if (place) draw();
  }
  return { render(parent, task = null) { const host = node(parent, 'section'); host.className = 'library'; place = { host, task }; draw(); }, look };
}
