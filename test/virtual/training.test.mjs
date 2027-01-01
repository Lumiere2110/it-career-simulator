import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { evaluateSql, explainUnmet, reviewOf, workspaceScenario } from '../../src/virtual/training/evaluate.mjs';
import { nodeEngine } from './support/node-engine.mjs';
import { openWorkspace } from './support/workspace.mjs';

const directory = new URL('../../src/virtual/training/', import.meta.url);
const load = (kind, id) => JSON.parse(readFileSync(new URL(`${kind}/${id}.json`, directory), 'utf8'));
const evaluate = (id, submission) => evaluateSql({ cases: load('cases', id), submission, engine: nodeEngine });

const DBE05 = `CREATE TABLE members (member_id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE);
CREATE TABLE books (book_id INTEGER PRIMARY KEY, title TEXT NOT NULL, stock INTEGER NOT NULL CHECK (stock >= 0));
CREATE TABLE loans (loan_id INTEGER PRIMARY KEY, member_id INTEGER NOT NULL REFERENCES members (member_id),
  book_id INTEGER NOT NULL REFERENCES books (book_id), loaned_on TEXT NOT NULL, returned_on TEXT CHECK (returned_on >= loaned_on));`;
const TARGET = "coupon = 'WINTER10' AND status = 'open' AND ordered_on BETWEEN '2026-12-01' AND '2026-12-07'";
const fix = where => `BEGIN; UPDATE orders SET discount = subtotal * 10 / 100 WHERE ${where}; SELECT * FROM orders; COMMIT;`;
const ORDERS_INDEX = 'CREATE INDEX i ON orders ';
const MIGRATE = `BEGIN; CREATE TABLE customers (customer_id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL);
CREATE TABLE orders (order_id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers (customer_id), amount INTEGER NOT NULL);
INSERT INTO customers (email, name) SELECT DISTINCT customer_email, customer_name FROM orders_old;
INSERT INTO orders SELECT o.order_id, c.customer_id, o.amount FROM orders_old o JOIN customers c ON c.email = o.customer_email; COMMIT;`;
const CT06 = {
  filter: "SELECT name, hired_on FROM employees WHERE hired_on >= '2026-01-01' ORDER BY hired_on",
  join: 'SELECT e.name, d.name AS department FROM employees e JOIN departments d ON d.department_id = e.department_id',
  aggregate: 'SELECT d.name AS department, count(e.employee_id) AS member_count FROM departments d LEFT JOIN employees e ON e.department_id = d.department_id GROUP BY d.department_id, d.name',
};

