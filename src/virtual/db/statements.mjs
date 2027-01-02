// SQL 文の分割・分類・制限。構文の正しさは SQLite に任せ、ここでは
// 仮想 DB の外に出る操作と、設定を変える操作を実行前に断る。長い検索はエンジンが時間で止める。

export function tokenize(sql) {
  const tokens = [];
  const pattern = /(\s+|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|('(?:[^']|'')*'|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\])|([\p{L}_][\p{L}\p{N}_$]*)|(\d[\w.]*|\.\d\w*)|([\s\S])/gu;
  for (const match of sql.matchAll(pattern)) {
    const type = match[1] !== undefined ? 'space' : match[2] !== undefined ? 'quoted'
      : match[3] !== undefined ? 'word' : match[4] !== undefined ? 'number' : 'symbol';
    tokens.push({ type, text: match[0], upper: type === 'word' ? match[0].toUpperCase() : match[0], at: match.index });
  }
  return tokens;
}

// トリガー本体の BEGIN ... END の中の ; では区切らない。
export function splitStatements(sql) {
  const statements = [];
  let words = [];
  let depth = 0;
  const finish = () => {
    if (words.length) {
      const last = words.at(-1);
      statements.push({ text: sql.slice(words[0].at, last.at + last.text.length), tokens: words });
    }
    words = [];
    depth = 0;
  };
  for (const token of tokenize(sql)) {
    if (token.type === 'space') continue;
    if (token.text === ';' && depth === 0) { finish(); continue; }
    words.push(token);
    const isTrigger = words[0].upper === 'CREATE' && words.slice(1, 3).some(item => item.upper === 'TRIGGER');
    if (isTrigger && (token.upper === 'BEGIN' || token.upper === 'CASE')) depth += 1;
    if (isTrigger && token.upper === 'END') depth -= 1;
  }
  finish();
  return statements;
}

const KINDS = {
  SELECT: 'query', VALUES: 'query', EXPLAIN: 'query', PRAGMA: 'query',
  INSERT: 'change', UPDATE: 'change', DELETE: 'change', REPLACE: 'change',
  CREATE: 'schema', DROP: 'schema', ALTER: 'schema',
  BEGIN: 'begin', COMMIT: 'commit', END: 'commit', ROLLBACK: 'rollback', SAVEPOINT: 'savepoint', RELEASE: 'release',
};
const PRAGMAS = ['TABLE_INFO', 'INDEX_LIST', 'INDEX_INFO', 'FOREIGN_KEY_LIST', 'FOREIGN_KEY_CHECK', 'INTEGRITY_CHECK'];
const FUNCTIONS = ['LOAD_EXTENSION', 'READFILE', 'WRITEFILE', 'EDIT', 'RANDOMBLOB', 'ZEROBLOB'];
const POSTGRES_ONLY = ['GRANT', 'REVOKE', 'TRUNCATE', 'MERGE', 'COPY', 'CALL', 'DO', 'LOCK', 'SET', 'SHOW', 'COMMENT'];

const nameOf = token => token?.type === 'quoted' ? token.text.slice(1, -1).toUpperCase() : token?.upper;

export function classify({ tokens }) {
  const first = tokens[0].upper;
  const refuse = (code, subject) => ({ code, subject });
  if (POSTGRES_ONLY.includes(first)) return refuse('UNSUPPORTED_SQL', first);
  let kind = KINDS[first];
  if (first === 'WITH') {
    let depth = 0;
    const main = tokens.find(token => {
      if (token.text === '(') depth += 1;
      if (token.text === ')') depth -= 1;
      return depth === 0 && ['SELECT', 'VALUES', 'INSERT', 'UPDATE', 'DELETE', 'REPLACE'].includes(token.upper);
    });
    kind = KINDS[main?.upper] ?? 'query';
  }
  if (!kind) return refuse(['ATTACH', 'DETACH', 'VACUUM', 'REINDEX', 'ANALYZE'].includes(first) ? 'FORBIDDEN_SQL' : 'SYNTAX_ERROR', tokens[0].text);
  if (first === 'PRAGMA' && (!PRAGMAS.includes(tokens[1]?.upper) || tokens.some(token => token.text === '='))) {
    return refuse('FORBIDDEN_SQL', 'PRAGMA ' + (tokens[1]?.text ?? ''));
  }
  if (first === 'CREATE' && tokens[1]?.upper === 'VIRTUAL') return refuse('FORBIDDEN_SQL', 'CREATE VIRTUAL TABLE');
  const called = tokens.find(token => FUNCTIONS.includes(nameOf(token)) || /^PRAGMA_/.test(nameOf(token)));
  if (called) return refuse('FORBIDDEN_SQL', called.text);
  return { code: 'OK', kind };
}

