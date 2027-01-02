import assert from 'node:assert/strict';
import { test } from 'node:test';
import { catalogOf } from '../../src/virtual/db/catalog.mjs';
import { createDatabase } from '../../src/virtual/db/database.mjs';
import { candidateKeys, checkDependency, closure, decompose, definitionsText, diffEr, erDiagram, layoutEr, normalForm, reviewIndexes, tableDefinitions } from '../../src/virtual/db/design.mjs';
import { previewChange } from '../../src/virtual/db/impact.mjs';
import { createWorkbench } from '../../src/virtual/db/workbench.mjs';
import { wasmEngine } from './support/wasm-engine.mjs';

const open = sql => { const database = createDatabase(wasmEngine); assert.equal(database.execute(sql).code, 'OK'); return database; };
const SHOP = `CREATE TABLE customers (customer_id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE);
CREATE TABLE orders (order_id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers ON DELETE CASCADE, memo TEXT);
CREATE TABLE tags (tag_id INTEGER PRIMARY KEY, label TEXT); CREATE TABLE order_tags (order_id INTEGER NOT NULL REFERENCES orders, tag_id INTEGER NOT NULL REFERENCES tags, PRIMARY KEY (order_id, tag_id));
INSERT INTO customers VALUES (1, 'a', 'a@x'), (2, 'b', 'b@x'), (3, 'c', NULL); INSERT INTO orders VALUES (1, 1, 'x'), (2, 1, 'y'), (3, 2, 'z');`;
const kinds = result => result.warnings.map(item => item.kind);

test('変更の前に、変わる行の数と危険を知らせ、データは変えない', () => {
  const database = open(SHOP);
  const before = JSON.stringify(database.contents());
  const look = sql => { const result = previewChange(database, sql); assert.equal(JSON.stringify(database.contents()), before, sql); return result; };
  const all = look("UPDATE customers SET name = 'x'");
  assert.deepEqual(all.tables, [{ table: 'customers', rowCount: 3, inserted: 0, updated: 3, deleted: 0, direct: true }]);
  assert.deepEqual(kinds(all), ['NO_WHERE', 'ALL_ROWS', 'NOT_IN_TRANSACTION']);
  const cascade = look('DELETE FROM customers WHERE customer_id = 1');
  assert.deepEqual(cascade.tables.map(item => [item.table, item.deleted, item.direct]), [['customers', 1, true], ['orders', 2, false]]);
  assert.deepEqual(kinds(cascade), ['CASCADE', 'NOT_IN_TRANSACTION']);
  assert.deepEqual(kinds(look("UPDATE customers SET name = (SELECT 'q' WHERE 1) ")), ['NO_WHERE', 'ALL_ROWS', 'NOT_IN_TRANSACTION'], '副問い合わせの WHERE は数えない');
  assert.deepEqual(kinds(look('DELETE FROM orders WHERE order_id = 99')), ['NO_ROWS', 'NOT_IN_TRANSACTION']);
  assert.equal(look('INSERT INTO orders VALUES (1, 1, NULL)').code, 'UNIQUE_VIOLATION');
  for (const sql of ['', 'SELECT 1', 'DROP TABLE orders', 'BEGIN; DELETE FROM orders; COMMIT']) assert.equal(look(sql).code, 'INVALID_INPUT', sql);
  database.execute("BEGIN; UPDATE orders SET memo = 'open' WHERE order_id = 1");
  assert.deepEqual(kinds(previewChange(database, 'DELETE FROM orders WHERE order_id = 3')), []);
  const still = database.execute('SELECT memo FROM orders WHERE order_id = 1; ROLLBACK');
  assert.deepEqual(still.results[0].rows, [['open']], '取引中の変更は残る');
  database.close();
});

test('関数従属から候補キーと正規形を判定し、第3正規形に分ける', () => {
  const columns = ['order_id', 'line_no', 'ordered_on', 'email', 'name', 'product', 'price', 'quantity'];
  const rules = [[['order_id'], ['ordered_on', 'email']], [['email'], ['name']], [['product'], ['price']], [['order_id', 'line_no'], ['product', 'quantity']]];
  assert.deepEqual(closure(['email'], rules), ['email', 'name']);
  assert.deepEqual(candidateKeys(columns, rules), [['order_id', 'line_no']]);
  assert.equal(normalForm(columns, rules).form, 1);
  const split = decompose(columns, rules).map(table => table.columns.toSorted().join()).sort();
  assert.deepEqual(split, ['email,name', 'email,order_id,ordered_on', 'line_no,order_id,product,quantity', 'price,product']);
  assert.equal(normalForm(['id', 'zip', 'city'], [[['id'], ['zip', 'city']], [['zip'], ['city']]]).form, 2);
  assert.equal(normalForm(['id', 'name'], [[['id'], ['name']]]).form, 'BCNF');
  const teach = [[['student', 'subject'], ['teacher']], [['teacher'], ['subject']]];
  assert.equal(normalForm(['student', 'subject', 'teacher'], teach).form, 3);
  assert.equal(candidateKeys(['student', 'subject', 'teacher'], teach).length, 2);
  assert.equal(normalForm(['a'], [[['a'], ['b']]]).code, 'UNKNOWN_COLUMN');
  assert.ok(decompose(['a', 'b', 'c'], [[['a'], ['b']]]).some(table => table.columns.join() === 'a,c'), '元の行を決める表が残る');
});

