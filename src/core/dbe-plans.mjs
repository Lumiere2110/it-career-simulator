import { createDatabase } from '../virtual/db/database.mjs';
import { databaseExtension } from '../virtual/training/evaluate-database.mjs';
import { evaluateSqlTask } from '../virtual/adapter.mjs';

export const dbeIds = ['DBE-01', 'DBE-02', 'DBE-03', 'DBE-04', 'DBE-05', 'DBE-06', 'DBE-07', 'DBE-09', 'DBE-10', 'DBE-12', 'DBE-14', 'DBE-15'];

const plans = {
  'DBE-01': {
    fields: [
      { id: 'scope', label: '注文の対象', options: [
        ['active', '取消済みを除く'], ['all', 'すべての注文を含める'],
      ] },
      { id: 'details', label: '明細がない注文', options: [
        ['include', '集計に含め、売上を0にする'], ['exclude', '集計から除く'],
      ] },
      { id: 'count', label: '注文件数の数え方', options: [
        ['orders', '注文IDの重複を除いて数える'], ['rows', '結合したすべての行を数える'],
      ] },
    ],
    compile({ scope, details, count }) {
      const join = details === 'include' ? 'LEFT JOIN' : 'INNER JOIN';
      const total = details === 'include' ? 'COALESCE(SUM(i.quantity * i.unit_price), 0)' : 'SUM(i.quantity * i.unit_price)';
      const orderCount = count === 'orders' ? 'COUNT(DISTINCT o.order_id)' : 'COUNT(*)';
      const where = scope === 'active' ? "WHERE o.status <> 'cancelled'" : '';
      return [
        "SELECT substr(o.ordered_on, 1, 7) AS month,",
        '  ' + orderCount + ' AS order_count, ' + total + ' AS total_sales',
        'FROM orders o ' + join + ' order_items i ON i.order_id = o.order_id',
        where, 'GROUP BY month ORDER BY month;',
      ].filter(Boolean).join('\n');
    },
  },
  'DBE-05': {
    fields: [
      { id: 'email', label: '会員のメールアドレス', options: [
        ['unique', '必須・重複不可'], ['required', '必須のみ'],
      ] },
      { id: 'stock', label: '本の在庫数', options: [
        ['nonnegative', '0以上'], ['positive', '1以上'],
      ] },
      { id: 'references', label: '貸出中の会員・本の削除', options: [
        ['restrict', '削除を拒否する'], ['cascade', '貸出記録と一緒に削除する'],
      ] },
      { id: 'date', label: '返却日', options: [
        ['ordered', '貸出日以降。未返却はNULL'], ['unchecked', '日付の順序を検査しない'],
      ] },
    ],
    compile({ email, stock, references, date }) {
      const unique = email === 'unique' ? ' UNIQUE' : '';
      const minimum = stock === 'nonnegative' ? '>= 0' : '> 0';
      const deletion = references === 'restrict' ? 'RESTRICT' : 'CASCADE';
      const dateCheck = date === 'ordered' ? ' CHECK (returned_on >= loaned_on)' : '';
      return [
        'CREATE TABLE members (member_id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL' + unique + ');',
        'CREATE TABLE books (book_id INTEGER PRIMARY KEY, title TEXT NOT NULL, stock INTEGER NOT NULL CHECK (stock ' + minimum + '));',
        'CREATE TABLE loans (loan_id INTEGER PRIMARY KEY,',
        '  member_id INTEGER NOT NULL REFERENCES members (member_id) ON DELETE ' + deletion + ',',
        '  book_id INTEGER NOT NULL REFERENCES books (book_id) ON DELETE ' + deletion + ',',
        '  loaned_on TEXT NOT NULL, returned_on TEXT' + dateCheck + ');',
      ].join('\n');
    },
  },
  'DBE-07': {
    fields: [
      { id: 'scope', label: '対象注文', options: [
        ['open', '対象期間の WINTER10 の未確定注文'], ['all-status', '対象期間の WINTER10（確定済みも含む）'],
        ['short', '12月6日までの WINTER10 の未確定注文'],
      ] },
      { id: 'formula', label: '割引額の計算', options: [
        ['subtotal', '小計の10%'], ['halve', '現在の割引額の半分'],
      ] },
      { id: 'procedure', label: '変更手順', options: [
        ['verify', '取引内で更新・確認して確定'], ['no-check', '取引内で更新後すぐに確定'],
        ['rollback', '取引内で更新・確認して取り消す'],
      ] },
    ],
    compile({ scope, formula, procedure }) {
      const status = scope === 'all-status' ? '' : " AND status = 'open'";
      const lastDay = scope === 'short' ? '2026-12-06' : '2026-12-07';
      const filter = "coupon = 'WINTER10'" + status + " AND ordered_on BETWEEN '2026-12-01' AND '" + lastDay + "'";
      const value = formula === 'subtotal' ? 'subtotal * 10 / 100' : 'discount / 2';
      const check = procedure === 'no-check' ? '' : 'SELECT * FROM orders WHERE ' + filter + ';';
      return ['BEGIN;', 'UPDATE orders SET discount = ' + value + ' WHERE ' + filter + ';',
        check, procedure === 'rollback' ? 'ROLLBACK;' : 'COMMIT;'].filter(Boolean).join('\n');
    },
  },
};

