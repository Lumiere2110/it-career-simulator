// 同時実行と復旧の教材用モデル。PostgreSQL の決まりどおりの結果になることを、代表的な場面で確かめる。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDatabase } from '../../src/virtual/db/database.mjs';
import { simulateLocks } from '../../src/virtual/db/locks.mjs';
import { createRecoveryLab } from '../../src/virtual/db/recovery.mjs';
import { createSessions, runSchedule } from '../../src/virtual/db/sessions.mjs';
import { wasmEngine } from './support/wasm-engine.mjs';

const setup = 'CREATE TABLE t (id INTEGER PRIMARY KEY, v INTEGER CHECK (v >= 0)); INSERT INTO t VALUES (1, 10), (2, 20), (3, 30)';
const lab = (options = {}) => createSessions(wasmEngine, { setup, names: ['a', 'b'], ...options });
const value = (session, name, id = 1) => session.step(name, `SELECT v FROM t WHERE id = ${id}`).result.rows[0][0];

test('確定していない変更は見えず、READ COMMITTED と REPEATABLE READ で見え方が違う', () => {
  for (const [isolation, last] of [['READ COMMITTED', 11], ['REPEATABLE READ', 10]]) {
    const s = lab({ isolation });
    s.step('a', 'BEGIN'); s.step('b', 'BEGIN');
    assert.equal(value(s, 'a'), 10);
    s.step('b', 'UPDATE t SET v = v + 1 WHERE id = 1');
    assert.equal(value(s, 'a'), 10);
    assert.equal(value(s, 'b'), 11);
    s.step('b', 'COMMIT');
    assert.equal(value(s, 'a'), last, isolation);
  }
});

test('同じ行の変更は待ち、相手が確定すると新しい値で続きを行う', () => {
  const s = lab();
  s.step('a', 'BEGIN'); s.step('a', 'UPDATE t SET v = v - 3 WHERE id = 1');
  const wait = s.step('b', 'UPDATE t SET v = v - 4 WHERE id = 1');
  assert.deepEqual([wait.status, wait.holder, wait.row], ['waiting', 'a', 't#1']);
  assert.equal(s.step('b', 'SELECT 1').code, 'WAITING');
  const { woken } = s.step('a', 'COMMIT');
  assert.deepEqual(woken.map(item => [item.session, item.status]), [['b', 'done']]);
  assert.deepEqual(s.query('SELECT v FROM t WHERE id = 1').results[0].rows, [[3]], '失われた更新にならない');
});

test('REPEATABLE READ で後から変わった行を変えると、40001 で失敗する', () => {
  const s = lab({ isolation: 'REPEATABLE READ' });
  s.step('a', 'BEGIN'); value(s, 'a');
  s.step('b', 'UPDATE t SET v = 0 WHERE id = 1');
  const failed = s.step('a', 'UPDATE t SET v = v + 1 WHERE id = 1');
  assert.deepEqual([failed.code, failed.sqlstate], ['SERIALIZATION_FAILURE', '40001']);
  assert.equal(s.step('a', 'SELECT 1').sqlstate, '25P02');
  assert.equal(s.step('a', 'COMMIT').rolledBack, true);
  assert.equal(value(s, 'a'), 0);
});

test('デッドロックは片方だけを失敗させ、もう片方は続く', () => {
  const s = lab();
  for (const name of ['a', 'b']) s.step(name, 'BEGIN');
  s.step('a', 'UPDATE t SET v = 1 WHERE id = 1'); s.step('b', 'UPDATE t SET v = 2 WHERE id = 2'); s.step('a', 'UPDATE t SET v = 1 WHERE id = 2');
  const dead = s.step('b', 'UPDATE t SET v = 2 WHERE id = 1');
  assert.deepEqual([dead.code, dead.sqlstate, dead.cycle.toSorted()], ['DEADLOCK', '40P01', ['a', 'b']]);
  assert.deepEqual(dead.woken.map(item => item.session), ['a']);
  s.step('b', 'ROLLBACK'); s.step('a', 'COMMIT');
  assert.deepEqual(s.query('SELECT v FROM t').results[0].rows, [[1], [1], [30]]);
});

