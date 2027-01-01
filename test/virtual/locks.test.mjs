import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDatabase } from '../../src/virtual/db/database.mjs';
import { erModel } from '../../src/virtual/db/er.mjs';
import { simulateLocks } from '../../src/virtual/db/locks.mjs';
import { wasmEngine } from './support/wasm-engine.mjs';

const open = sql => { const db = createDatabase(wasmEngine); assert.equal(db.execute(sql).code, 'OK'); return db; };
const touch = (...ids) => `BEGIN; ${ids.map(id => `UPDATE t SET v = 0 WHERE id = ${id};`).join(' ')} COMMIT;`;

test('待ち合いになる順があれば見つけ、そこまでの順を返す', () => {
  const db = open('CREATE TABLE t (id INTEGER PRIMARY KEY, v INTEGER); INSERT INTO t VALUES (1, 1), (2, 2), (3, 3)');
  const before = db.contents();
  const found = simulateLocks({ a: touch(1, 2), b: touch(2, 1) }, db);
  assert.equal(found.deadlock, true);
  assert.deepEqual(found.trace.filter(item => item.event === 'wait').map(({ session, row, holder }) => [session, row, holder]), [['a', 't#2', 'b'], ['b', 't#1', 'a']]);
  assert.deepEqual(found.trace.filter(item => item.event === 'lock').map(item => [item.session, item.row]), [['a', 't#1'], ['b', 't#2']]);
  for (const [sessions, deadlock] of [
    [{ a: touch(1, 2), b: touch(1, 2) }, false], [{ a: touch(1, 1), b: touch(1) }, false], [{ a: touch(1, 2), b: touch(2, 3), c: touch(3, 1) }, true], [{ a: touch(1, 2), b: touch(2, 3), c: touch(1, 3) }, false],
    [{ a: touch(1) + touch(2), b: touch(2, 1) }, false], [{ a: touch(3, 1, 2), b: touch(3, 2, 1) }, false], [{ a: 'UPDATE t SET v = 0', b: touch(2, 1) }, true], [{ a: 'UPDATE T SET v = 0 WHERE v > 2', b: touch(2, 1) }, false],
    [{ a: 'BEGIN; SELECT * FROM t ORDER BY id DESC FOR UPDATE; COMMIT', b: touch(1, 2) }, true], [{ a: 'BEGIN; SELECT * FROM t; COMMIT', b: touch(1, 2) }, false],
  ]) assert.equal(simulateLocks(sessions, db).deadlock, deadlock, JSON.stringify(sessions));
  assert.deepEqual(db.contents(), before);
  for (const [sql, code] of [['BEGIN; UPDATE t SET v = 0', 'TRANSACTION_OPEN'], ['COMMIT', 'TRANSACTION_ERROR'], ['DELETE FROM t', 'UNSUPPORTED_SQL'], ['UPDATE zz SET v = 0', 'UNKNOWN_TABLE'], [touch(...Array(41).fill(1)), 'LIMIT_EXCEEDED']]) {
    assert.deepEqual([simulateLocks({ a: sql }, db).code, simulateLocks({ a: sql }, db).session], [code, 'a'], sql);
  }
});

test('ER 図のデータ：主キー、外部キー、1対1と1対多、複合キー', () => {
  const db = open(`CREATE TABLE p (a INTEGER, b INTEGER, n TEXT UNIQUE, PRIMARY KEY (b, a)); CREATE TABLE one (id INTEGER PRIMARY KEY REFERENCES two);
    CREATE TABLE two (id INTEGER PRIMARY KEY); CREATE TABLE c (x INTEGER NOT NULL, y INTEGER, FOREIGN KEY (x, y) REFERENCES p)`);
  const { entities, relations } = erModel(db.schema());
  assert.deepEqual(relations.map(item => [item.from, item.columns, item.to, item.toColumns, item.cardinality, item.required]),
    [['c', ['x', 'y'], 'p', ['b', 'a'], 'many-to-one', false], ['one', ['id'], 'two', ['id'], 'one-to-one', false]]);
  const p = entities.find(item => item.name === 'p').attributes;
  assert.deepEqual(p.map(item => [item.name, item.primaryKey, item.unique, item.foreignKey]), [['a', true, false, false], ['b', true, false, false], ['n', false, true, false]]);
});
