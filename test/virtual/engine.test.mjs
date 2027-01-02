import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createClock } from '../../src/virtual/db/engine-wasm.mjs';
import { createDatabase } from '../../src/virtual/db/database.mjs';
import { nodeEngine } from './support/node-engine.mjs';
import { loadEngine, wasmEngine } from './support/wasm-engine.mjs';

const ENDLESS = 'WITH RECURSIVE t(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM t) SELECT count(*) FROM t';

test('配布物は、記録したハッシュと一致する', () => {
  const vendor = new URL('../../src/virtual/db/vendor/', import.meta.url);
  const notes = readFileSync(new URL('README.md', vendor), 'utf8');
  for (const name of ['sqlite3.mjs', 'sqlite3.wasm']) {
    assert.ok(notes.includes(createHash('sha256').update(readFileSync(new URL(name, vendor))).digest('hex')), name);
  }
});

test('終わらない検索・直積・更新を時間で止め、その後も使える', async () => {
  const db = createDatabase(await loadEngine({ milliseconds: 150 }));
  db.execute('CREATE TABLE n (x INTEGER); INSERT INTO n WITH RECURSIVE t(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM t WHERE x < 2000) SELECT x FROM t');
  const before = db.contents();
  for (const sql of [ENDLESS, 'SELECT count(*) FROM n a, n b, n c, n d', 'UPDATE n SET x = (SELECT count(*) FROM n a, n b, n c)']) {
    const started = performance.now();
    assert.equal(db.execute(sql).code, 'TIME_LIMIT', sql);
    assert.ok(performance.now() - started < 1500);
  }
  assert.deepEqual(db.contents(), before);
  assert.equal(db.execute('SELECT count(*) FROM n').results[0].rows[0][0], 2000);
});

test('メモリ・値・結果の量を制限し、その後も使える', async () => {
  const db = createDatabase(await loadEngine({ memoryBytes: 16 * 1024 * 1024, milliseconds: 20000 }));
  db.execute('CREATE TABLE big (v TEXT)');
  const filled = db.execute("INSERT INTO big WITH RECURSIVE t(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM t WHERE x < 100) SELECT printf('%0900000d', x) FROM t");
  assert.equal(filled.code, 'MEMORY_LIMIT');
  assert.equal(db.execute('SELECT count(*) FROM big').results[0].rows[0][0], 0);
  assert.equal(db.execute("SELECT printf('%02000000d', 1)").code, 'LIMIT_EXCEEDED');
  const wide = db.execute("WITH RECURSIVE t(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM t WHERE x < 50) SELECT printf('%0100000d', x) FROM t").results[0];
  assert.ok(wide.truncated && wide.rows.length < 15);
});

test('文の検査を通らずに渡された危険な操作も、SQLite が断る', () => {
  const connection = wasmEngine.open();
  for (const sql of ["ATTACH ':memory:' AS x", 'PRAGMA foreign_keys = OFF', 'PRAGMA temp_store_directory', "SELECT load_extension('x')", 'SELECT hex(randomblob(4))', 'CREATE VIRTUAL TABLE v USING fts5(a)']) {
    assert.throws(() => connection.run(sql, [], 10), undefined, sql);
  }
  connection.close();
});

