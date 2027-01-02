import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatCsv, parseCsv } from '../../src/virtual/db/csv.mjs';
import { createWorkbench } from '../../src/virtual/db/workbench.mjs';
import { wasmEngine } from './support/wasm-engine.mjs';

const setup = `
CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE, rank TEXT NOT NULL DEFAULT 'C' CONSTRAINT valid_rank CHECK (rank IN ('A', 'B', 'C')));
CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers (id) ON DELETE RESTRICT, amount INTEGER NOT NULL CHECK (amount > 0), note TEXT);
CREATE TABLE logs (body TEXT);
CREATE INDEX orders_customer ON orders (customer_id);
CREATE VIEW totals AS SELECT customer_id, sum(amount) AS total FROM orders GROUP BY customer_id;
CREATE TRIGGER orders_log AFTER INSERT ON orders BEGIN INSERT INTO logs VALUES ('order ' || new.id); END;
INSERT INTO customers (id, name, email) VALUES (1, '青木', 'aoki@example.test'), (2, '井上', NULL);
INSERT INTO orders VALUES (1, 1, 1000, NULL), (2, 1, 500, '急ぎ');`;
const open = () => createWorkbench(wasmEngine, { shop: { title: '店舗', setup }, hr: { setup: 'CREATE TABLE staff (id INTEGER PRIMARY KEY)' } });

test('複数のデータベースは、互いに見えない', () => {
  const bench = open();
  assert.deepEqual(bench.list().databases.map(({ name, tables }) => [name, tables]), [['shop', 3], ['hr', 1]]);
  bench.use('hr');
  assert.equal(bench.execute('SELECT * FROM customers').diagnosis.code, 'UNKNOWN_TABLE');
  assert.equal(bench.create('hr').code, 'ALREADY_EXISTS');
  assert.equal(bench.create('../x').code, 'INVALID_INPUT');
  bench.drop('hr');
  assert.equal(bench.list().current, 'shop');
  bench.drop('shop');
  assert.equal(bench.execute('SELECT 1').code, 'NO_DATABASE');
});

test('表・列・制約・索引・VIEW・トリガーの一覧', () => {
  const { tables, views } = open().catalog();
  const [customers, , orders] = tables;
  assert.deepEqual(customers.constraints.map(({ type }) => type), ['PRIMARY KEY', 'NOT NULL', 'NOT NULL', 'UNIQUE', 'CHECK']);
  assert.deepEqual(customers.constraints.at(-1), { type: 'CHECK', name: 'valid_rank', columns: [], expression: "rank IN ('A', 'B', 'C')" });
  assert.equal(orders.constraints.find(({ type }) => type === 'FOREIGN KEY').onDelete, 'RESTRICT');
  assert.deepEqual(orders.indexes.map(({ name, automatic }) => [name, automatic]), [['orders_customer', false]]);
  assert.equal(orders.triggers[0].name, 'orders_log');
  assert.equal(views[0].name, 'totals');
});

test('レコードの編集は1行だけに効き、制約に反すると元のまま', () => {
  const bench = open();
  assert.equal(bench.insertRecord('customers', { id: 3, name: "O'Hara", email: 'x@example.test' }).code, 'OK');
  assert.equal(bench.updateRecord('customers', { id: 3 }, { rank: 'Z' }).diagnosis.code, 'CHECK_VIOLATION');
  assert.equal(bench.updateRecord('customers', { id: 99 }, { rank: 'A' }).code, 'ROW_NOT_FOUND');
  assert.equal(bench.updateRecord('customers', {}, { rank: 'A' }).code, 'NO_KEY');
  assert.equal(bench.updateRecord('customers', { id: 3 }, { 'rank" = 1; --': 'A' }).code, 'UNKNOWN_COLUMN');
  assert.equal(bench.deleteRecord('customers', { id: 1 }).diagnosis.code, 'FOREIGN_KEY_VIOLATION');
  assert.equal(bench.records('logs').editable, false);
  assert.equal(bench.deleteRecord('logs', { body: 'x' }).code, 'NO_KEY');
  const page = bench.records('customers', { size: 2, orderBy: 'name', descending: true });
  assert.deepEqual([page.rows.length, page.total], [2, 3]);
  // 取引の中でも使え、取引を終わらせない。
  bench.execute('BEGIN');
  bench.updateRecord('customers', { id: 3 }, { rank: 'A' });
  assert.equal(bench.transaction().open, true);
  bench.execute('ROLLBACK');
  assert.equal(bench.execute('SELECT rank FROM customers WHERE id = 3').results[0].rows[0][0], 'C');
});

test('取引の状態と、戻れる地点', () => {
  const bench = open();
  bench.execute('BEGIN; SAVEPOINT a; SAVEPOINT b; DELETE FROM orders; ROLLBACK TO a;');
  assert.deepEqual(bench.transaction(), { code: 'OK', open: true, savepoints: ['a'] });
  assert.equal(bench.backup().code, 'TRANSACTION_OPEN');
  assert.equal(bench.save().code, 'TRANSACTION_OPEN');
  bench.execute('COMMIT');
  assert.deepEqual(bench.transaction(), { code: 'OK', open: false, savepoints: [] });
});

