import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createDatabase, sealedEngine } from '../../src/virtual/db/database.mjs';
import { globMatch, likeMatch } from '../../src/virtual/db/engine-wasm.mjs';
import { evaluateSqlTask } from '../../src/virtual/adapter.mjs';
import { databaseExtension } from '../../src/virtual/training/evaluate-database.mjs';
import { submissions } from './support/submissions.mjs';
import { wasmEngine } from './support/wasm-engine.mjs';

const engine = sealedEngine(wasmEngine);
const read = id => JSON.parse(readFileSync(new URL(`../../src/virtual/training/cases/${id}.json`, import.meta.url)));
const open = (setup = "CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO t VALUES (1, 'a'), (2, 'b'), (3, 'c');") => {
  const database = createDatabase(engine);
  assert.equal(database.execute(setup).code, 'OK');
  database.seal();
  return database;
};

test('制限を掛けた接続でも、DB 業務の正解はすべて合格し、誤答はすべて不合格になる', () => {
  for (const [id, { right, wrong }] of Object.entries(submissions)) {
    const grade = sql => evaluateSqlTask(read(id), sql, engine, false, databaseExtension);
    for (const sql of Object.values(right)) assert.ok(grade(sql).passed, `${id} ${JSON.stringify(sql).slice(0, 300)} ${grade(sql).comments}`);
    for (const sql of Object.values(wrong)) assert.ok(!grade(Array.isArray(sql) ? sql[0] : sql).passed, `${id} ${JSON.stringify(sql).slice(0, 300)}`);
  }
});

test('終わらない SQL、膨らむ値、外への操作、決めていない関数は、動かす前か途中で止まる', () => {
  const big = "'" + 'a'.repeat(3000) + "'";
  for (const [sql, ...codes] of [
    ['WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n) SELECT max(x) FROM n', 'FORBIDDEN_SQL'],
    ['WITH n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n) SELECT max(x) FROM n', 'FORBIDDEN_SQL'],
    ["ATTACH 'x' AS y", 'FORBIDDEN_SQL'], ['PRAGMA writable_schema = ON', 'FORBIDDEN_SQL'], ['PRAGMA max_page_count = 999999', 'FORBIDDEN_SQL'],
    ["SELECT load_extension('x')", 'FORBIDDEN_SQL'], ['SELECT randomblob(9)', 'FORBIDDEN_SQL'], ["SELECT printf('%9999d', 1)", 'LIMIT_EXCEEDED', 'MEMORY_LIMIT'], ['SELECT hex(1)', 'FORBIDDEN_SQL'], ["SELECT sqlite_rename_table('a','b','c','d','e','f',1)", 'FORBIDDEN_SQL', 'SQL_ERROR', 'UNKNOWN_FUNCTION'], ["SELECT 'a' GLOB zeroblob(9)", 'SQL_ERROR', 'FORBIDDEN_SQL'],
    ['SELECT * FROM pragma_table_info(\'t\')', 'FORBIDDEN_SQL'], ['SELECT value FROM json_each(\'[1]\')', 'FORBIDDEN_SQL', 'UNKNOWN_TABLE'],
    [`SELECT ${big} || ${big} || ${big}`, 'LIMIT_EXCEEDED'],
    ['INSERT INTO t (name) SELECT a.name FROM ' + Array.from('abcdefghijklmnop', x => 't ' + x).join(', '), 'TIME_LIMIT', 'LIMIT_EXCEEDED'],
    ['SELECT count(*) FROM ' + Array.from({ length: 16 }, (_, i) => 't x' + i).join(', '), 'TIME_LIMIT'],
    [`SELECT sum(length(replace(${big} || a.id || b.id || c.id || d.id, '${'a'.repeat(1500)}b', ''))) FROM t a, t b, t c, t d, t e, t f, t g, t h, t i`, 'TIME_LIMIT'],
    [`SELECT count(*) FROM t a, t b, t c, t d, t e, t f, t g WHERE ${big} || a.id LIKE '${'%a'.repeat(200)}%b'`, 'TIME_LIMIT', 'OK'],
  ]) {
    const database = open();
    const started = performance.now();
    const { code } = database.execute(sql);
    assert.ok(codes.includes(code), `${sql.slice(0, 120)} → ${code}`);
    assert.ok(performance.now() - started < 2500, `${sql.slice(0, 120)} ${Math.round(performance.now() - started)}ms`);
    if (database.execute('SELECT 1').inTransaction) database.execute('ROLLBACK');
    assert.equal(database.execute('SELECT count(*) FROM t').results[0].rows[0][0], 3, '止めた後も、元のデータが残る: ' + sql.slice(0, 80));
    database.close();
  }
});

test('VIEW や TRIGGER に隠しても、制限は外れず、元に戻した後も続く', () => {
  const database = open();
  assert.equal(database.execute('CREATE VIEW v AS WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n) SELECT max(x) AS m FROM n').code, 'OK');
  assert.equal(database.execute('SELECT * FROM v').code, 'FORBIDDEN_SQL');
  database.execute('DROP VIEW v; CREATE TRIGGER g AFTER INSERT ON t BEGIN INSERT INTO t (name) SELECT hex(1); END');
  assert.equal(database.execute("INSERT INTO t (name) VALUES ('x')").code, 'FORBIDDEN_SQL');
  database.execute('DROP TRIGGER g');
  const { dump } = database.dump();
  assert.equal(database.restore(dump).code, 'OK');
  assert.equal(database.execute('SELECT randomblob(9)').code, 'FORBIDDEN_SQL');
});

test('データのある表に、制約と初期値の付いた列を足せる', () => {
  const database = open();
  assert.equal(database.execute('ALTER TABLE t ADD COLUMN reserved INTEGER NOT NULL DEFAULT 0 CHECK (reserved >= 0)').code, 'OK');
  assert.equal(database.execute('ALTER TABLE t ADD COLUMN bad INTEGER NOT NULL DEFAULT -1 CHECK (bad >= 0)').code, 'CHECK_VIOLATION');
  assert.equal(database.execute("SELECT * FROM pragma_table_info('t')").code, 'FORBIDDEN_SQL');
});

test('LIKE と GLOB は、標準と同じ結果になる', () => {
  const plain = createDatabase(wasmEngine);
  let seed = 7;
  const next = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const word = letters => Array.from({ length: next(7) }, () => letters[next(letters.length)]).join('');
  for (let i = 0; i < 2000; i += 1) {
    const [pattern, value] = [word('aAb%_%あ'), word('aAbBあ_')];
    assert.equal(likeMatch(pattern, value), plain.execute('SELECT ? LIKE ?', [value, pattern]).results[0].rows[0][0], `${value} LIKE ${pattern}`);
  }
  for (let i = 0; i < 6000; i += 1) {
    const [pattern, value] = i < 1000 ? [word('aAb*?*あ'), word('aAbBあ')] : [word('ac*[]^-[]あ'), word('abcd]^-あ')];
    assert.equal(globMatch(pattern, value), plain.execute('SELECT ? GLOB ?', [value, pattern]).results[0].rows[0][0], `${value} GLOB ${pattern}`);
  }
  assert.equal(likeMatch(null, 'a'), null);
});