export function planFields(id, variants) {
  if (variants?.[id]) return [{
    id: 'variant', label: '実行案', options: variants[id].map((_, index) => [String(index), '案 ' + (index + 1)]),
  }];
  return Object.hasOwn(plans, id) ? plans[id].fields : [];
}

export function plannedSql(id, text, variants) {
  if (typeof text !== 'string' || text.length > 512) return null;
  let selection;
  try { selection = JSON.parse(text); } catch { return null; }
  const fields = planFields(id, variants);
  if (!fields.length || !selection || typeof selection !== 'object' || Array.isArray(selection) ||
    Object.keys(selection).length !== fields.length ||
    !fields.every(field => Object.hasOwn(selection, field.id) &&
      field.options.some(([value]) => selection[field.id] === value))) return null;
  return variants?.[id] ? variants[id][Number(selection.variant)] : plans[id].compile(selection);
}

export function evaluateDbePlan(id, cases, text, engine, publicOnly, variants) {
  const sql = plannedSql(id, text, variants);
  if (!sql) return { passed: false, code: 'CHOOSE_PLAN_OPTIONS', cases: [], hiddenFailures: 0 };
  if (!engine) return { passed: false, code: 'SQL_ENGINE_UNAVAILABLE', cases: [], hiddenFailures: 0 };
  if (id === 'DBE-07') {
    const sample = cases.cases.find(item => item.id === 'sample');
    const rerun = {
      ...sample,
      id: 'already-corrected',
      setup: [...sample.setup, "INSERT INTO orders VALUES (99, '2026-12-06', 'open', 'WINTER10', 2000, 200);"],
    };
    cases = { ...cases, cases: [...cases.cases, rerun] };
  }
  return evaluateSqlTask(cases, sql, engine, publicOnly, databaseExtension);
}

export function previewDbePlan(task, selection, engine, variants) {
  const sql = plannedSql(task.id, selection, variants);
  const db = createDatabase(engine);
  try {
    const setup = task.starter.setup.join('\n');
    if (setup) {
      const ready = db.execute(setup);
      if (ready.code !== 'OK') return { code: ready.code, schema: [], results: [] };
    }
    const results = [];
    for (const statement of typeof sql === 'string' ? [sql] : Object.values(sql ?? {})) {
      const result = db.execute(statement);
      for (const item of result.results) {
        results.push({ ...item, rows: item.rows.slice(0, 25), truncated: item.truncated || item.rows.length > 25 });
      }
      if (result.code !== 'OK') return { code: result.code, schema: db.schema(), results };
    }
    return { code: sql ? 'OK' : 'CHOOSE_PLAN_OPTIONS', schema: db.schema(), results };
  } finally {
    db.close();
  }
}