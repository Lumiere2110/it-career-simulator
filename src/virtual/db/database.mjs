// 仮想データベース。SQLite エンジンは外から渡す（README の SqlEngine を参照）。
import { classify, portabilityNotes, splitStatements } from './statements.mjs';

export const DB_LIMITS = { sqlLength: 64 * 1024, rows: 1000, statements: 200, dumpLength: 1024 * 1024 };
const DUMP_VERSION = 1;

const ERRORS = [
  [/^interrupted()$/, 'TIME_LIMIT'],
  [/out of memory()/, 'MEMORY_LIMIT'],
  [/string or blob too big()|database or disk is full()|too many (?:terms|columns|arguments|levels)()|Expression tree is too large()/, 'LIMIT_EXCEEDED'],
  [/not authorized()|prohibited()/, 'FORBIDDEN_SQL'],
  [/UNIQUE constraint failed: (.+)/, 'UNIQUE_VIOLATION'],
  [/FOREIGN KEY constraint failed()/, 'FOREIGN_KEY_VIOLATION'],
  [/CHECK constraint failed: (.+)/, 'CHECK_VIOLATION'],
  // 後から列を足すとき。今ある行が、新しい列の条件に反する。
  [/CHECK constraint failed()$/, 'CHECK_VIOLATION'],
  [/Cannot add a NOT NULL column()/, 'NOT_NULL_VIOLATION'],
  [/Cannot add a (UNIQUE|PRIMARY KEY) column/, 'UNSUPPORTED_SQL'],
  [/NOT NULL constraint failed: (.+)/, 'NOT_NULL_VIOLATION'],
  [/datatype mismatch()/, 'TYPE_MISMATCH'],
  [/cannot store (.+)/, 'TYPE_MISMATCH'],
  [/no such table: (.+)/, 'UNKNOWN_TABLE'],
  [/no such column: (.+)/, 'UNKNOWN_COLUMN'],
  [/has no column named (.+)/, 'UNKNOWN_COLUMN'],
  [/no such function: (.+)/, 'UNKNOWN_FUNCTION'],
  [/ambiguous column name: (.+)/, 'AMBIGUOUS_COLUMN'],
  [/(?:table|index|view|trigger) (.+) already exists/, 'ALREADY_EXISTS'],
  [/cannot (?:commit|rollback)()|no such savepoint: (.+)|cannot start a transaction()/, 'TRANSACTION_ERROR'],
  [/near (".+"): syntax error/, 'SYNTAX_ERROR'],
  [/incomplete input()|unrecognized token: (.+)/, 'SYNTAX_ERROR'],
];

export function describeSqlError(error) {
  const message = String(error?.message ?? error);
  for (const [pattern, code] of ERRORS) {
    const match = pattern.exec(message);
    if (match) return { code, subject: match.slice(1).find(Boolean) ?? '', message };
  }
  return { code: 'SQL_ERROR', subject: '', message };
}

const quoteName = name => '"' + name.replaceAll('"', '""') + '"';
const INTERNAL = "name NOT LIKE 'sqlite\\_%' ESCAPE '\\'";

// engine.sealed が true なら、seal() の後の SQL すべてに、プレイヤー用の制限が掛かる（engine-wasm.mjs の SEALED_LIMITS）。
export const sealedEngine = engine => ({ ...engine, sealed: true });