test('FOR UPDATE、NOWAIT、制約違反、対応していない文', () => {
  const s = lab();
  s.step('a', 'BEGIN');
  assert.equal(s.step('a', 'SELECT * FROM t WHERE id IN (1, 2) ORDER BY id FOR UPDATE').result.rows.length, 2);
  assert.deepEqual(s.view().sessions[0].locks, ['t#1', 't#2']);
  assert.equal(s.step('b', 'SELECT * FROM t WHERE id = 2 FOR UPDATE NOWAIT').sqlstate, '55P03');
  assert.equal(s.step('a', 'UPDATE t SET v = -1 WHERE id = 1').code, 'CHECK_VIOLATION');
  assert.deepEqual(s.view().sessions[0].locks, []);
  s.step('a', 'ROLLBACK');
  for (const sql of ['BEGIN ISOLATION LEVEL SERIALIZABLE', 'SAVEPOINT x', 'SELECT * FROM t FOR UPDATE SKIP LOCKED', 'LOCK TABLE t', 'DROP TABLE t']) assert.equal(s.step('a', sql).code, 'UNSUPPORTED_SQL', sql);
  assert.equal(s.step('a', 'COMMIT').code, 'TRANSACTION_ERROR');
  assert.equal(s.step('x', 'SELECT 1').code, 'UNKNOWN_SESSION');
});

test('操作の記録から、待ちの途中でも同じ状態に戻る', () => {
  const s = lab();
  s.step('a', 'BEGIN'); s.step('a', 'DELETE FROM t WHERE id = 3'); s.step('b', 'UPDATE t SET v = 5 WHERE id = 3');
  const again = createSessions(wasmEngine, { setup, names: ['a', 'b'] }, s.save());
  assert.deepEqual(again.view(), s.view());
  assert.deepEqual(again.step('a', 'ROLLBACK'), s.step('a', 'ROLLBACK'));
  for (const bad of ['{}', '{"version":1,"log":[["z","SELECT 1"]]}']) assert.throws(() => createSessions(wasmEngine, { setup, names: ['a', 'b'] }, bad));
});

test('全部の順番を試した結果は、DBE-11 のロックの判定と一致する', () => {
  const touch = ids => `BEGIN; ${ids.map(id => `UPDATE t SET v = 0 WHERE id = ${id};`).join(' ')} COMMIT;`;
  const orders = (a, b) => a + b === 0 ? [[]] : [...(a ? orders(a - 1, b).map(rest => ['a', ...rest]) : []), ...(b ? orders(a, b - 1).map(rest => ['b', ...rest]) : [])];
  const database = createDatabase(wasmEngine);
  database.execute(setup);
  for (const [a, b] of [[[1, 2], [2, 1]], [[1, 2], [1, 2]], [[1, 3], [2, 3]], [[3, 1], [1, 3]], [[1], [2, 1]]]) {
    const scripts = { a: touch(a), b: touch(b) };
    const found = orders(a.length + 2, b.length + 2).some(order => runSchedule(wasmEngine, { setup, scripts, order }).deadlock);
    assert.equal(found, simulateLocks(scripts, database).deadlock, JSON.stringify([a, b]));
  }
  database.close();
});

// 復旧 ----------------------------------------------------------------
const world = () => {
  const r = createRecoveryLab(wasmEngine, { setup, startAt: '2026-12-25 00:00:00' });
  r.backup('夜間'); r.wait(60); r.change('UPDATE t SET v = 11 WHERE id = 1'); r.wait(60); r.change('DELETE FROM t WHERE id > 1'); r.wait(1); r.change('INSERT INTO t VALUES (4, 40)');
  return r;
};
const rows = result => result.results.at(-1).rows;