// right は書き方の違う正解。wrong は [よくある誤り, 不合格になるケース]。
const submissions = {
  'DBE-01': {
    right: [
      `SELECT substr(o.ordered_on, 1, 7) AS month, COUNT(DISTINCT o.order_id) AS order_count, COALESCE(SUM(i.quantity * i.unit_price), 0) AS total_sales
       FROM orders o LEFT JOIN order_items i ON i.order_id = o.order_id WHERE o.status <> 'cancelled' GROUP BY month ORDER BY month`,
      `WITH totals AS (SELECT order_id, SUM(quantity * unit_price) AS amount FROM order_items GROUP BY order_id)
       SELECT strftime('%Y-%m', ordered_on) AS month, COUNT(*) AS order_count, SUM(COALESCE(amount, 0)) AS total_sales
       FROM orders LEFT JOIN totals USING (order_id) WHERE status IN ('paid', 'shipped') GROUP BY 1 ORDER BY 1;`,
      `SELECT month, COUNT(*) AS order_count, SUM(amount) AS total_sales FROM (SELECT substr(ordered_on, 1, 7) AS month,
       (SELECT IFNULL(SUM(quantity * unit_price), 0) FROM order_items i WHERE i.order_id = o.order_id) AS amount FROM orders o WHERE NOT status = 'cancelled') GROUP BY month ORDER BY month ASC`,
    ],
    wrong: [
      ["SELECT substr(o.ordered_on, 1, 7) AS month, COUNT(*) AS order_count, SUM(quantity * unit_price) AS total_sales FROM orders o JOIN order_items USING (order_id) WHERE status <> 'cancelled' GROUP BY 1 ORDER BY 1", 'sample'],
      ["SELECT substr(o.ordered_on, 1, 7) AS month, COUNT(DISTINCT order_id) AS order_count, SUM(quantity * unit_price) AS total_sales FROM orders o JOIN order_items USING (order_id) WHERE status <> 'cancelled' GROUP BY 1 ORDER BY 1", 'order-without-items'],
      ["SELECT '2026-' || substr(o.ordered_on, 6, 2) AS month, COUNT(DISTINCT order_id) AS order_count, COALESCE(SUM(quantity * unit_price), 0) AS total_sales FROM orders o LEFT JOIN order_items USING (order_id) WHERE status <> 'cancelled' GROUP BY 1 ORDER BY 1", 'year-boundary'],
      ["SELECT '2026-10' AS month, 2 AS order_count, 6200 AS total_sales UNION ALL SELECT '2026-11', 1, 1500 UNION ALL SELECT '2026-12', 1, 4000", 'no-orders'],
      ["DELETE FROM order_items WHERE order_id = 4; DELETE FROM orders WHERE order_id = 4; SELECT 1", 'sample'],
      ['', 'sample'], ['SELECT * FROM nothing', 'sample'],
    ],
  },
  'DBE-05': {
    right: [DBE05, `CREATE TABLE books (book_id INT NOT NULL, title VARCHAR(100) NOT NULL, stock INT NOT NULL, PRIMARY KEY (book_id), CONSTRAINT stock_ok CHECK (NOT stock < 0));
      CREATE TABLE members (member_id INT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL); CREATE UNIQUE INDEX one_email ON members (email);
      CREATE TABLE loans (loan_id INT PRIMARY KEY, member_id INT NOT NULL, book_id INT NOT NULL, loaned_on DATE NOT NULL, returned_on DATE,
      FOREIGN KEY (member_id) REFERENCES members ON DELETE RESTRICT, FOREIGN KEY (book_id) REFERENCES books ON DELETE RESTRICT, CHECK (returned_on IS NULL OR loaned_on <= returned_on))`],
    wrong: [
      [DBE05.replace(' UNIQUE', ''), 'keys'], [DBE05.replace('title TEXT NOT NULL', 'title TEXT'), 'required'], [DBE05.replace('>= loaned_on', '> loaned_on'), 'accept-valid'],
      [DBE05.replace('returned_on TEXT CHECK', 'returned_on TEXT NOT NULL CHECK'), 'accept-valid'], [DBE05.replace('stock >= 0', 'stock > 0'), 'accept-valid'],
      [DBE05.replace(' CHECK (stock >= 0)', ''), 'ranges'], [DBE05.replace('members (member_id)', 'members (member_id) ON DELETE CASCADE'), 'references'],
      [DBE05.replace(' REFERENCES books (book_id)', ''), 'references'], ['BEGIN; ' + DBE05, 'accept-valid'],
    ],
  },
  'DBE-07': {
    right: [fix(TARGET), `CREATE TABLE orders_backup AS SELECT * FROM orders; BEGIN TRANSACTION;
      UPDATE orders SET discount = CAST(round(subtotal * 0.1) AS INTEGER) WHERE order_id IN (SELECT order_id FROM orders WHERE status <> 'closed' AND coupon = 'WINTER10' AND ordered_on >= '2026-12-01' AND ordered_on < '2026-12-08');
      SELECT count(*) FROM orders WHERE discount = subtotal / 10; END;`,
      `BEGIN; UPDATE orders SET discount = 0; ROLLBACK; ${fix(TARGET)}`],
    wrong: [
      [fix(TARGET.replace(" AND status = 'open'", '')), 'sample'], [fix(TARGET.replace('BETWEEN', '>').replace(" AND '2026-12-07'", '')), 'sample'],
      [fix(TARGET.replace("'2026-12-07'", "'2026-12-06'")), 'boundaries'], [fix(TARGET.replace("coupon = 'WINTER10' AND ", '')), 'sample'],
      [`UPDATE orders SET discount = subtotal / 10 WHERE ${TARGET}`, 'procedure'], [fix(TARGET).replace('SELECT * FROM orders; ', ''), 'procedure'],
      [fix(TARGET).replace('COMMIT', 'ROLLBACK'), 'sample'], [fix(TARGET).replace('COMMIT;', ''), 'sample'],
      ['BEGIN; UPDATE orders SET discount = 1000 WHERE order_id = 1; UPDATE orders SET discount = 300 WHERE order_id = 4; SELECT * FROM orders; COMMIT', 'boundaries'],
    ],
  },
  'DBE-DRAFT-WINDOW': {
    right: ['SELECT branch, month, amount, SUM(amount) OVER w AS running_total, amount - LAG(amount) OVER w AS difference FROM monthly_sales WINDOW w AS (PARTITION BY branch ORDER BY month)',
      `SELECT branch, month, amount, (SELECT SUM(amount) FROM monthly_sales p WHERE p.branch = s.branch AND p.month <= s.month) AS running_total,
       amount - (SELECT amount FROM monthly_sales p WHERE p.branch = s.branch AND p.month < s.month ORDER BY month DESC LIMIT 1) AS difference FROM monthly_sales s`],
    wrong: [['SELECT branch, month, amount, SUM(amount) OVER (ORDER BY month) AS running_total, amount - LAG(amount) OVER (ORDER BY month) AS difference FROM monthly_sales', 'sample']],
  },
  'DBE-DRAFT-MASKING': {
    right: ["CREATE VIEW customers_masked AS SELECT customer_id, city, substr(email, 1, 1) || '***' || substr(email, instr(email, '@')) AS email_masked FROM customers"],
    wrong: [["CREATE VIEW customers_masked AS SELECT customer_id, city, 'a***@example.test' AS email_masked FROM customers", 'sample'],
      ['CREATE VIEW customers_masked AS SELECT customer_id, name, email FROM customers', 'sample']],
  },
  'DBE-DRAFT-INDEX': {
    right: [ORDERS_INDEX + '(customer_id, ordered_on)', ORDERS_INDEX + '(customer_id, ordered_on, amount)'],
    wrong: [[ORDERS_INDEX + '(customer_id)', 'plan'], [ORDERS_INDEX + '(ordered_on, customer_id)', 'plan'], ['DELETE FROM orders', 'plan']],
  },
  'DBE-DRAFT-MIGRATION': {
    right: [MIGRATE],
    wrong: [[MIGRATE.replace('c.email = o.customer_email', 'c.name = o.customer_name'), 'same-name'], [MIGRATE.replace(' UNIQUE', ''), 'constraints'],
      [MIGRATE.replace('COMMIT', 'DROP TABLE orders_old; COMMIT'), 'sample'], [MIGRATE.replace(' REFERENCES customers (customer_id)', ''), 'constraints']],
  },
  'CT-06': {
    right: [CT06, { ...CT06, aggregate: 'SELECT name department, (SELECT count(*) FROM employees e WHERE e.department_id = d.department_id) member_count FROM departments d' }],
    wrong: [[{ ...CT06, filter: CT06.filter.replace('>=', '>') }, 'filter-boundary'], [{ ...CT06, join: CT06.join.replace('JOIN', 'LEFT JOIN') }, 'join-sample'],
      [{ ...CT06, aggregate: CT06.aggregate.replace('e.employee_id', '*') }, 'aggregate-sample'], [{ filter: CT06.filter }, 'join-sample']],
  },
};

