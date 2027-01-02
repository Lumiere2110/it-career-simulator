// SQL 管理。自分で書いた SQL を、練習用の DB で動かして確かめる。提出すると、別のデータで評価する。
// 練習用の DB は画面を開いている間だけのもの。書いた SQL は、業務の作業として保存される。
import { createWorkbench } from '../virtual/db/workbench.mjs';
import { createEditor } from './code-editor.mjs';

const PAGES = [['run', '実行結果'], ['tables', '表とデータ'], ['design', '設計（ER 図・定義書・索引）'], ['diff', '最初との違い'], ['history', '履歴'], ['backup', '控えと CSV']];
const ROWS = 50;
const text = value => value === null ? 'NULL' : String(value);

export function createSqlDesk({ node, button, panel, dispatch, attemptOf, say }) {
  const memory = new Map();
  function keep(task, work) {
    if (!memory.has(task.id)) memory.set(task.id, { bench: createWorkbench(work.engine, work.definitions), step: work.steps?.[0].id ?? 'main', page: 'run', result: null, table: null, tablePage: 0, csv: '' });
    return memory.get(task.id);
  }
  function grid(parent, columns, rows, limit = ROWS) {
    const wrap = node(parent, 'div');
    wrap.className = 'sql-table';
    const table = node(wrap, 'table');
    const head = node(table, 'tr');
    for (const column of columns) node(head, 'th', column);
    for (const row of rows.slice(0, limit)) { const line = node(table, 'tr'); for (const value of row) node(line, 'td', text(value)).className = value === null ? 'sql-null' : ''; }
    node(parent, 'p', rows.length > limit ? `${rows.length} 行のうち、先頭の ${limit} 行を表示しています。` : `${rows.length} 行`).className = 'study-count';
  }
  const trouble = (parent, problem) => {
    const box = node(parent, 'div');
    box.className = 'result-ng';
    node(box, 'strong', `${problem.title}（${problem.code}）`);
    if (problem.message) node(box, 'pre', problem.message);
    if (problem.hint) node(box, 'p', problem.hint);
    if (problem.recovery) node(box, 'p', problem.recovery);
  };

  function render({ area, task, work }) {
    const own = keep(task, work);
    const { bench } = own;
    const desk = panel(area, 'sql');
    const parts = () => work.read(attemptOf(task.id).workspace) ?? Object.fromEntries((work.steps ?? [{ id: 'main' }]).map(({ id }) => [id, '']));
    const bar = node(desk, 'div');
    bar.className = 'code-tabs';
    const prompt = node(desk, 'p');
    prompt.className = 'report-brief';
    const place = node(desk, 'div');
    const actions = node(desk, 'div');
    const state = node(desk, 'p');
    state.setAttribute('role', 'status');
    const pages = node(desk, 'div');
    pages.className = 'code-tabs';
    const output = node(desk, 'div');
    output.setAttribute('aria-live', 'polite');
    let editor;

    function drawEditor() {
      bar.replaceChildren();
      for (const step of work.steps ?? []) button(bar, step.title, () => { own.step = step.id; drawEditor(); }).setAttribute('aria-pressed', String(step.id === own.step));
      prompt.textContent = work.steps?.find(step => step.id === own.step)?.prompt ?? '';
      place.replaceChildren();
      editor = createEditor(place, { node, button, language: 'sql', lines: 12, label: work.steps ? `${work.steps.find(step => step.id === own.step).title}の SQL` : '提出する SQL', value: parts()[own.step] });
      editor.onChange(() => {
        const result = dispatch('edit', { taskId: task.id, text: work.write({ ...parts(), [own.step]: editor.value() }) }, false);
        if (result.code !== 'OK') say('SQL が長すぎるため、保存できません。');
      });
      editor.element.addEventListener('keydown', event => { if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); run(); } });
    }
    // 選択している範囲があれば、そこだけを動かす。
    const chosen = () => { const { selectionStart: from, selectionEnd: to, value } = editor.element; return from < to ? value.slice(from, to) : value; };
    const show = (page, result = own.result) => { own.page = page; own.result = result; draw(); };
    function run() {
      if (work.locks) { show('run', { locks: work.simulate(attemptOf(task.id).workspace) }); return; }
      show('run', { run: bench.execute(chosen()) });
    }
    function runAll() {
      bench.reset();
      let result;
      for (const { id } of work.steps) { result = bench.execute(parts()[id]); if (result.code !== 'OK') break; }
      show('run', { run: result, note: '練習用の DB を最初に戻してから、全部の手順を順に実行しました。' });
    }
    button(actions, work.locks ? '2つの取引を同時に動かす（Ctrl+Enter）' : '実行（Ctrl+Enter）', run).className = 'study-main';
    if (work.steps && !work.locks) button(actions, '最初から全部の手順を実行', runAll);
    if (!work.locks) {
      button(actions, '実行計画を見る', () => show('run', { plan: bench.plan(chosen()) }));
      button(actions, '変わる行を先に調べる', () => show('run', { preview: bench.preview(chosen()) }));
    }
    button(actions, '練習用の DB を最初に戻す', () => { const { code } = bench.reset(); own.result = null; draw(); say(code === 'OK' ? '練習用の DB を、最初の状態に戻しました。書いた SQL は変わりません。' : '戻せませんでした。'); });

    function drawRun() {
      const { run: result, plan, preview, locks, note } = own.result ?? {};
      if (!own.result) { node(output, 'p', '実行すると、結果がここに出ます。範囲を選んで実行すると、選んだ所だけが動きます。ここで何をしても、提出したことにはなりません。'); return; }
      if (note) node(output, 'p', note);
      if (locks) {
        if (locks.code !== 'OK') { trouble(output, { code: locks.code, title: '取引を読み取れません', hint: '使える文は BEGIN、UPDATE、SELECT … FOR UPDATE、SELECT、COMMIT です。', message: locks.session ? `取引 ${locks.session}` : '' }); return; }
        node(output, 'p', locks.deadlock ? '✗ デッドロックになる順番が見つかりました。' : `✓ 起こりうる ${locks.states} 通りの状態を調べ、デッドロックはありませんでした。`).className = locks.deadlock ? 'result-ng' : 'result-ok';
        if (locks.trace?.length) grid(output, ['取引', '動き', '行', '持っている取引'], locks.trace.map(({ session, event, row, holder }) => [session, event, row, holder ?? '—']));
        return;
      }
      if (plan) {
        if (plan.code !== 'OK') { trouble(output, plan.diagnosis ?? plan); return; }
        const list = (parent, nodes) => { const items = node(parent, 'ul'); for (const item of nodes) { const line = node(items, 'li'); node(line, 'code', item.detail); if (item.note) node(line, 'span', '　' + item.note); if (item.children.length) list(line, item.children); } };
        list(output, plan.nodes);
        node(output, 'p', plan.warnings.length ? '見直す点: ' + plan.warnings.map(item => item.target ? `${item.target}（${item.note}）` : item.note).join(' ') : '見直す点は見つかりませんでした。');
        return;
      }
      if (preview) {
        if (preview.code !== 'OK') { trouble(output, preview.title ? preview : { ...preview, title: '先に調べられるのは、INSERT、UPDATE、DELETE の文1つです', hint: '変更の文だけを選択してから押してください。' }); return; }
        node(output, 'p', `実行すると ${preview.total} 行が変わります。まだ変えていません。`);
        if (preview.tables.length) grid(output, ['表', '全部の行', '追加', '変更', '削除'], preview.tables.map(item => [item.table, item.rowCount, item.inserted, item.updated, item.deleted]));
        for (const warning of preview.warnings) node(output, 'p', '注意: ' + warning.text).className = 'result-ng';
        return;
      }
      for (const item of result.results) {
        if (item.code !== 'OK') continue;
        if (item.columns?.length) grid(output, item.columns, item.rows);
        else node(output, 'p', item.kind === 'change' ? `✓ ${item.changes} 行を変えました。` : `✓ ${item.sql.replace(/\s+/g, ' ').slice(0, 60)}`).className = 'result-ok';
        if (item.truncated) node(output, 'p', '結果が多いため、途中までを表示しています。');
      }
      if (result.diagnosis) trouble(output, result.diagnosis);
      if (result.notes?.length) {
        const more = node(output, 'details');
        node(more, 'summary', 'PostgreSQL との違い');
        for (const line of result.notes) node(more, 'p', line);
      }
    }
    function drawTables() {
      const { tables, views = [] } = bench.catalog();
      if (!tables.length) node(output, 'p', 'まだ表がありません。');
      for (const { name, rowCount } of tables) button(output, `${name}（${rowCount} 行）`, () => { own.table = name; own.tablePage = 0; draw(); }).setAttribute('aria-pressed', String(name === own.table));
      for (const view of views) node(output, 'p', `VIEW ${view.name}`);
      const table = tables.find(item => item.name === own.table);
      if (!table) return;
      grid(output, ['列', '型', '必須', '主キー', '初期値'], table.columns.map(column => [column.name, column.type, column.notNull ? '必須' : '', column.primaryKey ? '主キー' : '', column.defaultValue ?? '']));
      const found = bench.records(own.table, { page: own.tablePage, size: 20 });
      if (found.code !== 'OK') return;
      grid(output, found.columns, found.rows);
      if (found.total > 20) {
        button(output, '◀ 前の20行', () => { own.tablePage -= 1; draw(); }).disabled = own.tablePage === 0;
        button(output, '次の20行 ▶', () => { own.tablePage += 1; draw(); }).disabled = (own.tablePage + 1) * 20 >= found.total;
      }
    }
    function drawDesign() {
      const diagram = bench.diagram();
      if (diagram.code !== 'OK') { trouble(output, diagram); return; }
      node(output, 'h4', 'ER 図');
      drawEr(output, diagram);
      const { tables = [], text: document = '' } = bench.definitions();
      const more = node(output, 'details');
      node(more, 'summary', `テーブル定義書（${tables.length} 件）`);
      node(more, 'pre', document);
      const { findings } = bench.indexes();
      node(output, 'h4', '索引の点検');
      node(output, 'p', findings.length ? '' : '気になる索引はありません。');
      for (const item of findings) node(output, 'p', '・' + item.text);
    }
    function drawDiff() {
      const found = bench.compare();
      if (found.code !== 'OK') { trouble(output, found); return; }
      node(output, 'p', found.data.length ? `練習用の DB は、最初の状態から ${found.data.length} か所が変わっています。` : '行のデータは、最初の状態と同じです。');
      const kinds = { inserted: '追加', deleted: '削除', updated: '変更', table_added: '表の追加', table_dropped: '表の削除', columns_changed: '列の変更' };
      const line = row => row ? Object.entries(row).map(([name, value]) => `${name}=${text(value)}`).join('、') : '';
      if (found.data.length) grid(output, ['表', '種類', '変わる前', '変わった後'], found.data.map(change => [change.table, kinds[change.type] ?? change.type,
        change.type === 'updated' ? line(Object.fromEntries(change.columns.map(name => [name, change.row[name]]))) : change.type === 'inserted' ? '' : line(change.row), change.type === 'updated' ? line(Object.fromEntries(change.columns.map(name => [name, change.next[name]]))) : change.type === 'inserted' ? line(change.row) : '']));
      node(output, 'h4', '表の構造');
      const objects = { table: '表', column: '列', index: '索引', trigger: 'トリガー', constraint: '制約', view: 'VIEW' };
      const types = { added: '追加', removed: '削除', changed: '変更' };
      if (found.schema.length) grid(output, ['種類', '表', '名前', '変化'], found.schema.map(item => [objects[item.object] ?? item.object, item.table ?? '', item.name, types[item.type]]));
      else node(output, 'p', '表、列、索引、制約は、最初の状態と同じです。');
    }
    function drawHistory() {
      const { entries } = bench.history();
      if (!entries.length) { node(output, 'p', 'まだ、何も実行していません。'); return; }
      for (const entry of entries.toReversed().slice(0, 40)) {
        const box = node(output, 'div');
        box.className = entry.code === 'OK' ? 'result-ok' : 'result-ng';
        node(box, 'pre', entry.sql);
        node(box, 'span', `${entry.code === 'OK' ? '成功' : entry.code}${entry.rows === null ? '' : `・${entry.rows} 行`}${entry.changes ? `・変更 ${entry.changes} 行` : ''} `);
        button(box, 'この SQL をエディターの最後に足す', () => { editor.set(`${editor.value().trimEnd()}\n${entry.sql}`.trimStart()); editor.element.dispatchEvent(new Event('input', { bubbles: true })); editor.element.focus(); });
      }
    }
    function drawBackup() {
      const { backups } = bench.backups();
      button(output, '今の DB の控えを取る', () => { const { code, title } = bench.backup(`${backups.length + 1} 回目の控え`); say(code === 'OK' ? '控えを取りました。' : title ?? '控えを取れませんでした。取引を終えてから、もう一度試してください。'); draw(); });
      for (const item of backups) { const line = node(output, 'p', `${item.label}（${item.size} 文字） `); button(line, 'この控えに戻す', () => { const { code, title } = bench.restoreBackup(item.id); say(code === 'OK' ? '控えの状態に戻しました。' : title); draw(); }); }
      node(output, 'p', '控えは練習用です。ページを読み込み直すと消えます。');
      const { tables } = bench.catalog();
      if (!tables.length) return;
      const label = node(output, 'label', '表 ');
      const select = node(label, 'select');
      for (const { name } of tables) node(select, 'option', name).value = name;
      const area = node(node(output, 'label', 'CSV '), 'textarea');
      area.rows = 6;
      area.value = own.csv;
      area.oninput = () => { own.csv = area.value; };
      button(output, '表を CSV にする', () => { const found = bench.exportCsv(`SELECT * FROM "${select.value}"`); if (found.code === 'OK') { own.csv = found.csv; area.value = found.csv; } else trouble(output, found); });
      button(output, 'CSV を表に取り込む', () => { const found = bench.importCsv(select.value, area.value); if (found.code === 'OK') { say(`${found.imported} 行を取り込みました。`); draw(); } else trouble(output, { ...found, hint: `${found.line ? found.line + ' 行目。' : ''}${found.hint ?? ''}` }); });
    }
    function draw() {
      const { open, savepoints = [] } = bench.transaction();
      state.textContent = work.locks ? '' : open ? `取引の途中です。COMMIT で確定、ROLLBACK で取り消します。${savepoints.length ? '戻れる地点: ' + savepoints.join('、') : ''}` : '練習用の DB（SQLite・取引は開いていません）';
      state.className = open ? 'result-ng' : 'study-count';
      pages.replaceChildren();
      for (const [id, name] of PAGES) if (!work.locks || ['run', 'tables'].includes(id)) button(pages, name, () => show(id)).setAttribute('aria-pressed', String(id === own.page));
      output.replaceChildren();
      ({ run: drawRun, tables: drawTables, design: drawDesign, diff: drawDiff, history: drawHistory, backup: drawBackup })[own.page]();
    }
    drawEditor();
    draw();
  }

  return { render, forget(id) { for (const key of id ? [id] : [...memory.keys()]) { memory.get(key)?.bench.close(); memory.delete(key); } } };
}

