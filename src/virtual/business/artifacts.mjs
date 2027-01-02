// 業務の成果物。8種類の中身と版を、業務ごとにまとめて持つ。画面は持たない。
//
//   let state = createArtifacts('DBE-12', ['sql_file', 'procedure', 'rollback']);
//   ({ state } = actArtifact(state, { type: 'save', kind: 'procedure', content: {...} }));
//   ({ state } = actArtifact(state, { type: 'submit', kind: 'procedure' }));
//
// 保存するたびに版が増え、提出した版はそのまま残る。受け取り（承認）は、ゲーム基盤の結果を { type: 'review' } で写すだけ。
// inspectArtifact() は書き漏れと食い違いを見つける。文章のよしあしは判断しない。時刻は持たず、seq が起きた順。
import { classify, splitStatements } from '../db/statements.mjs';

export const ARTIFACT_LIMITS = { versions: 30, length: 200_000, text: 4000, items: 300 };
export const ARTIFACT_KINDS = {
  sql_file: 'SQL ファイル', table_definition: 'テーブル定義書', er_diagram: 'ER 図', test_result: 'テスト結果',
  change_diff: '変更差分', incident_report: '障害報告書', procedure: '作業手順書', rollback: '切り戻し手順書',
};
const text = value => typeof value === 'string' && value.length <= ARTIFACT_LIMITS.text;
const list = (value, each) => Array.isArray(value) && value.length <= ARTIFACT_LIMITS.items && value.every(each);
const shape = (value, fields) => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(name => Object.hasOwn(fields, name)) && Object.entries(fields).every(([name, check]) => check(value[name]));
const maybe = check => value => value === undefined || value === null || check(value);
const number = value => Number.isSafeInteger(value) && value >= 0;
const flag = value => typeof value === 'boolean';
const step = value => shape(value, { text, sql: maybe(value_ => typeof value_ === 'string' && value_.length <= 20_000), check: text });

// 中身の形。作りかけを保存できるように、文字は空でもよい。足りない所は inspect が見つける。
const SHAPES = {
  sql_file: value => shape(value, { name: text, text: item => typeof item === 'string' && item.length <= 65_536 }),
  table_definition: value => shape(value, { tables: items => list(items, table => shape(table, { name: text, summary: text, columns: columns => list(columns, column => shape(column, { name: text, type: text, required: flag, key: maybe(number), references: maybe(text), note: text })) })) }),
  er_diagram: value => shape(value, { entities: items => list(items, text), relations: items => list(items, line => shape(line, { from: text, columns: names => list(names, text), to: text, parentMin: number, childMax: maybe(number) })) }),
  test_result: value => shape(value, { items: items => list(items, item => shape(item, { title: text, kind: kind => ['normal', 'abnormal', 'boundary', 'volume', 'procedure'].includes(kind), expected: text, actual: text, passed: flag })) }),
  change_diff: value => shape(value, { reason: text, schema: items => list(items, text), data: items => list(items, item => shape(item, { table: text, inserted: number, updated: number, deleted: number })) }),
  incident_report: value => shape(value, { title: text, symptom: text, impact: text, facts: items => list(items, text), cause: text, evidence: items => list(items, text), temporary: text, permanent: text, recovery: text, prevention: text }),
  procedure: value => shape(value, { purpose: text, prepare: items => list(items, text), steps: items => list(items, step), finish: text, stop: text }),
  rollback: value => shape(value, { trigger: text, limit: text, steps: items => list(items, step), verify: text }),
};
const EMPTY = {
  sql_file: { name: 'work.sql', text: '' }, table_definition: { tables: [] }, er_diagram: { entities: [], relations: [] }, test_result: { items: [] }, change_diff: { reason: '', schema: [], data: [] },
  incident_report: { title: '', symptom: '', impact: '', facts: [], cause: '', evidence: [], temporary: '', permanent: '', recovery: '', prevention: '' },
  procedure: { purpose: '', prepare: [], steps: [], finish: '', stop: '' }, rollback: { trigger: '', limit: '', steps: [], verify: '' },
};
export const emptyArtifact = kind => structuredClone(EMPTY[kind]);