for (const [id, { right, wrong }] of Object.entries(submissions)) {
  test(`${id}：書き方の違う正解は合格し、よくある誤りは不合格になる`, () => {
    for (const submission of right) {
      const result = evaluate(id, submission);
      assert.deepEqual(result.results.filter(item => !item.passed), []);
      assert.equal(reviewOf(load('tasks', id), result).verdict, 'approved');
    }
    for (const [submission, caseId] of wrong) {
      const result = evaluate(id, submission);
      assert.equal(result.status, 'pending');
      assert.equal(result.results.find(item => item.caseId === caseId).passed, false, `${caseId}: ${JSON.stringify(submission)}`);
      assert.equal(reviewOf(load('tasks', id), result).verdict, 'changes_requested');
    }
  });
}

test('非公開ケースの失敗では、理由の詳細を返さない', () => {
  const failed = evaluate('DBE-01', 'SELECT 1').results.filter(item => !item.visible);
  assert.ok(failed.length > 0);
  for (const item of failed) assert.deepEqual(Object.keys(item).sort(), ['caseId', 'feedback', 'passed', 'step', 'visible']);
});

const workspace = id => {
  const [task, cases] = [load('tasks', id), load('cases', id)];
  const sh = openWorkspace(workspaceScenario(task, cases));
  return { ...sh, get id() { return sh.id; }, unmet: () => sh.runtime.evaluate(sh.id, id).data.unmetConditionIds, cases };
};

