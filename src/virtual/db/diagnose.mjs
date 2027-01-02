// 実行計画とエラーを、画面に出せる形にする。

const PLAN = [
  [/^SCAN (\S+) USING COVERING INDEX (\S+)/, 'index_scan', '索引だけを端から端まで読みます。表は読みませんが、件数が多いと時間がかかります。'],
  [/^SCAN (\S+) USING INDEX (\S+)/, 'index_scan', '索引の順に、全部の行を読みます。並べ替えは省けますが、絞り込みにはなっていません。'],
  [/^SCAN CONSTANT ROW()/, 'constant', '表を読みません。'],
  [/^SCAN (\S+)/, 'full_scan', '表の全部の行を読みます。行が増えるほど遅くなります。'],
  [/^SEARCH (\S+) USING (?:COVERING )?INDEX (\S+)/, 'index_search', '索引で、必要な行だけを探します。'],
  [/^SEARCH (\S+) USING INTEGER PRIMARY KEY/, 'key_search', '主キーで、行を直接探します。'],
  [/^SEARCH (\S+) USING AUTOMATIC (?:PARTIAL )?COVERING INDEX()/, 'automatic_index', '使える索引がないため、実行のたびに一時的な索引を作ります。よく使う検索なら、索引を用意しましょう。'],
  [/^USE TEMP B-TREE FOR (.+)/, 'temporary_sort', '並べ替えや重複の除去のために、一時領域を使います。'],
];

// EXPLAIN QUERY PLAN の行（id, parent, notused, detail）を木にする。warnings は見直す点。
export function planTree(rows) {
  const nodes = new Map();
  const roots = [];
  for (const [id, parent, , detail] of rows) {
    const [match, kind = 'other', note = ''] = PLAN.map(([pattern, name, text]) => [pattern.exec(detail), name, text]).find(([found]) => found) ?? [];
    const node = { id, detail, kind, target: match?.[1] ?? null, index: ['index_search', 'index_scan'].includes(kind) ? match[2] : null, note, children: [] };
    nodes.set(id, node);
    (nodes.get(parent)?.children ?? roots).push(node);
  }
  const all = [...nodes.values()];
  return { nodes: roots, warnings: all.filter(({ kind }) => ['full_scan', 'temporary_sort', 'automatic_index'].includes(kind)).map(({ kind, target, note }) => ({ kind, target, note })) };
}

const HELP = {
  SYNTAX_ERROR: ['書き方の誤りです', 'near の後の語のすぐ前を見直してください。カンマ・閉じかっこ・引用符の抜けが多い原因です。'],
  UNKNOWN_TABLE: ['その名前の表がありません', '表の一覧で名前を確かめてください。'],
  UNKNOWN_COLUMN: ['その名前の列がありません', '列の一覧で名前を確かめてください。文字列は "..." ではなく \'...\' で囲みます。'],
  UNKNOWN_FUNCTION: ['その関数は SQLite にありません', 'PostgreSQL などの関数ではないか確かめてください。'],
  AMBIGUOUS_COLUMN: ['どちらの表の列か決められません', '「表の名前.列の名前」と書いてください。'],
  UNIQUE_VIOLATION: ['重複を許さない値が、すでにあります', '入れようとした値で先に検索し、追加と更新のどちらにするかを決めてください。'],
  FOREIGN_KEY_VIOLATION: ['参照の関係が壊れます', '親の行が先にあるか、消そうとした行を子の行が参照していないかを確かめてください。'],
  CHECK_VIOLATION: ['CHECK 制約の条件に合わない値です', '制約の一覧で、許される値の範囲を確かめてください。'],
  NOT_NULL_VIOLATION: ['必須の列が空です', '値を入れるか、既定値を使ってください。'],
  TYPE_MISMATCH: ['列の型に合わない値です', '数の列に文字が入っていないか確かめてください。'],
  ALREADY_EXISTS: ['同じ名前のものがあります', '別の名前にするか、今あるものを確かめてから作り直してください。'],
  TRANSACTION_ERROR: ['取引の開始と終了が合っていません', 'BEGIN をしたか、すでに COMMIT や ROLLBACK をしていないかを確かめてください。'],
  TIME_LIMIT: ['時間の上限を超えたので止めました', '結合の条件が抜けていないか、実行計画で全件の読み取りが重なっていないかを確かめてください。'],
  MEMORY_LIMIT: ['メモリの上限を超えたので止めました', '一度に扱う行を減らしてください。'],
  LIMIT_EXCEEDED: ['量の上限を超えました', '一度に扱う範囲を小さくしてください。'],
  FORBIDDEN_SQL: ['この環境では使えない操作です', '仮想データベースの外に出る操作や、設定を変える操作は使えません。'],
  UNSUPPORTED_SQL: ['SQLite にない SQL です', 'PostgreSQL の機能です。この環境では動きません。'],
  TRANSACTION_OPEN: ['取引が開いたままです', 'COMMIT か ROLLBACK で終えてください。'],
  EMPTY_SQL: ['SQL が空です', ''], INVALID_INPUT: ['読み取れない入力です', ''],
};
export const describeCode = code => ({ title: HELP[code]?.[0] ?? '実行できませんでした', hint: HELP[code]?.[1] ?? '原文を上から読んでください。' });

// execute() の結果から、どの文が、なぜ失敗したかをまとめる。成功なら null。
export function diagnose({ code, results = [], inTransaction }) {
  if (code === 'OK') return null;
  const at = results.length - 1;
  const last = results[at] ?? {};
  return {
    code, ...describeCode(code), statement: at + 1, sql: last.sql ?? '', subject: last.subject ?? '', message: last.message ?? '',
    // 前の文の変更は残っている。取引中なら取り消せる。
    applied: results.slice(0, -1).filter(item => item.kind === 'change' || item.kind === 'schema').length,
    recovery: inTransaction ? 'ROLLBACK で、BEGIN の前まで戻せます。' : at > 0 ? '前の文の変更は、すでに確定しています。' : '',
  };
}