// 書き漏れ。{ where, hint } の並び。空なら、提出してよい形。
export function inspectArtifact(kind, content) {
  const found = [];
  const need = (value, where, hint) => { if (Array.isArray(value) ? !value.length : !String(value ?? '').trim()) found.push({ where, hint }); };
  const steps = (items, where) => {
    need(items, where, '手順を、1つの操作ごとに分けて書きます。');
    items.forEach((item, i) => { need(item.text, `${where} ${i + 1}`, '何をするかを書きます。'); need(item.check, `${where} ${i + 1}の確認`, 'うまくいったことを、何を見て判断するかを書きます。'); });
  };
  const readable = (sql, where) => { const bad = splitStatements(sql).map(classify).find(item => item.code !== 'OK'); if (bad) found.push({ where, hint: `この環境では実行できない SQL があります（${bad.subject}）。` }); };
  const inspect = {
    sql_file() { need(content.text, 'SQL', 'SQL を書きます。'); if (!/^[\w.-]+\.sql$/.test(content.name)) found.push({ where: 'ファイル名', hint: '英数字の名前に .sql を付けます。' }); if (content.text.trim()) readable(content.text, 'SQL'); },
    table_definition() { need(content.tables, '表', '表を1つ以上書きます。'); for (const table of content.tables) { need(table.summary, `${table.name} の説明`, '何の1件を1行にした表かを書きます。'); need(table.columns, `${table.name} の列`, '列を書きます。'); for (const column of table.columns) need(column.note, `${table.name}.${column.name}`, '列の意味、単位、空のときの意味を書きます。'); if (!table.columns.some(column => column.key)) found.push({ where: `${table.name} の主キー`, hint: '行を1つに決める列を示します。' }); } },
    er_diagram() { need(content.entities, '表', '表を1つ以上書きます。'); for (const line of content.relations) for (const name of [line.from, line.to]) if (!content.entities.includes(name)) found.push({ where: `${line.from} から ${line.to} への線`, hint: `${name} が図にありません。` }); },
    test_result() {
      need(content.items, '確認した項目', '確かめたことを書きます。');
      for (const item of content.items) { need(item.expected, `${item.title} の期待`, '動かす前に、正しい結果を決めておきます。'); need(item.actual, `${item.title} の結果`, '実際の結果を、そのまま書きます。'); if (!item.passed) found.push({ where: item.title, hint: 'まだ失敗しています。直すか、残す理由を相談します。' }); }
      if (content.items.length && !content.items.some(item => item.kind !== 'normal')) found.push({ where: '確認の観点', hint: '異常な値や、境目の値も確かめます。' });
    },
    change_diff() { need(content.reason, '変更の理由', '何のための変更かを書きます。'); if (!content.schema.length && !content.data.length) found.push({ where: '変更の内容', hint: '変わった表と、行の数を書きます。' }); },
    incident_report() {
      const labels = { title: '題名', symptom: '症状', impact: '影響', facts: '分かった事実', cause: '原因', evidence: '根拠', temporary: '暫定対応', permanent: '恒久対応', recovery: '復旧確認', prevention: '再発防止' };
      for (const [name, label] of Object.entries(labels)) need(content[name], label, { impact: 'だれが、どれくらいの間、何ができなかったかを書きます。', prevention: '「気を付ける」ではなく、仕組みで防ぐ方法を書きます。' }[name] ?? `${label}を書きます。`);
    },
    procedure() { need(content.purpose, '目的', '何のための作業かを書きます。'); need(content.prepare, '作業の前の準備', '控えを取る、件数を数えるなど、始める前にすることを書きます。'); steps(content.steps, '手順'); need(content.finish, '終わりの確認', '作業が終わったと言える状態を書きます。'); need(content.stop, '中止の条件', 'どうなったら作業をやめて戻すかを書きます。'); },
    rollback() { need(content.trigger, '切り戻す条件', 'どうなったら戻すかを書きます。'); need(content.limit, '戻せる期限', 'いつまで、どの段階まで戻せるかを書きます。'); steps(content.steps, '手順'); need(content.verify, '戻った後の確認', '元に戻ったことを、何で確かめるかを書きます。'); },
  };
  inspect[kind]();
  for (const [i, item] of (['procedure', 'rollback'].includes(kind) ? content.steps : []).entries()) if (item.sql?.trim()) readable(item.sql, `手順 ${i + 1}の SQL`);
  return found;
}

