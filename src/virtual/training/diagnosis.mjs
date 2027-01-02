// 評価の結果から、誤りの種類と考えられる原因を選ぶ。合否は決めない。合否は evaluate.mjs などの評価器が決める。
// 非公開ケースは、失敗したことだけを使う。データや期待する値は返さない。
import { createDatabase } from '../db/database.mjs';
import { mistakesOf } from './briefs.mjs';
import { text } from './evaluate.mjs';

export const CATEGORIES = {
  NOT_STARTED: ['まだ書いていない', '手順ごとに SQL を書いてから提出します。'],
  SYNTAX: ['SQL の書き方', 'エラーに出た語のすぐ前を見直します。'],
  NAME: ['表や列の名前', '表の一覧で、名前と、どの表の列かを確かめます。'],
  CONSTRAINT: ['制約に反するデータ', 'どの制約に反したかを、エラーの列の名前で確かめます。'],
  COLUMNS: ['結果の列', '列の名前・数・順番を、依頼と比べます。'],
  ROWS: ['結果の行の数', '抜けた行と余分な行を探し、結合と条件を見直します。'],
  VALUES: ['結果の値', '1行だけを手で計算して、どの列が違うかを確かめます。'],
  ORDER: ['並び順', 'いちばん外側の検索に ORDER BY を付けます。'],
  SIDE_EFFECT: ['頼まれていない変更', '変更の前と後を比べ、対象でない行が変わっていないか確かめます。'],
  PROCEDURE: ['作業の進め方', '取引を始め、確かめてから確定する順番を守ります。'],
  PERFORMANCE: ['処理の量', '実行計画で、全件を読んでいる所を探します。'],
  PRIVILEGE: ['権限', '必要な操作と、付けた権限を1つずつ突き合わせます。'],
  CONCURRENCY: ['同時に動く取引', 'それぞれの取引が、どの行をどの順でロックするかを書き出します。'],
  DESIGN: ['表の設計', '必須・重複・範囲・参照の制約を、依頼と比べます。'],
  COMPATIBILITY: ['ほかのアプリへの影響', '変更の途中でも、今のアプリが動くか確かめます。'],
  UNSUPPORTED: ['この環境で使えない SQL', 'この環境で使える書き方に直します。'],
  SAMPLE_ONLY: ['見本のデータだけで正しい', '見本と違う件数や値、空欄、境目の値でも正しいか考えます。'],
  OTHER: ['そのほか', '表示された説明を、上から順に確かめます。'],
};
const REASONS = [
  [/^EMPTY_SQL$|^NO_RESULT$|^NO_CHANGE_STATEMENT$/, 'NOT_STARTED'], [/^SYNTAX_ERROR$/, 'SYNTAX'], [/^(UNKNOWN_(TABLE|COLUMN|ROLE)|AMBIGUOUS_COLUMN|ALREADY_EXISTS)$/, 'NAME'],
  [/_VIOLATION$|^TYPE_MISMATCH$/, 'CONSTRAINT'], [/^COLUMN/, 'COLUMNS'], [/^ROW_COUNT$/, 'ROWS'], [/^ROW_VALUES$/, 'VALUES'], [/^(ROW_ORDER|ORDER_NOT_GUARANTEED)$/, 'ORDER'],
  [/^(UNEXPECTED_CHANGE|MISSING_CHANGE)$/, 'SIDE_EFFECT'], [/^(NO_TRANSACTION|NOT_COMMITTED|NOT_VERIFIED|TRANSACTION_OPEN|INVARIANT_BROKEN)$/, 'PROCEDURE'],
  [/^(FULL_SCAN|TEMP_SORT|TOO_MANY_INDEXES|REDUNDANT_INDEX|TIME_LIMIT|LIMIT_EXCEEDED)$|^COST:/, 'PERFORMANCE'], [/^PERMISSION_DENIED$/, 'PRIVILEGE'], [/^DEADLOCK$/, 'CONCURRENCY'],
  [/^(MISSING_RELATION|[\w-]+:)/, 'DESIGN'], [/^APP_BROKEN$/, 'COMPATIBILITY'], [/^(FORBIDDEN_SQL|UNSUPPORTED_SQL)$/, 'UNSUPPORTED'],
];
export const categoryOf = reason => REASONS.find(([pattern]) => pattern.test(reason ?? ''))?.[1] ?? 'OTHER';

