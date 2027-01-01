// SQL 文の分割・分類・制限。構文の正しさは SQLite に任せ、ここでは
// 「仮想 DB の外に出る操作」と「止められなくなる操作」を実行前に断る。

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

const closing = (tokens, open) => {
  let depth = 0;
  for (let i = open; i < tokens.length; i += 1) {
    if (tokens[i].text === '(') depth += 1;
    if (tokens[i].text === ')' && (depth -= 1) === 0) return i;
  }
  return tokens.length;
};
const nameOf = token => token?.type === 'quoted' ? token.text.slice(1, -1).toUpperCase() : token?.upper;

// 自分自身を参照する CTE は終わらないことがあり、同期実行の SQLite は途中で止められない。
function hasRecursiveCte(tokens) {
  return tokens.some((token, i) => {
    if (token.upper !== 'AS') return false;
    let open = i + 1;
    while (['NOT', 'MATERIALIZED'].includes(tokens[open]?.upper)) open += 1;
    if (tokens[open]?.text !== '(') return false;
    let before = i - 1;
    if (tokens[before]?.text === ')') {
      while (before > 0 && tokens[before].text !== '(') before -= 1;
      before -= 1;
    }
    const name = nameOf(tokens[before]);
    return tokens.slice(open, closing(tokens, open)).some((item, k, body) => nameOf(item) === name
      && (['FROM', 'JOIN'].includes(body[k - 1]?.upper) || body[k - 1]?.text === ','));
  });
}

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
  if (tokens.some(token => token.upper === 'RECURSIVE') || hasRecursiveCte(tokens)) {
    return refuse('UNSUPPORTED_SQL', 'WITH RECURSIVE');
  }
  return { code: 'OK', kind };
}

// SQLite では動くが PostgreSQL では意味や結果が変わる書き方を知らせる。網羅的な検査ではない。
const DIFFERENCES = [
  [/\bAUTOINCREMENT\b/i, 'AUTOINCREMENT は SQLite の書き方です。PostgreSQL では GENERATED ALWAYS AS IDENTITY を使います。'],
  [/\b(STRFTIME|JULIANDAY|UNIXEPOCH|DATETIME)\s*\(/i, 'strftime などは SQLite の日付関数です。PostgreSQL では date_trunc や to_char を使います。'],
  [/\b(IFNULL|GROUP_CONCAT|TOTAL|IIF)\s*\(/i, 'IFNULL・GROUP_CONCAT などは PostgreSQL にありません。COALESCE・string_agg などを使います。'],
  [/\b(INSERT\s+OR\s+\w+|REPLACE\s+INTO)\b/i, 'INSERT OR ... と REPLACE は SQLite の構文です。PostgreSQL では INSERT ... ON CONFLICT を使います。'],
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