// 成果物どうしの食い違い。両方が提出できる形のときだけ比べる。
export function crossCheck(state) {
  const latest = kind => state.items[kind]?.versions.at(-1)?.content;
  const found = [];
  const [definition, er, diff, procedure, rollback] = ['table_definition', 'er_diagram', 'change_diff', 'procedure', 'rollback'].map(latest);
  const names = definition?.tables.map(table => table.name.toLowerCase());
  if (names?.length && er?.entities.length) {
    const drawn = er.entities.map(name => name.toLowerCase());
    for (const name of names.filter(item => !drawn.includes(item))) found.push({ where: 'ER 図', hint: `テーブル定義書の ${name} が、ER 図にありません。` });
    for (const name of drawn.filter(item => !names.includes(item))) found.push({ where: 'テーブル定義書', hint: `ER 図の ${name} が、テーブル定義書にありません。` });
    const referenced = definition.tables.flatMap(table => table.columns.filter(column => column.references).map(column => `${table.name}.${column.name}`.toLowerCase()));
    const lines = er.relations.flatMap(line => line.columns.map(column => `${line.from}.${column}`.toLowerCase()));
    for (const name of referenced.filter(item => !lines.includes(item))) found.push({ where: 'ER 図', hint: `${name} の参照が、線になっていません。` });
  }
  if (procedure?.steps.length && rollback && !rollback.steps.length) found.push({ where: '切り戻し手順書', hint: '作業手順書の変更を、逆の順に戻す手順を書きます。' });
  if (diff?.data.some(item => item.deleted > 0) && procedure && !procedure.prepare.length) found.push({ where: '作業手順書', hint: '行を消す作業なので、始める前に控えを取る手順が要ります。' });
  return found;
}

// 状態と操作 -----------------------------------------------------------

export function createArtifacts(taskId, required) {
  if (!text(taskId) || !taskId || !required.length || !required.every(kind => Object.hasOwn(ARTIFACT_KINDS, kind)) || new Set(required).size !== required.length) throw new Error('artifacts');
  return { version: 1, taskId, seq: 0, items: Object.fromEntries(required.map(kind => [kind, { versions: [], submitted: null, reviews: [] }])) };
}
const fail = (state, code, problems = []) => ({ code, state, problems });

// save（新しい版を作る）、submit（最新の版を出す）、review（結果の写し）、revert（前の版を、新しい版として戻す）。失敗すると state は変わらない。
export function actArtifact(state, { type, kind, content, version, verdict, comments }) {
  const item = Object.hasOwn(state.items, kind ?? '') ? state.items[kind] : null;
  if (!item) return fail(state, 'UNKNOWN_KIND');
  const seq = state.seq + 1;
  const done = next => ({ code: 'OK', state: { ...state, seq, items: { ...state.items, [kind]: { ...item, ...next } } }, problems: [] });
  const add = value => item.versions.length >= ARTIFACT_LIMITS.versions ? fail(state, 'LIMIT_EXCEEDED') : done({ versions: [...item.versions, { number: item.versions.length + 1, seq, content: structuredClone(value) }] });
  if (type === 'save') {
    if (!SHAPES[kind](content) || JSON.stringify(content).length > ARTIFACT_LIMITS.length) return fail(state, 'INVALID_CONTENT');
    return JSON.stringify(item.versions.at(-1)?.content) === JSON.stringify(content) ? fail(state, 'NOT_CHANGED') : add(content);
  }
  if (type === 'revert') { const old = item.versions.find(entry => entry.number === version); return old ? add(old.content) : fail(state, 'NOT_FOUND'); }
  if (type === 'submit') {
    const last = item.versions.at(-1);
    if (!last) return fail(state, 'EMPTY');
    if (item.submitted === last.number) return fail(state, 'ALREADY_SUBMITTED');
    const problems = inspectArtifact(kind, last.content);
    return problems.length ? fail(state, 'INCOMPLETE', problems) : done({ submitted: last.number });
  }
  if (type === 'review') {
    if (item.submitted === null || item.reviews.some(entry => entry.version === item.submitted)) return fail(state, 'NOT_SUBMITTED');
    if (!['approved', 'changes_requested'].includes(verdict) || !list(comments, text)) return fail(state, 'INVALID_CONTENT');
    return done({ reviews: [...item.reviews, { seq, version: item.submitted, verdict, comments: [...comments] }] });
  }
  return fail(state, 'UNKNOWN_ACTION');
}