test('CSV: 取り込みは全部か0行。書き出したものはそのまま読める', () => {
  const bench = open();
  assert.deepEqual(bench.importCsv('orders', 'id,customer_id,amount,note\r\n3,1,10,"a,""b""\n改行"\r\n4,2,20,\r\n'), { code: 'OK', imported: 2 });
  const bad = bench.importCsv('orders', 'id,customer_id,amount\n5,1,10\n6,9,10\n');
  assert.deepEqual([bad.code, bad.line], ['FOREIGN_KEY_VIOLATION', 3]);
  assert.equal(bench.importCsv('orders', 'id,customer_id,amount\n5,1,十\n').line, 2);
  assert.equal(bench.importCsv('orders', 'id,nope\n1,2\n').subject, 'nope');
  assert.equal(bench.execute('SELECT count(*) FROM orders').results[0].rows[0][0], 4);
  const { csv } = bench.exportCsv('SELECT note FROM orders ORDER BY id');
  assert.deepEqual(parseCsv(csv).rows, [[null], ['急ぎ'], ['a,"b"\n改行'], [null]]);
  assert.equal(bench.exportCsv('DELETE FROM orders').code, 'INVALID_INPUT');
  assert.equal(formatCsv(['x'], [['=1+1'], [-5]], { safe: true }), "x\r\n'=1+1\r\n-5\r\n");
  for (const source of ['a,b\n1\n', 'a,a\n1,2\n', '"a\n', 'a\nb"c\n', 'a\n"b"c\n', '']) assert.equal(parseCsv(source).code, 'INVALID_CSV', source);
});

test('控え・復元・初期化と、構造とデータの差', () => {
  const bench = open();
  const { id } = bench.backup('変更前');
  bench.execute("ALTER TABLE customers ADD COLUMN phone TEXT; DROP INDEX orders_customer; CREATE TABLE tags (name TEXT CHECK (name <> '')); UPDATE orders SET amount = 1 WHERE id = 1;");
  const { schema, data } = bench.compare(id);
  assert.deepEqual(schema.map(({ type, object, name }) => [type, object, name]), [['added', 'table', 'tags'], ['added', 'column', 'phone'], ['removed', 'index', 'orders_customer']]);
  assert.deepEqual(data.find(change => change.table === 'orders').next.amount, 1);
  bench.restoreBackup(id);
  assert.deepEqual(bench.compare().schema, []);
  assert.deepEqual(bench.compare().data, []);
  bench.execute('BEGIN; DROP TABLE logs');
  bench.reset();
  assert.equal(bench.transaction().open, false);
  assert.ok(bench.catalog().tables.some(({ name }) => name === 'logs'));
  assert.equal(bench.verify().healthy, true);
});

test('実行計画は木で返し、SQL は実行しない', () => {
  const bench = open();
  const slow = bench.plan('SELECT * FROM orders WHERE amount > 5 ORDER BY note');
  assert.deepEqual(slow.warnings.map(({ kind }) => kind), ['full_scan', 'temporary_sort']);
  assert.equal(bench.plan('SELECT * FROM orders WHERE customer_id = 1').nodes[0].index, 'orders_customer');
  assert.equal(bench.plan('DELETE FROM orders').code, 'OK');
  assert.equal(bench.records('orders').total, 2);
  assert.equal(bench.plan("ATTACH 'x' AS y").code, 'FORBIDDEN_SQL');
  assert.equal(bench.plan('SELECT 1; DROP TABLE orders').code, 'INVALID_INPUT');
});

test('エラーの診断は、何番目の文かと、残った変更を伝える', () => {
  const { diagnosis } = open().execute("DELETE FROM logs; UPDATE orders SET amount = 0;");
  assert.deepEqual([diagnosis.code, diagnosis.statement, diagnosis.applied], ['CHECK_VIOLATION', 2, 1]);
  assert.match(diagnosis.recovery, /確定しています/);
});

test('履歴・控えを含めて保存でき、壊れたデータは受け付けない', () => {
  const bench = open();
  bench.execute('UPDATE orders SET amount = 7 WHERE id = 2');
  bench.backup('控え');
  const { data } = bench.save();
  const other = createWorkbench(wasmEngine);
  assert.equal(other.load(data).code, 'OK');
  assert.equal(other.save().data, data);
  assert.deepEqual(other.history(), bench.history());
  for (const broken of ['', '{}', data.replace('"version":1', '"version":9'), data.replace("CREATE TABLE customers", "CREATE VIRTUAL TABLE customers"), data.slice(0, -5)]) assert.equal(other.load(broken).code, 'INVALID_SAVE');
  assert.equal(other.save().data, data, '失敗しても今の状態は変わらない');
});
