// DBE-08・11・13 を、画面で1つずつ試すための環境。どれも教材用のモデルで、本物の PostgreSQL ではない（違いは catalog.mjs の FIDELITY）。
import { createDatabase } from '../db/database.mjs';
import { createRecoveryLab } from '../db/recovery.mjs';
import { createRoleServer } from '../db/roles.mjs';
import { createSessions } from '../db/sessions.mjs';
import { evaluatePostgresTask } from './evaluate-postgres.mjs';
import { text } from './evaluate.mjs';

// DBE-08: 権限の表を見ながら、ロールを切り替えて試す。
export async function createPermissionLab(task) {
  const server = createRoleServer();
  await server.exec(text(task.starter.setup));
  const attempt = async sql => { try { await server.exec(sql); return { code: 'OK' }; } catch (error) { return { code: error.code, message: error.message }; } };
  return {
    apply: attempt, matrix: server.matrix,
    // 指定したロールで試し、必ず元に戻す。
    async tryAs(role, sql) {
      if (!/^[a-z_][a-z0-9_]{0,62}$/.test(role)) return { code: 'INVALID_INPUT' };
      await server.exec('BEGIN');
      const entered = await attempt(`SET LOCAL ROLE ${role}`);
      const result = entered.code === 'OK' ? await attempt(sql) : entered;
      await server.exec('ROLLBACK');
      return result;
    },
  };
}
export const evaluatePermissions = (cases, submission, publicOnly) => evaluatePostgresTask(cases, submission, async () => createRoleServer(), publicOnly);

// DBE-11: 2つの送金を1文ずつ進め、待ちとデッドロックを見る。saved は save() の文字列。
export const createTransferLab = (engine, task, saved = null, isolation = 'READ COMMITTED') => createSessions(engine, { setup: text(task.starter.setup), names: task.steps.map(step => step.id), isolation }, saved);

// DBE-13: 同じ事故を、控えと WAL にあたる記録から時点を指定して復旧する。SQL で組み立てた答えと見比べられる。
export function createAccidentLab(engine, task, saved = null) {
  const source = createDatabase(engine);
  let columns;
  let rows;
  let log;
  try {
    source.execute(text(task.starter.setup));
    [{ columns, rows }] = source.execute('SELECT * FROM orders_backup ORDER BY 1').results;
    log = source.execute("SELECT strftime('%s', changed_at) - strftime('%s', '2026-12-25 00:00:00') AS seconds, op, order_id, amount, status FROM change_log ORDER BY seq").results[0].rows;
  } finally { source.close(); }
  const literal = value => value === null ? 'NULL' : typeof value === 'number' ? String(value) : `'${value.replaceAll("'", "''")}'`;
  const setup = `CREATE TABLE orders (order_id INTEGER PRIMARY KEY, amount INTEGER NOT NULL, status TEXT NOT NULL);${rows.length ? `INSERT INTO orders (${columns.join(', ')}) VALUES ${rows.map(row => `(${row.map(literal).join(', ')})`).join(', ')};` : ''}`;
  const options = { setup, startAt: '2026-12-25 00:00:00' };
  if (saved !== null) return createRecoveryLab(engine, options, saved);
  const lab = createRecoveryLab(engine, options);
  lab.backup('00:00 の控え');
  let now = 0;
  // 同じ時刻の記録は、1つの取引にまとめる。
  for (let i = 0; i < log.length;) {
    const [at] = log[i];
    const changes = [];
    for (; i < log.length && log[i][0] === at; i += 1) {
      const [, op, id, amount, status] = log[i];
      changes.push(op === 'D' ? `DELETE FROM orders WHERE order_id = ${id}` : op === 'I' ? `INSERT INTO orders VALUES (${id}, ${amount}, ${literal(status)})` : `UPDATE orders SET amount = ${amount}, status = ${literal(status)} WHERE order_id = ${id}`);
    }
    lab.wait((at - now) / 60);
    now = at;
    const { code } = lab.change(changes.join('; '));
    if (code !== 'OK') throw new Error('the change log cannot be replayed: ' + code);
  }
  return lab;
}