// evaluation は evaluateSql() の戻り値（results を持つ）。id は業務の ID。
//   categories  誤りの種類。最初に直すものから並ぶ
//   suspects    よくある誤答のうち、失敗したケースに当てはまるもの。当てはまる所が多い順
export function diagnoseSubmission(id, { results }) {
  const failed = results.filter(item => !item.passed);
  if (!failed.length) return { passed: true, categories: [], suspects: [], next: null };
  const visible = failed.filter(item => item.visible);
  const found = visible.length ? [...new Set(visible.map(item => categoryOf(item.reason)))] : ['SAMPLE_ONLY'];
  const categories = found.map(category => ({ category, title: CATEGORIES[category][0], advice: CATEGORIES[category][1] }));
  // 実行できない段階では、考え方の誤りを言い当てられない。
  const broken = ['NOT_STARTED', 'SYNTAX', 'NAME', 'UNSUPPORTED'].includes(found[0]);
  const ids = new Set(failed.map(item => item.caseId));
  const passed = new Set(results.filter(item => item.passed).map(item => item.caseId));
  const suspects = broken ? [] : mistakesOf(id).map(item => {
    const hits = item.cases.filter(name => ids.has(name)).length;
    return { ...item, hits, score: hits - item.cases.filter(name => passed.has(name)).length * 0.5 };
  }).filter(item => item.hits > 0).sort((a, b) => b.score - a.score).slice(0, 3).map(({ id: mistake, title, why, fix }) => ({ id: mistake, title, why, fix }));
  const next = suspects[0]?.fix ?? categories[0].advice;
  return { passed: false, categories, suspects, next };
}

// 公開ケースで、出した結果と期待する結果がどう違うか。多すぎるときは件数だけを伝える。
const SHOW = 5;
export function explainRows(actual, expected, { rowOrder = false } = {}) {
  const lower = list => list.map(name => name.toLowerCase());
  const columns = { missing: expected.columns.filter(name => !lower(actual.columns).includes(name.toLowerCase())), extra: actual.columns.filter(name => !lower(expected.columns).includes(name.toLowerCase())) };
  const keyOf = row => JSON.stringify(row);
  const left = new Map();
  for (const row of actual.rows) left.set(keyOf(row), (left.get(keyOf(row)) ?? 0) + 1);
  const missing = expected.rows.filter(row => { const count = left.get(keyOf(row)) ?? 0; if (count) left.set(keyOf(row), count - 1); return !count; });
  const extra = actual.rows.filter(row => { const count = left.get(keyOf(row)) ?? 0; if (count > 0) left.set(keyOf(row), count - 1); return count > 0; });
  // 行の数が同じで値だけが違うとき、どの列が違うか。先頭の列を手がかりに、対応する行を探す。
  const wrongColumns = new Set();
  for (const row of missing) {
    const pair = extra.find(other => other[0] === row[0] && other.length === row.length);
    pair?.forEach((value, i) => { if (value !== row[i]) wrongColumns.add(expected.columns[i]); });
  }
  const ordered = !rowOrder || missing.length > 0 || extra.length > 0 || actual.rows.every((row, i) => keyOf(row) === keyOf(expected.rows[i]));
  return { columns, rowCount: { actual: actual.rows.length, expected: expected.rows.length }, missing: missing.slice(0, SHOW), missingCount: missing.length, extra: extra.slice(0, SHOW), extraCount: extra.length, wrongColumns: [...wrongColumns], ordered };
}

// 提出した SQL を公開ケースで動かし、最後の検索結果がどう違うかを返す。検索結果を比べないケースでは null。
export function explainSample({ cases, submission, engine, caseId }) {
  const item = cases.cases.find(entry => entry.visible && entry.id === caseId);
  const check = item?.checks?.find(entry => entry.type === 'result');
  if (!check || item.sequence || item.sessions) return null;
  const database = createDatabase(engine);
  try {
    database.execute(text(item.setup));
    const run = database.execute(typeof submission === 'string' ? submission : submission?.[item.step ?? 'main'] ?? '');
    const last = run.code === 'OK' ? run.results.findLast(entry => entry.kind === 'query') : null;
    return last ? explainRows(last, check, check.options) : null;
  } finally { database.close(); }
}