// ER 図。表を箱、外部キーを線で描く。
function drawEr(parent, { entities, relations }) {
  const NS = 'http://www.w3.org/2000/svg';
  const make = (target, tag, attributes, content) => { const item = document.createElementNS(NS, tag); for (const [name, value] of Object.entries(attributes)) item.setAttribute(name, value); if (content !== undefined) item.textContent = content; target.append(item); return item; };
  const boxes = new Map();
  const [WIDTH, GAP, ROW] = [210, 70, 18];
  const columns = Math.max(1, Math.min(3, Math.ceil(Math.sqrt(entities.length))));
  const heights = [];
  entities.forEach((entity, i) => {
    const row = Math.floor(i / columns);
    heights[row] = Math.max(heights[row] ?? 0, (entity.attributes.length + 1) * ROW + 12);
  });
  entities.forEach((entity, i) => {
    const row = Math.floor(i / columns);
    boxes.set(entity.name, { x: 10 + (i % columns) * (WIDTH + GAP), y: 10 + heights.slice(0, row).reduce((sum, height) => sum + height + 40, 0), height: (entity.attributes.length + 1) * ROW + 12 });
  });
  const width = 20 + columns * WIDTH + (columns - 1) * GAP;
  const height = 20 + heights.reduce((sum, item) => sum + item + 40, 0);
  const wrap = document.createElement('div');
  wrap.className = 'sql-er-wrap';
  parent.append(wrap);
  const svg = make(wrap, 'svg', { viewBox: `0 0 ${width} ${height}`, width, height, role: 'img', class: 'sql-er', 'aria-label': relations.length ? relations.map(item => `${item.from} は ${item.to} を参照`).join('、') : '表どうしの参照はありません' });
  for (const { from, to } of relations) {
    const [a, b] = [boxes.get(from), boxes.get(to)];
    if (!a || !b) continue;
    const [left, right] = a.x <= b.x ? [a, b] : [b, a];
    const same = a.x === b.x;
    const start = same ? [a.x + WIDTH / 2, Math.min(a.y, b.y) + (a.y < b.y ? a : b).height] : [left.x + WIDTH, left.y + 20];
    const end = same ? [a.x + WIDTH / 2, Math.max(a.y, b.y)] : [right.x, right.y + 20];
    make(svg, 'path', { d: `M${start} C${same ? [start[0], start[1] + 20] : [start[0] + GAP / 2, start[1]]} ${same ? [end[0], end[1] - 20] : [end[0] - GAP / 2, end[1]]} ${end}`, class: 'er-line' });
    const child = item => item.child?.max === 1 ? '1' : '多';
    const many = same ? (a.y < b.y ? start : end) : a === left ? start : end;
    const single = many === start ? end : start;
    make(svg, 'text', { x: many[0] + (many === end && !same ? -16 : 5), y: many[1] + (many === start ? 14 : -5), class: 'er-mark' }, child(relations.find(item => item.from === from && item.to === to)));
    make(svg, 'text', { x: single[0] + (single === end && !same ? -16 : 5), y: single[1] + (single === start ? 14 : -5), class: 'er-mark' }, '1');
  }
  for (const entity of entities) {
    const { x, y, height: tall } = boxes.get(entity.name);
    make(svg, 'rect', { x, y, width: WIDTH, height: tall, rx: 4, class: 'er-box' });
    make(svg, 'text', { x: x + 8, y: y + 15, class: 'er-name' }, entity.name);
    entity.attributes.forEach((column, i) => make(svg, 'text', { x: x + 8, y: y + 15 + (i + 1) * ROW, class: 'er-column' }, `${column.primaryKey ? '🔑 ' : ''}${column.name} ${column.type ?? ''}`));
  }
}