test('誤削除の直前まで戻し、後の正しい変更は一覧で分かる', () => {
  const r = world();
  const back = r.restore({ backup: 1, target: { time: '2026-12-25 02:00:00' }, inclusive: false });
  assert.deepEqual([back.code, back.upTo, back.skipped.map(item => item.lsn)], ['OK', 1, [2, 3]]);
  assert.deepEqual(rows(r.inspect('SELECT v FROM t ORDER BY id')), [[11], [20], [30]]);
  assert.equal(r.inspect('DELETE FROM t').code, 'READ_ONLY');
  assert.equal(rows(r.query('SELECT count(*) FROM t'))[0][0], 2, '切り替えるまで、本番は変わらない');
  const moved = r.promote();
  assert.deepEqual([moved.timeline, moved.abandoned.length], [2, 2]);
  assert.equal(rows(r.query('SELECT count(*) FROM t'))[0][0], 3);
  assert.equal(r.change('UPDATE t SET v = 1').code, 'OK');
  const wrong = world();
  wrong.restore({ backup: 1, target: { time: '2026-12-25 02:00:00' } });
  assert.equal(rows(wrong.inspect('SELECT count(*) FROM t'))[0][0], 1, '指定した時刻を含めると、誤った削除まで重なる');
});

test('保管していない記録は、サーバーを失うと戻らない', () => {
  const r = world();
  assert.equal(r.status().exposure.changes > 0, true);
  const { unarchived } = r.loseServer();
  assert.equal(unarchived, r.status().exposure.changes);
  assert.equal(r.change('DELETE FROM t').code, 'SERVER_DOWN');
  assert.equal(r.restore({ backup: 1, target: { lsn: 3 } }).code, 'TARGET_NOT_REACHED');
  assert.equal(r.restore({ backup: 1 }).code, 'OK');
  assert.equal(r.promote().code, 'OK');
  const safe = world(); safe.archiveNow();
  assert.equal(safe.loseServer().unarchived, 0);
  const broken = world(); broken.breakArchive(); broken.change("UPDATE t SET v = 9"); broken.wait(600);
  assert.ok(broken.loseServer().unarchived > 0, '保管の失敗に気付かないと、時間がたっても戻せない');
});

test('控えより前、途中が欠けた記録、値が変わる式は断る', () => {
  const r = world();
  assert.equal(r.restore({ backup: 1, target: { time: '2026-12-24 23:00:00' } }).code, 'TARGET_BEFORE_BACKUP');
  assert.equal(r.restore({ backup: 9 }).code, 'NOT_FOUND');
  assert.equal(r.restore({ backup: 1, target: { time: 'きのう' } }).code, 'INVALID_INPUT');
  r.loseArchive(2);
  assert.equal(r.restore({ backup: 1 }).code, 'WAL_GAP');
  assert.equal(r.restore({ backup: 1, target: { lsn: 1 } }).code, 'OK');
  for (const sql of ['UPDATE t SET v = random()', "UPDATE t SET v = strftime('%s', 'now')"]) assert.equal(r.change(sql).code, 'UNSUPPORTED_SQL', sql);
  assert.equal(r.change('BEGIN; DELETE FROM t; COMMIT').code, 'INVALID_INPUT');
  const before = rows(r.query('SELECT * FROM t'));
  assert.equal(r.change('UPDATE t SET v = 7; UPDATE t SET v = -1').code, 'CHECK_VIOLATION');
  assert.deepEqual(rows(r.query('SELECT * FROM t')), before, '途中で失敗した取引は、全部取り消される');
});

test('復旧の途中でも、保存した状態から続けられる', () => {
  const r = world(); r.loseServer(); r.restore({ backup: 1 }); r.inspect('SELECT 1');
  const again = createRecoveryLab(wasmEngine, { setup, startAt: '2026-12-25 00:00:00' }, r.save());
  assert.deepEqual(again.status(), r.status());
  assert.deepEqual(again.promote(), r.promote());
  assert.throws(() => createRecoveryLab(wasmEngine, { setup, startAt: '2026-12-25 00:00:00' }, '{"version":1,"log":[["constructor",[]]]}'));
});
