import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { compareResults, diffContents } from '../../src/virtual/db/compare.mjs';
import { createDatabase, createDbClient } from '../../src/virtual/db/database.mjs';
import { splitStatements } from '../../src/virtual/db/statements.mjs';
import { wasmEngine } from './support/wasm-engine.mjs';

const open = sql => {
  const db = createDatabase(wasmEngine);
  if (sql) assert.equal(db.execute(sql).code, 'OK');
  return db;
};
const SHOP = `CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, price REAL CHECK (price > 0));
  CREATE TABLE sales (item_id INTEGER REFERENCES items (id), amount INTEGER);
  INSERT INTO items (name, price) VALUES ('a;''b', 1.5), ('c', 2);
  INSERT INTO sales VALUES (1, 9007199254740993), (1, NULL);`;

test('文の分割は、文字列・注釈・トリガーの中の ; に惑わされない', () => {
  const sql = "SELECT ';' ; -- a;b\n/* ; */ SELECT 1;; CREATE TRIGGER t AFTER INSERT ON x BEGIN UPDATE x SET a = CASE WHEN 1 THEN 2 END; DELETE FROM y; END; SELECT 2";
  assert.deepEqual(splitStatements(sql).map(item => item.tokens[0].upper), ['SELECT', 'SELECT', 'CREATE', 'SELECT']);
  assert.ok(splitStatements('SELECT 1;'.repeat(5000)).length === 5000);
});

test('制約違反と SQL の誤りを、種類と場所で区別する', () => {
  const db = open(SHOP);
  const cases = [
    ["INSERT INTO items (name) VALUES ('c')", 'UNIQUE_VIOLATION', 'items.name'], ['INSERT INTO items (price) VALUES (1)', 'NOT_NULL_VIOLATION', 'items.name'],
    ["INSERT INTO items (name, price) VALUES ('z', 0)", 'CHECK_VIOLATION', 'price > 0'], ['INSERT INTO sales VALUES (99, 1)', 'FOREIGN_KEY_VIOLATION', ''],
    ['DELETE FROM items WHERE id = 1', 'FOREIGN_KEY_VIOLATION', ''], ['SELECT x FROM items', 'UNKNOWN_COLUMN', 'x'], ['SELECT * FROM none', 'UNKNOWN_TABLE', 'none'],
    ['SELECT * FROM', 'SYNTAX_ERROR', ''], ['SELEC 1', 'SYNTAX_ERROR', 'SELEC'], ['COMMIT', 'TRANSACTION_ERROR', ''], ['SELECT nofunc(1)', 'UNKNOWN_FUNCTION', 'nofunc'],
  ];
  for (const [sql, code, subject] of cases) {
    const result = db.execute(sql);
    assert.deepEqual([result.code, result.results[0].subject], [code, subject], sql);
  }
});

test('取引、更新行数、途中のエラー', () => {
  const db = open(SHOP);
  let run = db.execute('BEGIN; UPDATE items SET price = 9; SELECT price FROM items');
  assert.equal(run.results[1].changes, 2);
  assert.deepEqual([run.results[2].rows, run.inTransaction], [[[9], [9]], true]);
  assert.equal(db.dump().code, 'TRANSACTION_OPEN');
  db.execute('ROLLBACK');
  assert.deepEqual(db.execute('SELECT price FROM items').results[0].rows, [[1.5], [2]]);
  run = db.execute("INSERT INTO items (name) VALUES ('d'); SELECT nope; INSERT INTO items (name) VALUES ('e')");
  assert.deepEqual([run.code, run.results.length], ['UNKNOWN_COLUMN', 2]);
  assert.equal(db.execute('SELECT name FROM items').results[0].rows.length, 3);
});

test('控えからの復元は、値・索引・VIEW・採番まで元に戻す', () => {
  const db = open(SHOP + "CREATE INDEX price_index ON items (price); CREATE VIEW cheap AS SELECT name FROM items WHERE price < 2; CREATE TABLE b (v BLOB); INSERT INTO b VALUES (x'00ff'), ('改行\n''');");
  db.execute('DELETE FROM sales; DELETE FROM items WHERE id = 2');
  const { dump } = db.dump();
  const saved = JSON.stringify(dump);
  db.execute('DROP TABLE sales; UPDATE items SET price = 100');
  assert.equal(db.restore(JSON.parse(saved)).code, 'OK');
  assert.equal(JSON.stringify(db.dump().dump), saved);
  db.execute("INSERT INTO items (name) VALUES ('new')");
  assert.equal(db.execute("SELECT id FROM items WHERE name = 'new'").results[0].rows[0][0], 3);
  assert.equal(db.execute('INSERT INTO sales VALUES (99, 1)').code, 'FOREIGN_KEY_VIOLATION');
});