export function createDatabase(engine) {
  let sealed = false;
  let connection = engine.open();
  let events = null; // 実行した文の記録。評価のときだけ取る。いつも取ると、長く使ったときにメモリが増え続ける。
  let broken = false;
  const run = (sql, params = [], maxRows = Infinity) => connection.run(sql, params, maxRows);
  const all = sql => run(sql).rows;

  const tables = () => all(`SELECT name FROM sqlite_schema WHERE type = 'table' AND ${INTERNAL} ORDER BY name`).map(row => row[0]);

  function runOne(statement, params) {
    const checked = classify(statement);
    if (checked.code !== 'OK') return { ...checked, sql: statement.text, message: '' };
    const inTransaction = connection.inTransaction();
    try {
      const { columns, rows, truncated, steps } = run(statement.text, params, DB_LIMITS.rows);
      const changes = checked.kind === 'change' ? Number(all('SELECT changes()')[0][0]) : null;
      events?.push({ kind: checked.kind, changes, inTransaction, tables: tables().filter(name =>
        statement.tokens.some(token => token.text.replace(/^["`[]|["`\]]$/g, '').toLowerCase() === name.toLowerCase())) });
      return { code: 'OK', kind: checked.kind, sql: statement.text, columns, rows, truncated, changes, steps };
    } catch (error) {
      return { ...describeSqlError(error), sql: statement.text };
    }
  }

  const api = {
    seal() { if (engine.sealed && !sealed) { connection.seal(); sealed = true; } },
    // 複数の文を順に実行し、最初のエラーで止める。前の文の結果は、実際の DB と同じく残る。
    execute(sql, params = []) {
      if (typeof sql !== 'string' || sql.length > DB_LIMITS.sqlLength || sql.includes('\0')) {
        return { code: 'INVALID_INPUT', results: [], inTransaction: connection.inTransaction(), notes: [] };
      }
      const statements = splitStatements(sql);
      if (statements.length === 0) {
        return { code: 'EMPTY_SQL', results: [], inTransaction: connection.inTransaction(), notes: [] };
      }
      if (statements.length > DB_LIMITS.statements || (params.length && statements.length > 1)) {
        return { code: 'LIMIT_EXCEEDED', results: [], inTransaction: connection.inTransaction(), notes: [] };
      }
      const results = [];
      connection.limitTime();
      for (const statement of statements) {
        results.push(runOne(statement, params));
        if (results.at(-1).code !== 'OK') break;
      }
      connection.limitTime(null);
      return {
        code: results.at(-1).code, results, inTransaction: connection.inTransaction(), notes: portabilityNotes(sql),
      };
    },

    schema() {
      const list = (pragma, name) => run(`PRAGMA ${pragma}(${quoteName(name)})`).rows;
      return {
        tables: tables().map(name => ({
          name,
          rowCount: Number(all(`SELECT count(*) FROM ${quoteName(name)}`)[0][0]),
          sql: run('SELECT sql FROM sqlite_schema WHERE type = ? AND name = ?', ['table', name]).rows[0][0],
          columns: list('table_info', name).map(([, column, type, notNull, defaultValue, primaryKey]) => ({
            name: column, type, notNull: Number(notNull) === 1, defaultValue, primaryKey: Number(primaryKey),
          })),
          foreignKeys: list('foreign_key_list', name).map(([id, , table, from, to, onUpdate, onDelete]) => ({
            id: Number(id), from, table, to, onUpdate, onDelete,
          })),
          indexes: list('index_list', name).map(([, index, unique, origin]) => ({
            name: index, unique: Number(unique) === 1, origin,
            columns: list('index_info', index).map(row => row[2]),
          })),
        })),
        views: all("SELECT name, sql FROM sqlite_schema WHERE type = 'view' ORDER BY name").map(([name, sql]) => ({ name, sql })),
      };
    },

    // 構造と全データを JSON で表せる値にする。値は SQL のリテラルで持つため、大きな整数や BLOB も変わらない。
    dump() {
      if (connection.inTransaction()) return { code: 'TRANSACTION_OPEN', dump: null };
      // 大きすぎる内容を JavaScript 側に組み立てないよう、先に SQLite の中で長さだけを足す。
      let size = Number(all('SELECT coalesce(sum(length(sql)), 0) FROM sqlite_schema')[0][0]);
      const names = size > DB_LIMITS.dumpLength ? [] : tables();
      for (const name of names) {
        const columns = run(`PRAGMA table_xinfo(${quoteName(name)})`).rows.filter(row => Number(row[6]) === 0).map(row => row[1]);
        size += Number(all(`SELECT coalesce(sum(${columns.map(column => `length(quote(${quoteName(column)}))`).join(' + ')}), 0) FROM ${quoteName(name)}`)[0][0]);
        if (size > DB_LIMITS.dumpLength) break;
      }
      if (size > DB_LIMITS.dumpLength) return { code: 'LIMIT_EXCEEDED', dump: null };
      const objects = all(`SELECT type, name, sql FROM sqlite_schema WHERE sql IS NOT NULL AND ${INTERNAL} ORDER BY rowid`);
      const dump = {
        version: DUMP_VERSION,
        tables: objects.filter(([type]) => type === 'table').map(([, name, sql]) => {
          // 生成列は値を入れられないため、通常の列（hidden = 0）だけを保存する。
          const columns = run(`PRAGMA table_xinfo(${quoteName(name)})`).rows.filter(row => Number(row[6]) === 0).map(row => row[1]);
          const rows = all(`SELECT ${columns.map(column => `quote(${quoteName(column)})`).join(', ')} FROM ${quoteName(name)}`);
          return { name, sql, columns, rows };
        }),
        others: objects.filter(([type]) => type !== 'table').map(row => row[2]),
        sequences: all("SELECT count(*) FROM sqlite_schema WHERE name = 'sqlite_sequence'")[0][0]
          ? all('SELECT name, seq FROM sqlite_sequence').map(([name, seq]) => [name, Number(seq)]) : [],
      };
      return JSON.stringify(dump).length > DB_LIMITS.dumpLength ? { code: 'LIMIT_EXCEEDED', dump: null } : { code: 'OK', dump };
    },

    // 新しい接続に復元してから差し替える。失敗したときは今の DB が残る。
    restore(dump) {
      const next = engine.open();
      try {
        if (dump?.version !== DUMP_VERSION) throw new Error('version');
        const literal = /^(NULL|-?\d+|-?\d+\.\d+(e[+-]?\d+)?|-?9\.0e\+?999|'(?:[^']|'')*'|X'[0-9A-Fa-f]*')$/i;
        const allowed = (sql, types) => {
          const [statement, ...rest] = splitStatements(sql);
          return rest.length === 0 && statement && classify(statement).code === 'OK' && statement.tokens[0].upper === 'CREATE'
            && statement.tokens.slice(1, 4).some(token => types.includes(token.upper));
        };
        next.foreignKeys(false);
        next.run('BEGIN', [], 0);
        for (const { name, sql, columns, rows } of dump.tables) {
          if (!allowed(sql, ['TABLE'])) throw new Error('schema');
          next.run(sql, [], 0);
          for (const row of rows) {
            if (row.length !== columns.length || !row.every(value => literal.test(value))) throw new Error('row');
            next.run(`INSERT INTO ${quoteName(name)} (${columns.map(quoteName).join(', ')}) VALUES (${row.join(', ')})`, [], 0);
          }
        }
        for (const sql of dump.others) {
          if (!allowed(sql, ['INDEX', 'VIEW', 'TRIGGER'])) throw new Error('schema');
          next.run(sql, [], 0);
        }
        for (const [name, seq] of dump.sequences) {
          next.run('DELETE FROM sqlite_sequence WHERE name = ?', [name], 0);
          next.run('INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)', [name, seq], 0);
        }
        next.run('COMMIT', [], 0);
        next.foreignKeys(true);
        // もとの DB に外部キー違反はない。あれば、壊れたか書き換えられたデータ。
        if (next.run('PRAGMA foreign_key_check', [], 1).rows.length) throw new Error('foreign key');
      } catch {
        next.close();
        return { code: 'INVALID_DUMP' };
      }
      connection.close();
      connection = next;
      if (sealed) connection.seal();
      if (events) events = [];
      return { code: 'OK' };
    },

    // 評価と破壊検出のための、全テーブルの内容。
    contents() {
      return Object.fromEntries(tables().map(name => {
        const keys = run(`PRAGMA table_info(${quoteName(name)})`).rows;
        const { columns, rows } = run(`SELECT * FROM ${quoteName(name)}`);
        const primaryKey = keys.filter(row => Number(row[5]) > 0).sort((a, b) => Number(a[5]) - Number(b[5])).map(row => row[1]);
        return [name, { columns, rows, primaryKey }];
      }));
    },
    // recordEvents を呼んでからの、成功した文の記録。
    recordEvents: () => { events = []; },
    events() {
      if (!events) throw new Error('recordEvents を先に呼んでください');
      return structuredClone(events);
    },
    close: () => { if (!broken) connection.close(); broken = true; },
  };
  return api;
}

// プログラム実行環境に渡す窓口。1文ずつ、値は必ず ? で渡す使い方だけを許す。
export function createDbClient(database, { maxCalls = 100 } = {}) {
  let calls = 0;
  return Object.freeze({
    query(sql, params = []) {
      calls += 1;
      if (calls > maxCalls) return { code: 'LIMIT_EXCEEDED', columns: [], rows: [], changes: null };
      const validParams = Array.isArray(params)
        && params.every(value => value === null || typeof value === 'string' || Number.isFinite(value));
      if (!validParams || typeof sql !== 'string' || splitStatements(sql).length !== 1) {
        return { code: 'INVALID_INPUT', columns: [], rows: [], changes: null };
      }
      const { code, results } = database.execute(sql, params);
      const { columns = [], rows = [], changes = null, message = '' } = results[0] ?? {};
      return { code, columns, rows, changes, message };
    },
  });
}
