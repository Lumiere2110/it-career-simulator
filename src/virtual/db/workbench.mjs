// データベース管理の API。表示はせず、画面に出すためのデータだけを返す。エンジンは外から渡す。
//
//   const bench = createWorkbench(engine, { shop: { title: '店舗', setup: 'CREATE TABLE ...' } });
//   bench.execute('SELECT ...');       // 今選んでいるデータベースで実行する
//   bench.catalog(); bench.er();       // 一覧と、ER 図のデータ
//
// どの操作も { code, ... } を返す。ホストのファイルには触らない。CSV と控えは、文字列と JSON で受け渡す。
import { catalogOf, diffCatalogs } from './catalog.mjs';
import { diffContents } from './compare.mjs';
import { formatCsv, parseCsv } from './csv.mjs';
import { createDatabase } from './database.mjs';
import { describeCode, diagnose, planTree } from './diagnose.mjs';
import { definitionsText, diffEr, erDiagram, layoutEr, reviewIndexes, tableDefinitions } from './design.mjs';
import { erModel } from './er.mjs';
import { previewChange } from './impact.mjs';
import { classify, splitStatements } from './statements.mjs';

export const WORKBENCH_LIMITS = { databases: 8, history: 200, backups: 20, pageSize: 200, historySql: 2000, totalBackupLength: 4 * 1024 * 1024 };
const SAVE_VERSION = 1;
const NAME = /^[a-z][a-z0-9_]{0,31}$/;
const quote = name => '"' + name.replaceAll('"', '""') + '"';
const fail = (code, extra = {}) => ({ code, ...describeCode(code), ...extra });
const plain = value => value === null || typeof value === 'string' || Number.isFinite(value);