test('壊れた控えや、SQL を仕込んだ控えは拒否し、今の DB を残す', () => {
  const db = open(SHOP);
  const edit = change => { const copy = structuredClone(db.dump().dump); change(copy); return copy; };
  for (const dump of [null, {}, edit(d => { d.version = 2; }), edit(d => { d.tables[0].sql = "ATTACH 'x' AS y"; }),
    edit(d => { d.tables[0].sql += '; DROP TABLE items'; }), edit(d => { d.tables[0].rows[0][1] = '(SELECT 1)'; }),
    edit(d => { d.tables[0].rows[0].pop(); }), edit(d => { d.tables[1].rows[0][0] = '77'; }), edit(d => { d.others.push('DROP TABLE items'); })]) {
    assert.equal(db.restore(dump).code, 'INVALID_DUMP');
  }
  assert.equal(db.execute('SELECT * FROM items').results[0].rows.length, 2);
});

test('仮想 DB の外に出る操作を断る', () => {
  const db = open(SHOP);
  const refused = ["ATTACH 'C:/x.db' AS x", 'DETACH x', "VACUUM INTO 'x'", 'PRAGMA foreign_keys = OFF', 'PRAGMA foreign_keys(0)', 'PRAGMA journal_mode',
    "SELECT load_extension('x')", "SELECT \"load_extension\"('x')", "SELECT readfile('x')", 'SELECT randomblob(1000000000)', 'CREATE VIRTUAL TABLE x USING fts5(a)', "SELECT * FROM pragma_table_info('items')"];
  for (const sql of refused) assert.equal(db.execute(sql).code, 'FORBIDDEN_SQL', sql);
  for (const sql of ['GRANT ALL ON items TO x', 'TRUNCATE items']) assert.equal(db.execute(sql).code, 'UNSUPPORTED_SQL', sql);
  assert.equal(db.execute('WITH t AS (SELECT 1 AS t) SELECT t FROM t').code, 'OK');
  assert.equal(db.execute('PRAGMA table_info(items)').code, 'OK');
  const wide = db.execute(`INSERT INTO sales (amount) VALUES ${Array(1100).fill('(1)').join()}; SELECT * FROM sales`).results[1];
  assert.deepEqual([wide.rows.length, wide.truncated], [1000, true]);
});

test('PostgreSQL との違いを知らせる', () => {
  const db = open();
  assert.match(db.execute('CREATE TABLE a (id INTEGER PRIMARY KEY AUTOINCREMENT, name VARCHAR(3))').notes.join(), /IDENTITY.*VARCHAR/s);
  assert.equal(db.execute("INSERT INTO a (name) VALUES ('長さを検査しない')").code, 'OK');
  assert.deepEqual(db.execute("SELECT 'AUTOINCREMENT' -- ifnull(").notes, []);
});

test('構造の取得', () => {
  const [items, sales] = open(SHOP).schema().tables;
  assert.deepEqual([items.name, items.rowCount, items.columns[1].notNull, items.indexes[0].unique], ['items', 2, true, true]);
  assert.deepEqual(sales.foreignKeys.map(({ from, table, to }) => [from, table, to]), [['item_id', 'items', 'id']]);
});

