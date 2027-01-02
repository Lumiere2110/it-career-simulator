// 業務ごとの正解と、よくある誤答。Node.js とブラウザーの確認で共有する。
const DBE05 = `CREATE TABLE members (member_id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE);
CREATE TABLE books (book_id INTEGER PRIMARY KEY, title TEXT NOT NULL, stock INTEGER NOT NULL CHECK (stock >= 0));
CREATE TABLE loans (loan_id INTEGER PRIMARY KEY, member_id INTEGER NOT NULL REFERENCES members (member_id),
  book_id INTEGER NOT NULL REFERENCES books (book_id), loaned_on TEXT NOT NULL, returned_on TEXT CHECK (returned_on >= loaned_on));`;
const TARGET = "coupon = 'WINTER10' AND status = 'open' AND ordered_on BETWEEN '2026-12-01' AND '2026-12-07'";
const fix = where => `BEGIN; UPDATE orders SET discount = subtotal * 10 / 100 WHERE ${where}; SELECT * FROM orders; COMMIT;`;
const NOT_BOUGHT = "o.status <> 'cancelled' AND o.ordered_on BETWEEN '2026-01-01' AND '2026-12-31'";
const DBE02 = `SELECT c.customer_id, c.name FROM customers c LEFT JOIN orders o ON o.customer_id = c.customer_id AND ${NOT_BOUGHT}
WHERE o.order_id IS NULL AND c.left_on IS NULL ORDER BY c.customer_id`;
const DBE03 = {
  duplicate: "SELECT lower(trim(email)) AS email, count(*) AS row_count FROM entries WHERE trim(email) <> '' GROUP BY 1 HAVING count(*) > 1 ORDER BY 1",
  missing: "SELECT row_no FROM entries WHERE coalesce(trim(email), '') = '' OR coalesce(trim(name), '') = '' ORDER BY row_no",
  invalid: "SELECT row_no FROM entries WHERE points < 0 OR joined_on > '2026-12-31' OR birth_on > joined_on ORDER BY row_no",
};
const DBE04 = `BEGIN; CREATE TABLE customers (customer_id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL);
CREATE TABLE products (product_code TEXT PRIMARY KEY, name TEXT NOT NULL, unit_price INTEGER NOT NULL);
CREATE TABLE orders (order_id INTEGER PRIMARY KEY, ordered_on TEXT NOT NULL, customer_id INTEGER NOT NULL REFERENCES customers);
CREATE TABLE order_items (order_id INTEGER NOT NULL REFERENCES orders, line_no INTEGER NOT NULL, product_code TEXT NOT NULL REFERENCES products, quantity INTEGER NOT NULL CHECK (quantity > 0), PRIMARY KEY (order_id, line_no));
INSERT INTO customers (email, name) SELECT DISTINCT customer_email, customer_name FROM orders_flat;
INSERT INTO products SELECT DISTINCT product_code, product_name, unit_price FROM orders_flat;
INSERT INTO orders SELECT DISTINCT order_id, ordered_on, customer_id FROM orders_flat f JOIN customers c ON c.email = f.customer_email;
INSERT INTO order_items SELECT order_id, line_no, product_code, quantity FROM orders_flat; COMMIT;`;
const DBE06 = `SELECT branch, month, amount, RANK() OVER (PARTITION BY month ORDER BY amount DESC) AS month_rank,
SUM(amount) OVER (PARTITION BY branch ORDER BY month) AS running_total, amount - LAG(amount) OVER (PARTITION BY branch ORDER BY month) AS difference FROM monthly_sales`;
const LEAVE = "UPDATE members SET deleted_at = '2026-12-25' WHERE email = 'ueda@example.test';";
const ACTIVE = 'CREATE VIEW active_members AS SELECT member_id, email, name FROM members WHERE deleted_at IS NULL;';
const DBE09 = `ALTER TABLE members ADD COLUMN deleted_at TEXT; ${LEAVE} DROP INDEX members_email; CREATE UNIQUE INDEX active_email ON members (email) WHERE deleted_at IS NULL; ${ACTIVE}`;
const DBE10 = {
  index: 'CREATE INDEX a ON orders (customer_id, ordered_on); CREATE INDEX b ON orders (ordered_on)',
  query: "SELECT count(*) AS order_count, sum(amount) AS total FROM orders WHERE ordered_on >= '2026-10-01' AND ordered_on < '2026-11-01'",
};
const LOCK = 'SELECT * FROM accounts WHERE account_id IN (1, 2) ORDER BY account_id FOR UPDATE;';
const move = (sign, amount, id) => `UPDATE accounts SET balance = balance ${sign} ${amount} WHERE account_id = ${id};`;
const DBE11 = {
  a: `BEGIN; ${move('-', 3000, 1)} ${move('+', 3000, 2)} COMMIT;`,
  b: `BEGIN; ${move('+', 500, 1)} ${move('-', 500, 2)} COMMIT;`,
};
const DBE12 = {
  expand: 'ALTER TABLE products ADD COLUMN price_yen INTEGER',
  backfill: "UPDATE products SET price_yen = CAST(replace(replace(price_text, ',', ''), '円', '') AS INTEGER) WHERE price_yen IS NULL",
  contract: `BEGIN; CREATE TABLE products_new (product_id INTEGER PRIMARY KEY, name TEXT NOT NULL, price_yen INTEGER NOT NULL CHECK (price_yen >= 0));
    INSERT INTO products_new SELECT product_id, name, price_yen FROM products; DROP TABLE products; ALTER TABLE products_new RENAME TO products; COMMIT`,
};
const BEFORE = "changed_at < '2026-12-25 14:05:00'";
const DBE13 = {
  restore: `CREATE TABLE orders_restored (order_id INTEGER PRIMARY KEY, amount INTEGER NOT NULL, status TEXT NOT NULL);
    INSERT INTO orders_restored SELECT * FROM orders_backup WHERE order_id NOT IN (SELECT order_id FROM change_log WHERE ${BEFORE});
    INSERT INTO orders_restored SELECT order_id, amount, status FROM change_log WHERE op <> 'D' AND seq IN (SELECT max(seq) FROM change_log WHERE ${BEFORE} GROUP BY order_id)`,
  lost: 'SELECT r.* FROM orders_restored r LEFT JOIN orders o USING (order_id) WHERE o.order_id IS NULL ORDER BY order_id',
};
const DBE14 = `CREATE VIEW customers_masked AS SELECT customer_id, substr(email, 1, 1) || '***' || substr(email, instr(email, '@')) AS email_masked,
'***' || substr(phone, -4) AS phone_masked, substr(birth_on, 1, 4) AS birth_year, city FROM customers`;
const DBE15 = {
  index: 'DROP INDEX tickets_status; DROP INDEX tickets_status_copy; DROP INDEX tickets_title; CREATE INDEX t ON tickets (status, opened_on); CREATE INDEX c ON comments (ticket_id, posted_at)',
  query: `SELECT t.ticket_id, t.opened_on, count(c.comment_id) AS comment_count, max(c.posted_at) AS last_posted_at FROM tickets t LEFT JOIN comments c ON c.ticket_id = t.ticket_id
    WHERE t.status = 'open' AND t.opened_on >= '2026-12-01' AND t.opened_on < '2027-01-01' GROUP BY t.ticket_id, t.opened_on ORDER BY t.opened_on, t.ticket_id`,
};
const CT06 = {
  filter: "SELECT name, hired_on FROM employees WHERE hired_on >= '2026-01-01' ORDER BY hired_on",
  join: 'SELECT e.name, d.name AS department FROM employees e JOIN departments d ON d.department_id = e.department_id',
  aggregate: 'SELECT d.name AS department, count(e.employee_id) AS member_count FROM departments d LEFT JOIN employees e ON e.department_id = d.department_id GROUP BY d.department_id, d.name',
};

