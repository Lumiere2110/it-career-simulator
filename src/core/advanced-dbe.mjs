import { createDatabase } from '../virtual/db/database.mjs';
import { simulateLocks } from '../virtual/db/locks.mjs';
import { toPackTask } from '../virtual/adapter.mjs';
import { evaluateDbePlan, plannedSql, previewDbePlan } from './dbe-plans.mjs';

export const advancedDbeIds = ['DBE-11', 'DBE-13'];

function transfer(amount, from, order) {
  const updates = order.map(id =>
    'UPDATE accounts SET balance = balance ' + (id === from ? '-' : '+') +
    ' ' + amount + ' WHERE account_id = ' + id + ';');
  return ['BEGIN;', ...updates, 'COMMIT;'].join('\n');
}

const ascending = [1, 2];
const descending = [2, 1];
const lockVariants = [
  { a: transfer(3000, 1, ascending), b: transfer(500, 2, descending) },
  { a: transfer(3000, 1, ascending), b: transfer(500, 2, ascending) },
  { a: transfer(3000, 1, descending), b: transfer(500, 2, descending) },
];

const cutoff = "'2026-12-25 14:05:00'";
const lost = 'SELECT r.order_id, r.amount, r.status FROM orders_restored r LEFT JOIN orders o USING (order_id) WHERE o.order_id IS NULL ORDER BY r.order_id';
const restore = (comparison, method) => {
  const latest = method === 'rank'
    ? 'SELECT *, row_number() OVER (PARTITION BY order_id ORDER BY seq DESC) AS pos FROM eligible'
    : 'SELECT e.*, 1 AS pos FROM eligible e JOIN (SELECT order_id, max(seq) AS seq FROM eligible GROUP BY order_id) top USING (order_id, seq)';
  return `CREATE TABLE orders_restored AS
WITH eligible AS (SELECT * FROM change_log WHERE changed_at ${comparison} ${cutoff}),
     latest AS (${latest})
SELECT order_id, amount, status FROM latest WHERE pos = 1 AND op IN ('I', 'U')
UNION ALL
SELECT b.order_id, b.amount, b.status FROM orders_backup b
WHERE NOT EXISTS (SELECT 1 FROM latest WHERE pos = 1 AND order_id = b.order_id);`;
};
const recoveryVariants = [
  { restore: restore('<=', 'max'), lost },
  { restore: restore('<', 'max'), lost },
  { restore: restore('<', 'rank'), lost },
];

function previewLock(task, selection, engine, variants) {
  const db = createDatabase(engine);
  try {
    const ready = db.execute(task.starter.setup.join('\n'));
    if (ready.code !== 'OK') return { code: ready.code, schema: [], results: [] };
    const schema = db.schema();
    const sql = plannedSql(task.id, selection, variants);
    if (!sql) return { code: 'CHOOSE_PLAN_OPTIONS', schema, results: [] };
    const result = simulateLocks(sql, db);
    if (result.code !== 'OK') return { code: result.code, schema, results: [] };
    return {
      code: result.deadlock ? 'SIMULATED_DEADLOCK' : 'OK',
      schema,
      results: [{
        kind: 'query',
        columns: ['transaction', 'action', 'row', 'held_by'],
        rows: result.trace?.map(({ session, event, row, holder }) => [session, event, row, holder ?? null]) ?? [],
        truncated: false,
      }],
      note: '2取引・2行の排他ロックモデルで ' + result.states + ' 状態を検査しました。',
    };
  } finally { db.close(); }
}

export function addAdvancedDbe(pack, records, engine) {
  const variants = { ...pack.variants, 'DBE-11': lockVariants, 'DBE-13': recoveryVariants };
  const sql = new Map(pack.sql);
  const databasePreview = new Map(pack.databasePreview);
  const tasks = advancedDbeIds.map(id => {
    const { task, cases } = records.get(id);
    const lesson = toPackTask(task);
    lesson.starter = '{}';
    if (id === 'DBE-11') {
      lesson.title = 'デッドロックの調査と解消（2行ロックモデル）';
      lesson.instructions += '\n固定の単一行 UPDATE から成る教材モデルで、2取引の実行順を検査します。PostgreSQL の同時実行、MVCC、分離レベルやデッドロック解消は再現しません。';
      databasePreview.set(id, text => previewLock(task, text, engine, variants));
    } else {
      lesson.title = '論理履歴からの時点復旧';
      lesson.instructions += '\n時刻の境界は教材内の同一時計で扱い、同時刻の変更は seq で並べます。実 DB の WAL や物理バックアップは使用しません。';
      databasePreview.set(id, text => previewDbePlan(task, text, engine, variants));
    }
    sql.set(id, (text, publicOnly) => evaluateDbePlan(id, cases, text, engine, publicOnly, variants));
    return lesson;
  });
  return { ...pack, version: 9, variants, sql, databasePreview, tasks: [...pack.tasks, ...tasks] };
}