test('データが従属に反する例を見つける', () => {
  const database = open("CREATE TABLE t (a TEXT, b TEXT, c TEXT); INSERT INTO t VALUES ('1', 'x', 'p'), ('1', 'x', 'q'), ('2', 'y', 'p'), (NULL, 'z', 'p'), (NULL, 'w', 'p')");
  assert.deepEqual(checkDependency(database, 't', ['a'], ['b']), { code: 'OK', holds: true, examples: [] });
  assert.deepEqual(checkDependency(database, 'T', ['a'], ['c']).examples, [['1', 2]]);
  assert.equal(checkDependency(database, 'none', ['a'], ['b']).code, 'UNKNOWN_TABLE');
  assert.equal(checkDependency(database, 't', ['a'], ['z"']).code, 'UNKNOWN_COLUMN');
  database.close();
});

test('ER 図のデータ、配置、差分を作る', () => {
  const database = open(SHOP);
  const before = erDiagram(database.schema());
  assert.deepEqual(before.bridges, ['order_tags']);
  const line = before.relations.find(item => item.from === 'orders');
  assert.deepEqual([line.parent, line.child, line.identifying], [{ min: 1, max: 1 }, { min: 0, max: null }, false]);
  const layout = layoutEr(before);
  const x = name => layout.boxes.find(box => box.name === name).x;
  assert.ok(x('customers') < x('orders') && x('orders') < x('order_tags') && x('tags') < x('order_tags'));
  for (const [i, a] of layout.boxes.entries()) for (const b of layout.boxes.slice(i + 1)) assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y, `${a.name} と ${b.name} が重なる`);
  assert.deepEqual(layoutEr(before), layout);
  database.execute('ALTER TABLE orders ADD COLUMN paid_on TEXT; DROP TABLE order_tags; CREATE TABLE staff (staff_id INTEGER PRIMARY KEY, boss INTEGER REFERENCES staff)');
  const after = erDiagram(database.schema());
  const changed = diffEr(before, after);
  assert.deepEqual(changed.entities.filter(item => item.change !== 'same').map(item => [item.id, item.change]), [['order_tags', 'removed'], ['orders', 'changed'], ['staff', 'added']]);
  assert.deepEqual(changed.attributes, [{ id: 'paid_on', change: 'added', entity: 'orders' }]);
  assert.equal(after.relations.find(item => item.from === 'staff').self, true);
  assert.ok(layoutEr(after).boxes.length === 4, '自分を参照する表や循環でも止まらない');
  database.close();
});

test('テーブル定義書と、索引の見直し', () => {
  const database = open(SHOP + 'CREATE INDEX a ON orders (customer_id); CREATE INDEX b ON orders (customer_id, memo); CREATE INDEX mail ON customers (email);');
  const made = tableDefinitions(catalogOf(database), { orders: { summary: '注文', columns: { memo: '自由 | 記入' } } });
  const orders = made.tables.find(table => table.name === 'orders');
  assert.deepEqual([orders.summary, orders.columns[1].references, orders.columns[1].required], ['注文', 'customers.customer_id', true]);
  assert.ok(made.missing.includes('orders.customer_id') && !made.missing.includes('orders.memo'));
  assert.match(definitionsText(made), /\| 3 \| memo \| TEXT .*自由 \\\| 記入 \|/);
  const found = reviewIndexes(catalogOf(database));
  assert.deepEqual(found.filter(item => item.kind === 'REDUNDANT').map(item => item.index).sort(), ['a', 'mail']);
  assert.deepEqual(found.filter(item => item.kind !== 'REDUNDANT').map(item => [item.table, ...item.columns]), [['order_tags', 'tag_id']]);
  database.close();
});

test('管理の API から使え、調べるだけの操作では何も変わらない', () => {
  const bench = createWorkbench(wasmEngine, { shop: { setup: SHOP } });
  const saved = bench.save().data;
  assert.equal(bench.preview('DELETE FROM orders').tables[0].deleted, 3);
  assert.equal(bench.diagram().changes.entities.every(item => item.change === 'same'), true);
  assert.match(bench.definitions().text, /## customers/);
  assert.equal(bench.indexes().findings.length, 2);
  assert.equal(bench.save().data, saved);
  bench.close();
});