export function createWorkbench(engine, definitions = {}) {
  const databases = new Map();
  let current = null;
  let sequence = 0;

  function make(name, { title = name, setup = '' } = {}) {
    const database = createDatabase(engine);
    const ready = setup ? database.execute(setup) : { code: 'OK', inTransaction: false };
    if (ready.code !== 'OK' || ready.inTransaction) { database.close(); return { code: ready.code === 'OK' ? 'TRANSACTION_OPEN' : ready.code, diagnosis: diagnose(ready) }; }
    const { dump, code } = database.dump();
    if (code !== 'OK') { database.close(); return { code }; }
    database.seal();
    databases.set(name, { title, database, initial: dump, history: [], backups: [], savepoints: [] });
    return { code: 'OK' };
  }
  const entry = () => databases.get(current);
  // データベースを選んでいないときは、どの操作も同じ結果にする。
  const on = action => (...args) => entry() ? action(entry(), ...args) : fail('NO_DATABASE', { title: 'データベースを選んでいません', hint: '一覧から選んでください。' });
  const settled = action => on((item, ...args) => item.database.execute('SELECT 1').inTransaction ? fail('TRANSACTION_OPEN') : action(item, ...args));

  function record(item, sql, result, source) {
    sequence += 1;
    item.history.push({
      id: sequence, sql: sql.slice(0, WORKBENCH_LIMITS.historySql), code: result.code, source,
      rows: result.results?.findLast(entry => entry.kind === 'query')?.rows.length ?? null,
      changes: result.results?.reduce((sum, entry) => sum + (entry.changes ?? 0), 0) ?? 0,
    });
    item.history.splice(0, Math.max(0, item.history.length - WORKBENCH_LIMITS.history));
    // 取引の状態を表示するために、戻れる地点を覚える。
    for (const { code, sql: text } of result.results ?? []) {
      if (code !== 'OK') continue;
      const words = splitStatements(text)[0].tokens;
      const name = words.at(-1).text.toLowerCase();
      if (words[0].upper === 'SAVEPOINT') item.savepoints.push(name);
      else if (words[0].upper === 'RELEASE') item.savepoints.length = Math.max(0, item.savepoints.lastIndexOf(name));
      else if (words[0].upper === 'ROLLBACK' && words.some(word => word.upper === 'TO')) item.savepoints.length = item.savepoints.lastIndexOf(name) + 1;
    }
    if (!result.inTransaction) item.savepoints = [];
  }
  function run(item, sql, params = [], source = 'sql') {
    const result = item.database.execute(sql, params);
    record(item, typeof sql === 'string' ? sql : '', result, source);
    return { ...result, diagnosis: diagnose(result) };
  }

  const tableOf = (item, name) => catalogOf(item.database).tables.find(table => table.name.toLowerCase() === String(name).toLowerCase());
  const keyOf = table => table.constraints.find(constraint => constraint.type === 'PRIMARY KEY')?.columns ?? [];
  const knownColumns = (table, object) => object && typeof object === 'object' && Object.keys(object).length > 0
    && Object.entries(object).every(([name, value]) => table.columns.some(column => column.name === name) && plain(value));
  // 主キーで1行だけを変える。主キーのない表は、どの行か決められないので SQL で変える。
  const editing = action => on((item, name, ...args) => {
    const table = tableOf(item, name);
    if (!table) return fail('UNKNOWN_TABLE');
    return action(item, table, ...args);
  });
  function whereKey(table, key) {
    const columns = keyOf(table);
    if (!columns.length) return null;
    if (!key || Object.keys(key).length !== columns.length || !columns.every(name => Object.hasOwn(key, name) && plain(key[name]) && key[name] !== null)) return null;
    return { sql: columns.map(name => `${quote(name)} = ?`).join(' AND '), params: columns.map(name => key[name]) };
  }
  // 1行でなければ取り消す。取引の外でも中でも使えるよう、SAVEPOINT で囲む。
  function changeOne(item, sql, params) {
    item.database.execute('SAVEPOINT edit_record');
    const result = run(item, sql, params, 'editor');
    const changed = result.results[0]?.changes;
    if (result.code === 'OK' && changed === 1) { item.database.execute('RELEASE edit_record'); return { code: 'OK', changes: 1 }; }
    item.database.execute('ROLLBACK TO edit_record; RELEASE edit_record');
    return result.code === 'OK' ? fail('ROW_NOT_FOUND', { title: '対象の行がありません', hint: 'ほかの操作で消えていないか、一覧を読み直してください。' }) : result;
  }

  for (const [name, definition] of Object.entries(definitions)) {
    const made = NAME.test(name) ? make(name, definition) : { code: 'INVALID_INPUT' };
    if (made.code !== 'OK') throw new Error(`cannot prepare the database ${name}: ${made.code} ${made.diagnosis?.message ?? ''}`);
    current ??= name;
  }

  const api = {
    // データベース ------------------------------------------------------
    list: () => ({ code: 'OK', current, databases: [...databases].map(([name, { title, database }]) => ({ name, title, tables: database.schema().tables.length })) }),
    use: name => databases.has(name) ? (current = name, { code: 'OK' }) : fail('UNKNOWN_DATABASE', { title: 'そのデータベースはありません', hint: '一覧で名前を確かめてください。' }),
    create(name, { title, setup } = {}) {
      if (!NAME.test(name ?? '')) return fail('INVALID_INPUT', { hint: '名前は、英小文字で始まる 32 文字までの英数字と _ にしてください。' });
      if (databases.has(name)) return fail('ALREADY_EXISTS');
      if (databases.size >= WORKBENCH_LIMITS.databases) return fail('LIMIT_EXCEEDED');
      return make(name, { title, setup });
    },
    drop(name) {
      if (!databases.has(name)) return fail('UNKNOWN_DATABASE');
      databases.get(name).database.close();
      databases.delete(name);
      if (current === name) current = databases.keys().next().value ?? null;
      return { code: 'OK' };
    },
    // 最初の状態に戻す。控えと履歴は残る。
    reset: on(item => { if (item.database.execute('SELECT 1').inTransaction) item.database.execute('ROLLBACK'); item.savepoints = []; return item.database.restore(item.initial); }),

    // SQL ---------------------------------------------------------------
    execute: on((item, sql, params) => run(item, sql, params)),
    // 変更を実行せずに、何行が変わるかと、注意する点を調べる。
    preview: on((item, sql) => previewChange(item.database, sql)),
    history: on(item => ({ code: 'OK', entries: structuredClone(item.history) })),
    clearHistory: on(item => { item.history = []; return { code: 'OK' }; }),
    transaction: on(item => ({ code: 'OK', open: item.database.execute('SELECT 1').inTransaction, savepoints: [...item.savepoints] })),
    // 実行計画。SQL は実行しない。
    plan: on((item, sql) => {
      const statements = splitStatements(String(sql));
      if (statements.length !== 1) return fail('INVALID_INPUT', { hint: '実行計画は、1つの文ごとに調べます。' });
      const { code, kind } = classify(statements[0]);
      if (code !== 'OK') return fail(code);
      if (!['query', 'change'].includes(kind) || ['EXPLAIN', 'PRAGMA'].includes(statements[0].tokens[0].upper)) return fail('INVALID_INPUT', { hint: '検索か、データを変える文を指定してください。' });
      const result = item.database.execute('EXPLAIN QUERY PLAN ' + statements[0].text);
      return result.code === 'OK' ? { code: 'OK', ...planTree(result.results[0].rows) } : { ...result, diagnosis: diagnose(result) };
    }),

    // 設計の情報 --------------------------------------------------------
    catalog: on(item => ({ code: 'OK', ...catalogOf(item.database) })),
    er: on(item => ({ code: 'OK', ...erModel(item.database.schema()) })),
    // ER 図を描くためのデータ。多重度、置く場所の案、最初の状態との差を含む。
    diagram: settled(item => {
      const model = erDiagram(item.database.schema());
      const old = createDatabase(engine);
      try { return old.restore(item.initial).code === 'OK' ? { code: 'OK', ...model, layout: layoutEr(model), changes: diffEr(erDiagram(old.schema()), model) } : fail('INVALID_SAVE'); } finally { old.close(); }
    }),
    // テーブル定義書。notes は人が書く説明。missing は、まだ説明のない表と列。
    definitions: on((item, notes) => { const made = tableDefinitions(catalogOf(item.database), notes); return { code: 'OK', ...made, text: definitionsText(made) }; }),
    indexes: on(item => ({ code: 'OK', findings: reviewIndexes(catalogOf(item.database)) })),

    // レコード ----------------------------------------------------------
    records: editing((item, table, { page = 0, size = 50, orderBy, descending = false } = {}) => {
      if (!Number.isInteger(page) || page < 0 || !Number.isInteger(size) || size < 1 || size > WORKBENCH_LIMITS.pageSize) return fail('INVALID_INPUT');
      if (orderBy !== undefined && !table.columns.some(column => column.name === orderBy)) return fail('UNKNOWN_COLUMN');
      const order = orderBy ? [orderBy, ...keyOf(table).filter(name => name !== orderBy)] : keyOf(table);
      const sql = `SELECT * FROM ${quote(table.name)}${order.length ? ' ORDER BY ' + order.map((name, i) => quote(name) + (i === 0 && descending ? ' DESC' : '')).join(', ') : ''} LIMIT ${size} OFFSET ${page * size}`;
      const { code, results } = item.database.execute(sql);
      return code === 'OK' ? { code, columns: results[0].columns, rows: results[0].rows, key: keyOf(table), total: table.rowCount, page, size, editable: keyOf(table).length > 0 } : fail(code);
    }),
    insertRecord: editing((item, table, values) => {
      if (!knownColumns(table, values)) return fail('UNKNOWN_COLUMN');
      const names = Object.keys(values);
      return changeOne(item, `INSERT INTO ${quote(table.name)} (${names.map(quote).join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, Object.values(values));
    }),
    updateRecord: editing((item, table, key, values) => {
      const where = whereKey(table, key);
      if (!where) return fail('NO_KEY', { title: '行を1つに決められません', hint: '主キーの値をすべて指定してください。主キーのない表は SQL で変更します。' });
      if (!knownColumns(table, values)) return fail('UNKNOWN_COLUMN');
      return changeOne(item, `UPDATE ${quote(table.name)} SET ${Object.keys(values).map(name => `${quote(name)} = ?`).join(', ')} WHERE ${where.sql}`, [...Object.values(values), ...where.params]);
    }),
    deleteRecord: editing((item, table, key) => {
      const where = whereKey(table, key);
      if (!where) return fail('NO_KEY', { title: '行を1つに決められません', hint: '主キーの値をすべて指定してください。' });
      return changeOne(item, `DELETE FROM ${quote(table.name)} WHERE ${where.sql}`, where.params);
    }),

    // CSV ---------------------------------------------------------------
    // 全部入るか、1行も入らないかのどちらか。列の型に合わない値は、行番号を付けて断る。
    importCsv: editing((item, table, source) => {
      const csv = parseCsv(source);
      if (csv.code !== 'OK') return fail(csv.code, { title: 'CSV を読めません', line: csv.line ?? null, hint: csv.reason ?? '量の上限を超えています。' });
      const columns = csv.header.map(name => table.columns.find(column => column.name.toLowerCase() === name.toLowerCase()));
      const unknown = csv.header.find((_, i) => !columns[i]);
      if (unknown) return fail('UNKNOWN_COLUMN', { subject: unknown });
      item.database.execute('SAVEPOINT import_csv');
      const sql = `INSERT INTO ${quote(table.name)} (${columns.map(column => quote(column.name)).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`;
      for (const [n, row] of csv.rows.entries()) {
        const values = row.map((value, i) => value !== null && ['INTEGER', 'REAL', 'NUMERIC'].includes(columns[i].affinity) && /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(value) && Number.isFinite(Number(value)) && (Number.isSafeInteger(Number(value)) || /[.e]/i.test(value)) ? Number(value) : value);
        const wrong = values.findIndex((value, i) => typeof value === 'string' && ['INTEGER', 'REAL'].includes(columns[i].affinity) && !/^[+-]?\d+$/.test(value));
        const result = wrong >= 0 ? { code: 'TYPE_MISMATCH', results: [{ subject: columns[wrong].name }] } : item.database.execute(sql, values);
        if (result.code !== 'OK') {
          item.database.execute('ROLLBACK TO import_csv; RELEASE import_csv');
          return fail(result.code, { line: n + 2, subject: result.results[0]?.subject ?? '', message: result.results[0]?.message ?? '' });
        }
      }
      item.database.execute('RELEASE import_csv');
      record(item, `-- CSV を ${table.name} へ取り込み`, { code: 'OK', results: [{ code: 'FILE', changes: csv.rows.length }], inTransaction: item.savepoints.length > 0 || item.database.execute('SELECT 1').inTransaction }, 'csv');
      return { code: 'OK', imported: csv.rows.length };
    }),
    // 検索の結果か、表の全部を CSV にする。結果が途中で切れたときは渡さない。
    exportCsv: on((item, sql, options) => {
      const statements = splitStatements(String(sql));
      if (statements.length !== 1 || classify(statements[0]).kind !== 'query') return fail('INVALID_INPUT', { hint: '検索の文を1つだけ指定してください。' });
      const result = item.database.execute(sql);
      if (result.code !== 'OK') return { ...result, diagnosis: diagnose(result) };
      const [{ columns, rows, truncated }] = result.results;
      return truncated ? fail('LIMIT_EXCEEDED', { hint: '行が多すぎます。範囲を分けて書き出してください。' }) : { code: 'OK', csv: formatCsv(columns, rows, options), rows: rows.length };
    }),

    // 控えと復元、差分 --------------------------------------------------
    backup: settled((item, label = '') => {
      const { code, dump } = item.database.dump();
      if (code !== 'OK') return fail(code);
      const size = JSON.stringify(dump).length;
      if (item.backups.length >= WORKBENCH_LIMITS.backups || item.backups.reduce((sum, backup) => sum + backup.size, size) > WORKBENCH_LIMITS.totalBackupLength) return fail('LIMIT_EXCEEDED', { hint: '古い控えを消してください。' });
      sequence += 1;
      item.backups.push({ id: sequence, label: String(label).slice(0, 100), size, dump });
      return { code: 'OK', id: sequence };
    }),
    backups: on(item => ({ code: 'OK', backups: item.backups.map(({ id, label, size }) => ({ id, label, size })) })),
    deleteBackup: on((item, id) => { const at = item.backups.findIndex(backup => backup.id === id); if (at < 0) return fail('NOT_FOUND'); item.backups.splice(at, 1); return { code: 'OK' }; }),
    restoreBackup: settled((item, id) => { const backup = item.backups.find(entry => entry.id === id); return backup ? item.database.restore(backup.dump) : fail('NOT_FOUND', { title: 'その控えはありません', hint: '' }); }),
    // 控え（省くと最初の状態）と今の差。構造とデータを別々に返す。
    compare: settled((item, id) => {
      const dump = id === undefined ? item.initial : item.backups.find(entry => entry.id === id)?.dump;
      if (!dump) return fail('NOT_FOUND', { title: 'その控えはありません', hint: '' });
      const old = createDatabase(engine);
      try {
        const { code } = old.restore(dump);
        if (code !== 'OK') return fail(code);
        return { code: 'OK', schema: diffCatalogs(catalogOf(old), catalogOf(item.database)), data: diffContents(old.contents(), item.database.contents()) };
      } finally { old.close(); }
    }),
    // 検査。外部キー違反と、ファイルの整合性。
    verify: on(item => {
      const { code, results } = item.database.execute('PRAGMA integrity_check; PRAGMA foreign_key_check');
      if (code !== 'OK') return fail(code);
      const violations = results[1].rows.map(([table, rowid, parent]) => ({ table, rowid, parent }));
      return { code: 'OK', healthy: results[0].rows[0][0] === 'ok' && !violations.length, integrity: results[0].rows.map(row => row[0]), violations };
    }),

    // 保存 --------------------------------------------------------------
    // 取引中は保存しない。実物でも、確定していない変更は終了すると消える。
    save() {
      const list = [];
      for (const [name, item] of databases) {
        const { code, dump } = item.database.dump();
        if (code !== 'OK') return fail(code, { subject: name });
        list.push({ name, title: item.title, initial: item.initial, dump, history: item.history, backups: item.backups });
      }
      return { code: 'OK', data: JSON.stringify({ version: SAVE_VERSION, current, sequence, databases: list }) };
    },
    // 壊れた保存データなら、今の状態を変えずに INVALID_SAVE を返す。
    load(text) {
      const made = new Map();
      try {
        const saved = JSON.parse(text);
        const need = ok => { if (!ok) throw new Error('save'); };
        need(saved?.version === SAVE_VERSION && Number.isSafeInteger(saved.sequence) && Array.isArray(saved.databases) && saved.databases.length <= WORKBENCH_LIMITS.databases);
        for (const { name, title, initial, dump, history, backups } of saved.databases) {
          need(NAME.test(name) && !made.has(name) && typeof title === 'string' && Array.isArray(history) && history.length <= WORKBENCH_LIMITS.history && Array.isArray(backups) && backups.length <= WORKBENCH_LIMITS.backups);
          need(history.every(item => typeof item?.sql === 'string' && typeof item.code === 'string' && Number.isSafeInteger(item.id)));
          need(backups.every(item => typeof item?.label === 'string' && Number.isSafeInteger(item.id) && Number.isSafeInteger(item.size) && item.dump));
          const database = createDatabase(engine);
          made.set(name, { title, database, initial, history, backups, savepoints: [] });
          for (const check of [initial, ...backups.map(item => item.dump), dump]) need(database.restore(check).code === 'OK');
        }
        need(saved.current === null ? !made.size : made.has(saved.current));
        for (const { database } of databases.values()) database.close();
        databases.clear();
        for (const [name, item] of made) databases.set(name, item);
        ({ current, sequence } = saved);
        return { code: 'OK' };
      } catch {
        for (const { database } of made.values()) database.close();
        return fail('INVALID_SAVE', { title: '保存データが壊れています', hint: '今の状態は変えていません。' });
      }
    },
    close() { for (const { database } of databases.values()) database.close(); databases.clear(); current = null; },
  };
  return api;
}