// SQLite では動くが PostgreSQL では意味や結果が変わる書き方を知らせる。網羅的な検査ではない。
const DIFFERENCES = [
  [/\bAUTOINCREMENT\b/i, 'AUTOINCREMENT は SQLite の書き方です。PostgreSQL では GENERATED ALWAYS AS IDENTITY を使います。'],
  [/\b(STRFTIME|JULIANDAY|UNIXEPOCH|DATETIME)\s*\(/i, 'strftime などは SQLite の日付関数です。PostgreSQL では date_trunc や to_char を使います。'],
  [/\b(IFNULL|GROUP_CONCAT|TOTAL|IIF)\s*\(/i, 'IFNULL・GROUP_CONCAT などは PostgreSQL にありません。COALESCE・string_agg などを使います。'],
  [/\b(INSERT\s+OR\s+\w+|REPLACE\s+INTO)\b/i, 'INSERT OR ... と REPLACE は SQLite の構文です。PostgreSQL では INSERT ... ON CONFLICT を使います。'],
  [/\bRANDOM\s*\(/i, 'SQLite の random() は大きな整数、PostgreSQL の random() は 0 以上 1 未満の小数を返します。'],
  [/\bPRAGMA\b/i, 'PRAGMA は SQLite 専用です。PostgreSQL では information_schema などを調べます。'],
  [/\b(VAR)?CHAR\s*\(\s*\d+\s*\)/i, 'SQLite は VARCHAR(n) の長さを検査しません。PostgreSQL では超えるとエラーになります。'],
  [/\b(SERIAL|BIGSERIAL)\b/i, 'SQLite は SERIAL を知らず、自動採番になりません。INTEGER PRIMARY KEY を使ってください。'],
  [/\bLIKE\b/i, 'SQLite の LIKE は英字の大文字と小文字を区別しません。PostgreSQL は区別します。'],
  [/\b(DATE|TIMESTAMP|BOOLEAN)\b(?!\s*\()/i, 'SQLite に日付型・真偽値型はなく、不正な日付も保存できます。PostgreSQL は型で検査します。'],
  [/\bGROUP\s+BY\b/i, 'SQLite は GROUP BY にない列もそのまま選べますが、値は不定です。PostgreSQL ではエラーになります。'],
];

export function portabilityNotes(sql) {
  const text = tokenize(sql).map(token => token.type === 'space' ? ' ' : token.type === 'quoted' ? "''" : token.text).join('');
  return DIFFERENCES.filter(([pattern]) => pattern.test(text)).map(([, note]) => note);
}

// 共通研修の CT-06 用。書き方は自由だが、手間が必ず小さく収まる検索だけを通す。
//   readQuery(sql, ['employees', 'departments']) → { code: 'OK', sql } か { code, subject, message }
// エンジンの時間制限は、1つの関数の中（LIKE の照合など）では働かない。だから、終わらない検索や値の膨らむ検索を、動かす前に断る。
// - 読めるのは渡された表だけ。表を並べる数を限るので、組み合わせの数にも上限がある。WITH（再帰）は使えない
// - 関数は決めたものだけ。文字列をつなぐ・増やす手段はない
const READ_LIMITS = { length: 1024, tables: 6, wildcards: 2 };
const READ_FUNCTIONS = ['COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'COALESCE', 'IFNULL', 'NULLIF', 'ABS', 'ROUND', 'LENGTH', 'LOWER', 'UPPER', 'TRIM', 'SUBSTR'];
const READ_REFUSED = ['WITH', 'RECURSIVE', 'UNION', 'EXCEPT', 'INTERSECT', 'VALUES', 'OVER', 'WINDOW', 'FILTER', 'GLOB', 'REGEXP', 'MATCH', 'CAST', 'COLLATE', 'INDEXED', 'RAISE'];
// 直後に ( が来ても、関数ではない語。
const BEFORE_PAREN = ['SELECT', 'DISTINCT', 'FROM', 'JOIN', 'ON', 'USING', 'WHERE', 'AND', 'OR', 'NOT', 'IN', 'EXISTS', 'BETWEEN', 'LIKE', 'IS', 'BY', 'HAVING', 'LIMIT', 'OFFSET', 'CASE', 'WHEN', 'THEN', 'ELSE', 'ALL'];
const AFTER_FROM = ['WHERE', 'GROUP', 'HAVING', 'ORDER', 'LIMIT'];

export function readQuery(sql, tables) {
  const refuse = (code, subject, message) => ({ code, subject, message });
  const unusable = subject => refuse('UNSUPPORTED_SQL', subject, `「${subject}」は、この業務では使えません。`);
  if (typeof sql !== 'string' || !sql.trim()) return refuse('EMPTY_SQL', '', 'SQL が空です。');
  if (sql.length > READ_LIMITS.length) return refuse('LIMIT_EXCEEDED', '', `SQL は ${READ_LIMITS.length} 文字までです。`);
  const [statement, ...rest] = splitStatements(sql);
  if (!statement) return refuse('EMPTY_SQL', '', 'SQL が空です。');
  if (rest.length) return refuse('UNSUPPORTED_SQL', ';', 'SQL は1つだけ書いてください。');
  const { tokens } = statement;
  if (tokens[0].upper !== 'SELECT') return refuse('UNSUPPORTED_SQL', tokens[0].text, '検索（SELECT）だけを使えます。');

  const scopes = [{ from: false }];
  let expectTable = false;
  let count = 0;
  let safe = '';
  for (const [i, token] of tokens.entries()) {
    const { type, text, upper } = token;
    const next = tokens[i + 1];
    const before = tokens[i - 1];
    // コメントは空白に置き換わる。エンジンに渡るのは、ここで調べた語だけになる。
    safe += (before && before.at + before.text.length < token.at ? ' ' : '') + text;

    if (expectTable) {
      expectTable = false;
      if (text === '(' && next?.upper === 'SELECT') { scopes.push({ from: false }); continue; }
      const name = type === 'quoted' ? text.slice(1, -1) : text;
      if (!['word', 'quoted'].includes(type) || !tables.includes(name.toLowerCase())) return refuse('UNKNOWN_TABLE', text, `「${text}」という表は使えません。使える表は ${tables.join('、')} です。`);
      count += 1;
      if (count > READ_LIMITS.tables) return refuse('LIMIT_EXCEEDED', '', `表を読むのは、全部で ${READ_LIMITS.tables} 回までです。`);
      if (next?.text === '(') return unusable(text + '(');
      continue;
    }
    const scope = scopes.at(-1);
    if (type === 'quoted') {
      if (!`'"`.includes(text[0]) || next?.text === '(') return unusable(text);
      // LIKE は % が多いと、急に遅くなる。
      if (text.split('%').length - 1 > READ_LIMITS.wildcards) return refuse('LIMIT_EXCEEDED', '%', `1つの文字列に使える % は ${READ_LIMITS.wildcards} 個までです。`);
    } else if (type === 'word') {
      if (READ_REFUSED.includes(upper)) return unusable(text);
      if (next?.text === '(' && !BEFORE_PAREN.includes(upper) && !READ_FUNCTIONS.includes(upper)) return unusable(text + '(');
      if (upper === 'IN' && next?.text !== '(') return refuse('SYNTAX_ERROR', text, 'IN の後ろは、かっこで囲んでください。');
      if (upper === 'FROM') { scope.from = true; expectTable = true; }
      if (upper === 'JOIN') expectTable = true;
      if (AFTER_FROM.includes(upper)) scope.from = false;
    } else if (type === 'symbol') {
      if (!'(),.*=<>!+-/%'.includes(text)) return `'"`.includes(text) ? refuse('SYNTAX_ERROR', text, '引用符が閉じていません。') : unusable(text);
      if (text === '(') scopes.push({ from: false });
      if (text === ')' && scopes.length > 1) scopes.pop();
      if (text === ',' && scope.from) expectTable = true;
    }
  }
  if (expectTable) return refuse('SYNTAX_ERROR', 'FROM', '表の名前がありません。');
  // ふつうの検索と同じ検査も通す。
  const checked = classify(statement);
  if (checked.code !== 'OK') return unusable(checked.subject);
  return { code: 'OK', sql: safe };
}