const statusOf = item => {
  if (!item.versions.length) return 'empty';
  if (item.submitted === null) return 'draft';
  const review = item.reviews.at(-1);
  return review?.version === item.submitted ? item.versions.length > item.submitted && review.verdict !== 'approved' ? 'draft' : review.verdict : 'submitted';
};
export const artifactsView = state => Object.entries(state.items).map(([kind, item]) => ({
  kind, title: ARTIFACT_KINDS[kind], status: statusOf(item), versions: item.versions.length, submitted: item.submitted,
  content: item.versions.at(-1)?.content ?? emptyArtifact(kind), problems: item.versions.length ? inspectArtifact(kind, item.versions.at(-1).content) : [], comments: item.reviews.at(-1)?.comments ?? [],
}));

// 保存した JSON を読む。壊れていれば null。
export function readArtifacts(json) {
  try {
    const state = JSON.parse(json);
    const reviewed = item => list(item.reviews, entry => shape(entry, { seq: number, version: number, verdict: value => ['approved', 'changes_requested'].includes(value), comments: value => list(value, text) }) && entry.version >= 1 && entry.version <= item.versions.length);
    const valid = shape(state, { version: value => value === 1, taskId: value => text(value) && value !== '', seq: number, items: value => value !== null && typeof value === 'object' })
      && Object.keys(state.items).length > 0 && Object.entries(state.items).every(([kind, item]) => Object.hasOwn(ARTIFACT_KINDS, kind) && shape(item, { versions: Array.isArray, submitted: maybe(number), reviews: Array.isArray })
        && item.versions.length <= ARTIFACT_LIMITS.versions && item.versions.every((entry, i) => shape(entry, { number: value => value === i + 1, seq: value => number(value) && value <= state.seq, content: SHAPES[kind] }))
        && (item.submitted === null || (item.submitted >= 1 && item.submitted <= item.versions.length)) && reviewed(item));
    return valid ? state : null;
  } catch { return null; }
}

// 下書き ---------------------------------------------------------------
// DB や評価の結果から作れる分だけを埋める。意味や理由は、本人が書く。
export const draftDefinition = ({ tables }) => ({ tables: tables.map(({ name, summary, columns }) => ({ name, summary, columns: columns.map(({ name: column, type, required, key, references, note }) => ({ name: column, type, required, key: key ?? null, references: references ?? null, note })) })) });
export const draftEr = ({ entities, relations }) => ({ entities: entities.map(item => item.name), relations: relations.map(({ from, columns, to, parent, child }) => ({ from, columns, to, parentMin: parent.min, childMax: child.max })) });
// compare() の結果から。列や索引の違いは、1行ずつの文にする。
export function draftDiff({ schema, data }, describe = item => JSON.stringify(item)) {
  const tables = [...new Set(data.filter(item => ['inserted', 'updated', 'deleted'].includes(item.type)).map(item => item.table))];
  const count = (table, type) => data.filter(item => item.table === table && item.type === type).length;
  return { reason: '', schema: schema.map(describe).slice(0, ARTIFACT_LIMITS.items), data: tables.map(table => ({ table, inserted: count(table, 'inserted'), updated: count(table, 'updated'), deleted: count(table, 'deleted') })) };
}
// points は briefOf() の確認の観点。結果は本人が書く。
export const draftTests = points => ({ items: points.map(({ kind, label }) => ({ title: label, kind, expected: '', actual: '', passed: false })) });