// right は書き方の違う正解。wrong は [よくある誤り, 不合格になるケース]。
export const submissions = {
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
      [fix(TARGET.replace("coupon = 'WINTER10'", "coupon LIKE 'WINTER10%'")), 'many-orders'], [fix(TARGET).replace('COMMIT', 'ROLLBACK'), 'sample'], [fix(TARGET).replace('COMMIT;', ''), 'sample'],
      ['BEGIN; UPDATE orders SET discount = 1000 WHERE order_id = 1; UPDATE orders SET discount = 300 WHERE order_id = 4; SELECT * FROM orders; COMMIT', 'boundaries'],
    ],
  },
  'DBE-02': {
    right: [DBE02,
      `SELECT customer_id, name FROM customers c WHERE left_on IS NULL AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = c.customer_id AND ${NOT_BOUGHT}) ORDER BY 1`,
      `SELECT customer_id, name FROM customers WHERE left_on IS NULL AND customer_id NOT IN (SELECT customer_id FROM orders o WHERE customer_id IS NOT NULL AND ${NOT_BOUGHT}) ORDER BY customer_id`,
      `SELECT customer_id, name FROM customers WHERE left_on IS NULL EXCEPT SELECT c.customer_id, c.name FROM customers c JOIN orders o USING (customer_id) WHERE ${NOT_BOUGHT} ORDER BY customer_id`],
    wrong: [
      [`SELECT customer_id, name FROM customers WHERE left_on IS NULL AND customer_id NOT IN (SELECT customer_id FROM orders o WHERE ${NOT_BOUGHT}) ORDER BY customer_id`, 'sample'],
      [DBE02.replace(" AND o.status", " WHERE o.status").replace("\nWHERE", "\nAND"), 'sample'], [DBE02.replace("o.status <> 'cancelled' AND ", ''), 'sample'],
      [DBE02.replace(' AND c.left_on IS NULL', ''), 'sample'], [DBE02.replace("BETWEEN '2026-01-01' AND '2026-12-31'", "> '2026-01-01'"), 'boundaries'],
      ["SELECT DISTINCT c.customer_id, c.name FROM customers c LEFT JOIN orders o USING (customer_id) WHERE c.left_on IS NULL AND (o.order_id IS NULL OR o.status = 'cancelled' OR o.ordered_on < '2026-01-01') ORDER BY 1", 'mixed'],
    ],
  },
  'DBE-03': {
    right: [DBE03, {
      duplicate: "WITH t AS (SELECT lower(trim(email)) AS email FROM entries) SELECT DISTINCT email, (SELECT count(*) FROM t u WHERE u.email = t.email) AS row_count FROM t WHERE length(email) > 0 AND (SELECT count(*) FROM t u WHERE u.email = t.email) >= 2 ORDER BY email",
      missing: "SELECT row_no FROM entries WHERE email IS NULL OR name IS NULL OR trim(email) = '' OR trim(name) = '' ORDER BY 1",
      invalid: "SELECT row_no FROM entries WHERE points <= -1 UNION SELECT row_no FROM entries WHERE joined_on >= '2027-01-01' UNION SELECT row_no FROM entries WHERE joined_on < birth_on ORDER BY row_no" }],
    wrong: [
      [{ ...DBE03, duplicate: 'SELECT email, count(*) AS row_count FROM entries GROUP BY email HAVING count(*) > 1 ORDER BY 1' }, 'duplicate-sample'],
      [{ ...DBE03, duplicate: DBE03.duplicate.replace("WHERE trim(email) <> ''", '') }, 'duplicate-blank'], [{ ...DBE03, duplicate: DBE03.duplicate.replace('> 1', '= 2') }, 'duplicate-blank'],
      [{ ...DBE03, missing: 'SELECT row_no FROM entries WHERE email IS NULL OR name IS NULL ORDER BY row_no' }, 'missing-sample'],
      [{ ...DBE03, missing: "SELECT row_no FROM entries WHERE email = '' OR name = '' ORDER BY row_no" }, 'missing-sample'],
      [{ ...DBE03, invalid: DBE03.invalid.replace('points < 0', 'points <= 0') }, 'invalid-sample'], [{ ...DBE03, invalid: DBE03.invalid.replace('birth_on >', 'birth_on >=') }, 'invalid-boundary'],
      [{ ...DBE03, missing: 'DELETE FROM entries WHERE email IS NULL; SELECT 3 AS row_no UNION SELECT 4' }, 'missing-sample'], [{ duplicate: DBE03.duplicate }, 'missing-sample'],
    ],
  },
  'DBE-04': {
    right: [DBE04, DBE04.replace('customer_id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE', 'email TEXT NOT NULL, customer_id INTEGER PRIMARY KEY AUTOINCREMENT')
      .replace("INSERT INTO customers", 'CREATE UNIQUE INDEX one ON customers (email); INSERT INTO customers').replace('SELECT DISTINCT customer_email, customer_name FROM orders_flat', 'SELECT customer_email, max(customer_name) FROM orders_flat GROUP BY customer_email')],
    wrong: [
      [DBE04.replace('c.email = f.customer_email', 'c.name = f.customer_name'), 'same-name'], [DBE04.replace('COMMIT;', 'DROP TABLE orders_flat; COMMIT;'), 'sample'],
      [DBE04.replace(' REFERENCES products', ''), 'er'], [DBE04.replace(' CHECK (quantity > 0)', ''), 'constraints'], [DBE04.replace(' UNIQUE', ''), 'constraints'],
      [DBE04.replace('unit_price INTEGER NOT NULL)', 'unit_price INTEGER)'), 'constraints'], [DBE04.replace('email TEXT NOT NULL UNIQUE', 'email TEXT NOT NULL').replace('SELECT DISTINCT customer_email', 'SELECT customer_email'), 'sample'],
    ],
  },
  'DBE-06': {
    right: [DBE06, `SELECT branch, month, amount, 1 + (SELECT count(*) FROM monthly_sales r WHERE r.month = s.month AND r.amount > s.amount) AS month_rank,
      (SELECT SUM(amount) FROM monthly_sales p WHERE p.branch = s.branch AND p.month <= s.month) AS running_total,
      amount - (SELECT amount FROM monthly_sales p WHERE p.branch = s.branch AND p.month < s.month ORDER BY month DESC LIMIT 1) AS difference FROM monthly_sales s ORDER BY month`],
    wrong: [[DBE06.replace('RANK()', 'DENSE_RANK()'), 'sample'], [DBE06.replace('RANK()', 'ROW_NUMBER()'), 'sample'], [DBE06.replace('amount DESC', 'amount'), 'sample'],
      [DBE06.replace('PARTITION BY month ', ''), 'sample'], [DBE06.replaceAll('PARTITION BY branch ', ''), 'sample'], [DBE06.replace('LAG(amount)', 'LAG(amount, 1, 0)'), 'sample'],
      [DBE06.replaceAll('PARTITION BY branch ORDER BY month', 'PARTITION BY branch ORDER BY rowid'), 'unsorted']],
  },
  'DBE-09': {
    right: [DBE09, 'BEGIN; ' + DBE09.replace('ALTER TABLE members ADD COLUMN deleted_at TEXT', 'ALTER TABLE members ADD deleted_at DATE DEFAULT NULL').replace('SELECT member_id, email, name FROM members WHERE', 'SELECT m.member_id, m.email, m.name FROM members m WHERE m.') + 'COMMIT;'],
    wrong: [
      [DBE09.replace(LEAVE, "DELETE FROM loans WHERE member_id = 3; DELETE FROM members WHERE member_id = 3;"), 'sample'], [DBE09.replace("email = 'ueda@example.test'", 'member_id = 3'), 'other-data'],
      [DBE09.replace('DROP INDEX members_email; CREATE UNIQUE INDEX active_email ON members (email) WHERE deleted_at IS NULL;', ''), 'register-again'], [DBE09.replace('CREATE UNIQUE INDEX active_email ON members (email) WHERE deleted_at IS NULL;', ''), 'register-again'],
      [DBE09.replace('(email) WHERE deleted_at IS NULL', '(email, deleted_at)'), 'register-again'], [DBE09.replace('FROM members WHERE deleted_at IS NULL;', 'FROM members;'), 'sample'],
      [DBE09.replace("email = 'ueda@example.test'", "email LIKE 'ueda%'"), 'other-data'],
    ],
  },
  'DBE-10': {
    right: [DBE10, { index: 'CREATE INDEX a ON orders (customer_id, ordered_on DESC, amount); CREATE INDEX b ON orders (ordered_on, amount)', query: "WITH october AS (SELECT amount FROM orders WHERE ordered_on BETWEEN '2026-10-01' AND '2026-10-31') SELECT count(*) AS order_count, sum(amount) AS total FROM october" }],
    wrong: [[{ ...DBE10, index: 'CREATE INDEX a ON orders (customer_id); CREATE INDEX b ON orders (ordered_on)' }, 'screen'], [{ ...DBE10, index: 'CREATE INDEX b ON orders (ordered_on, customer_id)' }, 'screen'],
      [{ ...DBE10, index: 'CREATE INDEX a ON orders (customer_id, ordered_on)' }, 'report'], [{ ...DBE10, index: DBE10.index + '; CREATE INDEX c ON orders (amount)' }, 'screen'],
      [{ ...DBE10, query: "SELECT count(*) AS order_count, sum(amount) AS total FROM orders WHERE substr(ordered_on, 1, 7) = '2026-10'" }, 'report'],
      [{ ...DBE10, query: DBE10.query.replace("< '2026-11-01'", "< '2026-10-31'") }, 'report'], [{ ...DBE10, query: 'SELECT 509 AS order_count, 270545 AS total' }, 'month-edge'], [{ ...DBE10, index: 'DELETE FROM orders' }, 'screen']],
  },
  'DBE-11': {
    right: [DBE11, { a: `BEGIN; ${LOCK} ${move('-', 3000, 1)} ${move('+', 3000, 2)} COMMIT;`, b: `BEGIN; ${LOCK} ${move('-', 500, 2)} ${move('+', 500, 1)} COMMIT;` },
      { a: `BEGIN; ${move('+', 3000, 2)} ${move('-', 3000, 1)} COMMIT;`, b: `BEGIN; ${move('-', 500, 2)} ${move('+', 500, 1)} COMMIT;` },
      { ...DBE11, b: 'BEGIN; UPDATE accounts SET balance = balance + CASE account_id WHEN 1 THEN 500 ELSE -500 END WHERE account_id IN (1, 2); COMMIT' }],
    wrong: [
      [{ ...DBE11, b: `BEGIN; ${move('-', 500, 2)} ${move('+', 500, 1)} COMMIT;` }, 'a-then-b'], [{ ...DBE11, b: `${move('-', 500, 2)} ${move('+', 500, 1)}` }, 'a-then-b'],
      [{ ...DBE11, b: `BEGIN; ${move('-', 500, 2)} COMMIT; BEGIN; ${move('+', 500, 1)} COMMIT;` }, 'a-then-b'], [{ ...DBE11, b: DBE11.b.replaceAll('500', '50') }, 'a-then-b'],
      [{ ...DBE11, a: '' }, 'a-then-b'], [{ ...DBE11, a: 'BEGIN; UPDATE accounts SET balance = 7000 WHERE account_id = 1; UPDATE accounts SET balance = 11000 WHERE account_id = 2; COMMIT;' }, 'other-balance'],
      [{ ...DBE11, a: DBE11.a.replace('COMMIT;', '') }, 'a-then-b'], [{ ...DBE11, a: 'DROP TABLE accounts' }, 'a-then-b'],
      [{ ...DBE11, b: `BEGIN; ${LOCK.replace('account_id FOR', 'account_id DESC FOR')} ${move('-', 500, 2)} ${move('+', 500, 1)} COMMIT;` }, 'a-then-b'],
    ],
  },
  'DBE-12': {
    right: [DBE12, { ...DBE12, backfill: "UPDATE products SET price_yen = replace(rtrim(price_text, '円'), ',', '') + 0 WHERE price_yen IS NULL",
      contract: `BEGIN; ALTER TABLE products RENAME TO products_old; CREATE TABLE products (product_id INTEGER PRIMARY KEY, name TEXT NOT NULL, price_yen INTEGER NOT NULL, CONSTRAINT price_ok CHECK (price_yen > -1));
        INSERT INTO products (price_yen, name, product_id) SELECT price_yen, name, product_id FROM products_old; DROP TABLE products_old; COMMIT` }],
    wrong: [
      [{ ...DBE12, expand: 'ALTER TABLE products ADD COLUMN price_yen INTEGER NOT NULL DEFAULT 0' }, 'expand'], [{ ...DBE12, expand: 'ALTER TABLE products RENAME COLUMN price_text TO price_yen' }, 'expand'],
      [{ ...DBE12, backfill: DBE12.backfill.replace(' WHERE price_yen IS NULL', '') }, 'backfill'], [{ ...DBE12, backfill: 'UPDATE products SET price_yen = CAST(price_text AS INTEGER) WHERE price_yen IS NULL' }, 'backfill'],
      [{ ...DBE12, contract: 'ALTER TABLE products DROP COLUMN price_text' }, 'contract'], [{ ...DBE12, contract: DBE12.contract.replace(' CHECK (price_yen >= 0)', '') }, 'contract'],
      [{ ...DBE12, contract: DBE12.contract.replace('price_yen FROM products;', "price_yen FROM products WHERE product_id < 15;") }, 'contract'], [{ ...DBE12, contract: DBE12.contract.replace('COMMIT', '') }, 'contract'],
      [{ ...DBE12, backfill: DBE12.backfill.replace("replace(replace(price_text, ',', '')", "replace(replace(price_text, '2,', '2')") }, 'other-prices'],
    ],
  },
  'DBE-13': {
    right: [DBE13, { restore: `CREATE TABLE orders_restored AS WITH last AS (SELECT *, row_number() OVER (PARTITION BY order_id ORDER BY seq DESC) AS n FROM change_log WHERE ${BEFORE})
      SELECT order_id, amount, status FROM last WHERE n = 1 AND op IN ('I', 'U') UNION ALL SELECT b.* FROM orders_backup b WHERE NOT EXISTS (SELECT 1 FROM last WHERE last.order_id = b.order_id)`,
      lost: 'SELECT order_id, amount, status FROM orders_restored WHERE order_id NOT IN (SELECT order_id FROM orders) ORDER BY 1' }],
    wrong: [
      [{ ...DBE13, restore: 'CREATE TABLE orders_restored AS SELECT * FROM orders_backup' }, 'restore'], [{ ...DBE13, restore: DBE13.restore.replaceAll('<', '<=').replaceAll('<=>', '<>') }, 'restore'],
      [{ ...DBE13, restore: DBE13.restore.replace('max(seq)', 'min(seq)') }, 'restore'], [{ ...DBE13, restore: DBE13.restore.replace("op <> 'D' AND ", 'amount IS NOT NULL AND ').replace('SELECT max(seq) FROM change_log WHERE', "SELECT max(seq) FROM change_log WHERE op <> 'D' AND") }, 'other-log'],
      [{ ...DBE13, restore: DBE13.restore + '; DELETE FROM orders; INSERT INTO orders SELECT * FROM orders_restored' }, 'restore'], [{ ...DBE13, lost: 'SELECT * FROM orders_restored ORDER BY 1' }, 'lost'],
    ],
  },
  'DBE-14': {
    right: [DBE14, `CREATE VIEW customers_masked (customer_id, email_masked, phone_masked, birth_year, city) AS SELECT customer_id, CASE WHEN email IS NOT NULL THEN substr(email, 1, 1) || '***@' || substr(email, instr(email, '@') + 1) END,
      '***' || substr(phone, length(phone) - 3, 4), strftime('%Y', birth_on), city FROM customers`],
    wrong: [[DBE14.replace('VIEW', 'TABLE'), 'new-customer'], [DBE14.replace("substr(email, 1, 1) || '***' || substr(email, instr(email, '@'))", "'a***@example.test'"), 'sample'],
      [DBE14.replace("'***' || substr(phone, -4)", "coalesce('***' || substr(phone, -4), '')"), 'sample'], [DBE14.replace("'***' || substr(phone, -4)", "'***' || substr(phone, 10)"), 'new-customer'],
      ['CREATE VIEW customers_masked AS SELECT customer_id, name, email FROM customers', 'sample'], [DBE14 + '; UPDATE customers SET name = NULL', 'sample'], [DBE14 + "; UPDATE customers SET name = '*'", 'sample']],
  },
  'DBE-15': {
    right: [DBE15, { index: 'DROP INDEX tickets_status; DROP INDEX tickets_status_copy; DROP INDEX tickets_title; CREATE INDEX c ON comments (ticket_id, posted_at, body); CREATE INDEX t ON tickets (status, opened_on, ticket_id)',
      query: `SELECT ticket_id, opened_on, (SELECT count(*) FROM comments c WHERE c.ticket_id = t.ticket_id) AS comment_count, (SELECT max(posted_at) FROM comments c WHERE c.ticket_id = t.ticket_id) AS last_posted_at
        FROM tickets t WHERE status = 'open' AND opened_on BETWEEN '2026-12-01' AND '2026-12-31' ORDER BY opened_on, ticket_id` }],
    wrong: [
      [{ ...DBE15, index: 'CREATE INDEX t ON tickets (status, opened_on); CREATE INDEX c ON comments (ticket_id, posted_at)' }, 'detail'], [{ ...DBE15, index: DBE15.index.replace('(ticket_id, posted_at)', '(ticket_id)') }, 'detail'],
      [{ ...DBE15, index: DBE15.index.replace('CREATE INDEX t ON tickets (status, opened_on);', '') }, 'list'], [{ ...DBE15, query: DBE15.query.replace("t.status = 'open' AND t.opened_on >= '2026-12-01' AND t.opened_on < '2027-01-01'", "lower(t.status) = 'open' AND substr(t.opened_on, 1, 7) = '2026-12'") }, 'list'],
      [{ ...DBE15, query: DBE15.query.replace('LEFT JOIN', 'JOIN') }, 'list'], [{ ...DBE15, query: DBE15.query.replace('count(c.comment_id)', 'count(*)') }, 'list'], [{ ...DBE15, index: 'DELETE FROM comments' }, 'detail'],
    ],
  },
  'CT-06': {
    right: [CT06, { ...CT06, aggregate: 'SELECT name department, (SELECT count(*) FROM employees e WHERE e.department_id = d.department_id) member_count FROM departments d' }],
    wrong: [[{ ...CT06, filter: CT06.filter.replace('>=', '>') }, 'filter-boundary'], [{ ...CT06, join: CT06.join.replace('JOIN', 'LEFT JOIN') }, 'join-sample'],
      [{ ...CT06, aggregate: CT06.aggregate.replace('e.employee_id', '*') }, 'aggregate-sample'], [{ filter: CT06.filter }, 'join-sample']],
  },
};