test('結果の比較は、列名・行順・許容差を切り替えられる', () => {
  const expected = { columns: ['a', 'b'], rows: [[1, 'x'], [2, 'y'], [2, 'y']] };
  const check = (columns, rows, options) => compareResults({ columns, rows }, expected, options).reason;
  const mixed = [[2, 'y'], [1, 'x'], [2, 'y']];
  assert.equal(check(['A', 'b'], mixed), null);
  assert.equal(check(['a', 'b'], mixed, { rowOrder: true }), 'ROW_ORDER');
  assert.equal(check(['a', 'b'], [[1, 'x'], [1, 'x'], [2, 'y']]), 'ROW_VALUES');
  assert.equal(check(['a', 'b'], [[1, 'x'], [2, 'y']]), 'ROW_COUNT');
  assert.equal(check(['a', 'b'], [['1', 'x'], [2, 'y'], [2, 'y']]), 'ROW_VALUES');
  assert.equal(check(['c', 'd'], mixed), 'COLUMN_NAMES');
  assert.equal(check(['c', 'd'], mixed, { columnNames: 'ignore' }), null);
  assert.equal(check(['b', 'a'], mixed.map(([a, b]) => [b, a]), { columnNames: 'any_order' }), null);
  assert.equal(check(['a', 'b'], [[1.001, 'x'], [2, 'y'], [2, 'y']], { tolerance: 0.01 }), null);
});

test('データ破壊の検出', () => {
  const db = open(SHOP);
  const before = db.contents();
  db.execute("UPDATE items SET price = 3 WHERE id = 2; DELETE FROM sales WHERE amount IS NULL; INSERT INTO items (name) VALUES ('n'); CREATE TABLE t (a)");
  assert.deepEqual(diffContents(before, db.contents()).map(({ table, type, columns }) => [table, type, columns]),
    [['items', 'updated', ['price']], ['items', 'inserted', undefined], ['sales', 'deleted', undefined], ['t', 'table_added', undefined]]);
});

test('プログラム実行環境の窓口は、1文・パラメーター・回数を制限する', () => {
  const client = createDbClient(open(SHOP), { maxCalls: 4 });
  assert.deepEqual(client.query('SELECT name FROM items WHERE name = ?', ["c' OR 1=1 --"]).rows, []);
  assert.deepEqual(client.query('SELECT name FROM items WHERE id = ?', [2]).rows, [['c']]);
  assert.equal(client.query('SELECT 1; SELECT 2').code, 'INVALID_INPUT');
  assert.equal(client.query('SELECT ?', [{}]).code, 'INVALID_INPUT');
  assert.equal(client.query('SELECT 1').code, 'LIMIT_EXCEEDED');
});

test('長く使っても、実行した文の記録でメモリが増え続けない。評価のときは記録する', () => {
  setFlagsFromString('--expose-gc');
  const gc = runInNewContext('gc');
  const db = open('CREATE TABLE a (id INTEGER PRIMARY KEY, n TEXT)');
  const use = times => {
    for (let n = 0; n < times; n += 1) db.execute(`INSERT INTO a VALUES (${n % 50}, 'x') ON CONFLICT (id) DO UPDATE SET n = '${n}'; SELECT count(*) FROM a`);
    gc();
    return process.memoryUsage().heapUsed;
  };
  const before = use(2000);
  assert.ok(use(12_000) - before < 2 * 1024 * 1024);
  assert.throws(() => db.events(), /recordEvents/);
  db.recordEvents();
  db.execute('DELETE FROM a; SELECT 1');
  assert.deepEqual(db.events().map(({ kind, changes, tables }) => [kind, changes, tables]), [['change', 50, ['a']], ['query', null, []]]);
});

test('大きすぎる内容は、JavaScript 側に組み立てる前に断る', async () => {
  const { wasmEngine } = await import('./support/wasm-engine.mjs');
  let largest = 0;
  const engine = { ...wasmEngine, open() {
    const connection = wasmEngine.open();
    return { ...connection, run(...args) { const result = connection.run(...args); largest = Math.max(largest, JSON.stringify(result.rows).length); return result; } };
  } };
  const database = createDatabase(engine);
  // 約 20 MB。結果の表示には出ないので、実行そのものは成功する。
  const filled = database.execute("CREATE TABLE big (id INTEGER PRIMARY KEY, body BLOB); WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < 20) INSERT INTO big SELECT x, printf('%.*c', 900000, 'a') FROM n");
  assert.equal(filled.code, 'OK');
  largest = 0;
  assert.deepEqual(database.dump(), { code: 'LIMIT_EXCEEDED', dump: null });
  assert.ok(largest < 2000, `取り出した最大の長さ ${largest}`);
  assert.equal(database.execute('DELETE FROM big').code, 'OK');
  assert.equal(database.dump().code, 'OK');
  database.close();
});