test('Node.js 内蔵の SQLite と、結果・エラー・構造が一致する', () => {
  const script = `CREATE TABLE p (id INTEGER PRIMARY KEY, n TEXT NOT NULL UNIQUE, v REAL CHECK (v > 0));CREATE TABLE c (p_id INTEGER REFERENCES p (id) ON DELETE CASCADE, q INTEGER);
INSERT INTO p VALUES (1, 'a', 1.5), (2, 'い', 2), (3, 'x''y', NULL);INSERT INTO c VALUES (1, 5), (1, 9007199254740993), (2, NULL);INSERT INTO p VALUES (1, 'z', 1);
INSERT INTO p VALUES (9, 'a', 1);INSERT INTO p VALUES (9, NULL, 1);INSERT INTO p VALUES (9, 'z', -1);INSERT INTO c VALUES (8, 1);SELECT * FROM p;SELECT n, sum(q), count(*) FROM p LEFT JOIN c ON p_id = id GROUP BY id ORDER BY id;
SELECT n, rank() OVER (ORDER BY v DESC) r, lag(n) OVER (ORDER BY id) FROM p;SELECT 1/2, 1/2.0, 'a' || 1, x'00ff', round(2.5), 1e300 * 1e300, "nope";SELECT 1/2, 1/2.0, 'a' || 1, x'00ff', round(2.5), 1e300 * 1e300;
SELECT nope FROM p;SELECT * FROM nope;SELECT FROM;BEGIN;DELETE FROM p WHERE id = 1;SELECT count(*) FROM c;ROLLBACK;SELECT count(*) FROM c;ROLLBACK;UPDATE p SET v = v * 2 WHERE v > 1 RETURNING id, v;
EXPLAIN QUERY PLAN SELECT * FROM p WHERE n = 'a';CREATE VIEW w AS SELECT n FROM p;SELECT * FROM w ORDER BY n;CREATE INDEX i ON c (p_id, q);EXPLAIN QUERY PLAN SELECT * FROM c WHERE p_id = 1 ORDER BY q;DROP TABLE p;SELECT date('2026-02-30'), strftime('%Y-%m', '2026-12-31');
SELECT n FROM p WHERE n LIKE 'A';SELECT * FROM p WHERE id = '1';INSERT INTO p (id, n) VALUES ('abc', 'b')`.split(/;\s*/);
  const [a, b] = [createDatabase(wasmEngine), createDatabase(nodeEngine)];
  for (const sql of script) {
    const [x, y] = [a, b].map(db => db.execute(sql)).map(({ code, results, inTransaction }) =>
      ({ code, inTransaction, results: results.map(({ columns, rows, changes, subject, message }) => ({ columns, rows, changes, subject, message })) }));
    assert.deepEqual(x, y, sql);
  }
  assert.deepEqual(a.schema(), b.schema());
  assert.deepEqual(a.dump(), b.dump());
});

test('result cell bytes are bounded before appending rows, across statements', () => {
  const db = createDatabase(wasmEngine);
  try {
    const checks = [
      "SELECT printf('%0600000d',1) UNION ALL SELECT printf('%0600000d',2)",
      "SELECT printf('%0600000d',1); SELECT printf('%0600000d',2)",
      "SELECT replace(printf('%0300000d',0),'0','あ') UNION ALL SELECT printf('%0200000d',2)",
    ];
    for (const sql of checks) {
      const { code, results } = db.execute(sql);
      assert.equal(code, 'OK');
      assert.ok(results.some(item => item.truncated));
      const bytes = results.flatMap(item => item.rows).flat().reduce((total, text) => total + Buffer.byteLength(text), 0);
      assert.ok(bytes <= 1024 * 1024);
    }
  } finally { db.close(); }
});

test('時計は、止まっていた時間を数えない', () => {
  let real = 0;
  const now = createClock(() => real);
  for (let n = 0; n < 50; n += 1) { real += 10; now(); }
  real += 60_000;
  assert.equal(now(), 700);
});

test('条件付きの列を後から足せる。今の行が条件に反するときだけ断る', async () => {
  const { createDatabase } = await import('../../src/virtual/db/database.mjs');
  const { wasmEngine } = await import('./support/wasm-engine.mjs');
  const database = createDatabase(wasmEngine);
  database.execute('CREATE TABLE t (id INTEGER PRIMARY KEY, v INTEGER); INSERT INTO t VALUES (1, 5)');
  assert.equal(database.execute("ALTER TABLE t ADD COLUMN kind TEXT NOT NULL DEFAULT 'a' CHECK (kind IN ('a', 'b'))").code, 'OK');
  assert.equal(database.execute('ALTER TABLE t ADD COLUMN w INTEGER DEFAULT 0 CHECK (w > 0)').code, 'CHECK_VIOLATION');
  for (const sql of ['PRAGMA quick_check', "SELECT * FROM pragma_quick_check('t')"]) assert.equal(database.execute(sql).code, 'FORBIDDEN_SQL', sql);
  database.close();
});