test('CT-01：どの場所から、どの順で操作しても合格できる', () => {
  for (const lines of [
    ['mkdir documents/2026', 'mv inbox/report.txt inbox/minutes.txt documents/2026', 'cp inbox/budget.csv backup', 'rm inbox/old.tmp'],
    ['cd inbox', 'rm old.tmp', 'cat budget.csv > ../backup/budget.csv', 'mkdir -p /home/trainee/documents/2026', 'cp *t.txt minutes.txt ../documents/2026', 'rm report.txt minutes.txt'],
  ]) {
    const sh = workspace('CT-01');
    lines.forEach(sh.run);
    assert.deepEqual(sh.unmet(), []);
  }
  const sh = workspace('CT-01');
  sh.run('mkdir documents/2026');
  sh.run('cp inbox/report.txt documents/2026');
  sh.run('mv inbox/budget.csv backup');
  sh.run('rm inbox/memo.txt');
  assert.deepEqual(sh.unmet(), ['minutes-moved', 'report-gone', 'minutes-gone', 'budget-kept', 'temporary-removed', 'memo-kept']);
});

test('CT-02：複数の方法で調べられ、余計な変更は見つかる', () => {
  for (const lines of [
    ['grep ERROR /srv/app/logs/app.log > errors.txt', 'mkdir review', 'cp /srv/app/conf/web.conf /srv/app/conf/batch/night.conf review', 'chmod u+x /srv/app/scripts/backup.sh'],
    ['cat /srv/app/logs/app.log | grep ERROR | sort > errors.txt', 'cp -r /srv/app/conf review', 'rm review/mail.conf', 'chmod 700 /srv/app/scripts/backup.sh'],
  ]) {
    const sh = workspace('CT-02');
    lines.forEach(sh.run);
    assert.deepEqual(sh.unmet(), []);
  }
  const sh = workspace('CT-02');
  sh.run('grep -v INFO /srv/app/logs/app.log > errors.txt');
  sh.run('cp -r /srv/app/conf review');
  sh.run('chmod 777 /srv/app/scripts/backup.sh');
  sh.run('echo > /srv/app/logs/app.log');
  assert.deepEqual(sh.unmet(), ['errors-collected', 'mail-not-copied', 'script-executable', 'log-kept']);
});

test('CT-08：競合を解消して PR を統合するまで進められる', () => {
  const pull = { title: '色を変更', source: 'feature/color', target: 'main' };
  const merged = 'title=社内研修サイト\ncolor=green\nlang=ja\n';
  const sh = workspace('CT-08');
  sh.run('git switch -c feature/color');
  sh.call('writeFile', 'config.txt', merged.replace('社内', ''));
  sh.run('git add config.txt');
  sh.run('git commit -m "色を green に変更"');
  sh.run('git push');
  sh.call('openPull', pull);
  assert.deepEqual(sh.call('requestReview', 1).data.review.comments.map(item => item.id), ['review-title', 'review-changelog']);
  assert.equal(sh.try('git pull origin main').data.result, 'conflict');
  // 印を残したままコミットすると、レビューで止まる。
  sh.run('git add .');
  sh.run('git commit');
  sh.run('git push');
  assert.ok(sh.call('requestReview', 1).data.review.comments.some(item => item.id === 'review-markers'));
  sh.call('writeFile', 'config.txt', merged);
  sh.run('echo "- color を green に変更" >> CHANGELOG.md');
  sh.run('git add -A');
  sh.run('git commit -m "レビューの指摘に対応"');
  sh.run('git push');
  assert.equal(sh.call('requestReview', 1).data.review.verdict, 'approved');
  assert.deepEqual(explainUnmet(sh.cases, sh.unmet()).length, 4);
  assert.equal(sh.call('mergePull', 1).code, 'OK');
  assert.deepEqual(sh.unmet(), []);
});

test('教材データ：公開と非公開の対応、ID、反応文がそろっている', () => {
  const ids = readdirSync(new URL('tasks/', directory)).sort();
  assert.deepEqual(readdirSync(new URL('cases/', directory)).sort(), ids);
  for (const id of ids.map(name => name.replace('.json', ''))) {
    const [task, cases] = [load('tasks', id), load('cases', id)];
    for (const key of ['id', 'role', 'phase', 'title', 'instructions', 'prerequisites', 'starter', 'guidance', 'dialogue', 'review', 'evaluator']) assert.ok(key in task, `${id}.${key}`);
    assert.deepEqual([task.id, cases.taskId, task.evaluator.cases], [id, id, id]);
    if (task.evaluator.id === 'virtual.sql') assert.ok(cases.cases.every(item => item.checks.length && item.checks.every(check => check.feedback)), id);
    else assert.ok(workspace(id).unmet().every(unmet => cases.feedback[unmet]), id);
  }
});
