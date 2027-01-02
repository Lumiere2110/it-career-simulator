// 連携業務の正解と、よくある誤り。ゲームには配信しない。wrong は [誤り, 見つけるケース]。
const list = `SELECT p.code, p.name, p.category, p.price_yen, COALESCE(SUM(s.quantity), 0) AS stock FROM products p LEFT JOIN stock s ON s.product_id = p.product_id WHERE p.discontinued_on IS NULL GROUP BY p.product_id, p.code, p.name, p.category, p.price_yen ORDER BY p.code`;
const change = `ALTER TABLE stock ADD COLUMN reserved INTEGER NOT NULL DEFAULT 0 CHECK (reserved >= 0);
CREATE VIEW sellable_products AS SELECT p.code, p.name, p.category, p.price_yen, COALESCE(SUM(s.quantity - s.reserved), 0) AS stock FROM products p LEFT JOIN stock s ON s.product_id = p.product_id WHERE p.discontinued_on IS NULL GROUP BY p.product_id, p.code, p.name, p.category, p.price_yen;`;
const waiting = `SELECT m.employee_id AS manager_id, m.name AS manager_name, count(r.request_id) AS waiting FROM employees m JOIN employees e ON e.manager_id = m.employee_id LEFT JOIN leave_requests r ON r.employee_id = e.employee_id AND r.status = 'requested' GROUP BY m.employee_id, m.name ORDER BY m.employee_id`;
const decisions = `CREATE TABLE leave_decisions (request_id INTEGER PRIMARY KEY REFERENCES leave_requests (request_id), decided_by INTEGER NOT NULL REFERENCES employees (employee_id), decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected')), reason TEXT, CHECK (decision <> 'rejected' OR (reason IS NOT NULL AND trim(reason) <> '')));`;
const view = `CREATE VIEW customer_search AS SELECT c.customer_id, c.name, substr(c.phone, -4) AS phone_last4, c.branch_id, max(t.contacted_on) AS last_contacted_on FROM customers c LEFT JOIN contacts t ON t.customer_id = c.customer_id WHERE c.withdrawn_on IS NULL GROUP BY c.customer_id, c.name, c.phone, c.branch_id;`;
const cause = `SELECT replace(phone, '-', '') AS phone, count(*) AS customer_count FROM customers WHERE withdrawn_on IS NULL AND phone IS NOT NULL GROUP BY replace(phone, '-', '') HAVING count(*) > 1 ORDER BY 1`;

export const PROJECT_SQL = {
  'PJ-01-DB': { right: [{ list, change }, { list: "SELECT code, name, category, price_yen, ifnull((SELECT sum(quantity) FROM stock WHERE stock.product_id = products.product_id), 0) stock FROM products WHERE discontinued_on IS NULL ORDER BY code", change: change.replace('ALTER TABLE', 'BEGIN; ALTER TABLE') + ' COMMIT;' }],
    wrong: [[{ list: list.replace('LEFT JOIN stock s ON s.product_id = p.product_id', "LEFT JOIN stock s ON s.product_id = p.product_id AND s.warehouse = '東京'"), change }, 'list'], [{ list: list.replace('LEFT JOIN', 'JOIN'), change }, 'list'], [{ list, change: change.replace(' CHECK (reserved >= 0)', '') }, 'change'], [{ list, change: change.replace('s.quantity - s.reserved', 's.quantity') }, 'change'], [{ list: list.replace(' WHERE p.discontinued_on IS NULL', ''), change }, 'list']] },
  'PJ-02-DB': { right: [{ waiting, decisions }, { waiting: "SELECT employee_id manager_id, name manager_name, (SELECT count(*) FROM leave_requests r JOIN employees e USING (employee_id) WHERE e.manager_id = m.employee_id AND r.status = 'requested') waiting FROM employees m WHERE EXISTS (SELECT 1 FROM employees x WHERE x.manager_id = m.employee_id) ORDER BY 1", decisions: decisions.replace("(reason IS NOT NULL AND trim(reason) <> '')", "length(trim(coalesce(reason, ''))) > 0") }],
    wrong: [[{ waiting: waiting.replace("'requested'", "'pending'"), decisions }, 'waiting'], [{ waiting: waiting.replace('LEFT JOIN', 'JOIN'), decisions }, 'waiting'], [{ waiting, decisions: decisions.replace("(reason IS NOT NULL AND trim(reason) <> '')", "trim(reason) <> ''") }, 'decisions'], [{ waiting, decisions: decisions.replace('request_id INTEGER PRIMARY KEY', 'request_id INTEGER NOT NULL') }, 'once']] },
  'PJ-03-DB': { right: [{ view, cause }, { view: "CREATE VIEW customer_search AS SELECT customer_id, name, substr(phone, length(phone) - 3) phone_last4, branch_id, (SELECT max(contacted_on) FROM contacts t WHERE t.customer_id = c.customer_id) last_contacted_on FROM customers c WHERE withdrawn_on IS NULL", cause }],
    wrong: [[{ view: view.replace('substr(c.phone, -4) AS phone_last4', 'c.phone AS phone_last4'), cause }, 'view'], [{ view: view.replace('LEFT JOIN', 'JOIN'), cause }, 'view'], [{ view, cause: cause.replace('withdrawn_on IS NULL AND ', '').replace("replace(phone, '-', '') AS phone", 'phone AS phone').replace("GROUP BY replace(phone, '-', '')", 'GROUP BY phone') }, 'cause'], [{ view, cause: cause.replace('withdrawn_on IS NULL AND ', '').replace('count(*) > 1', 'count(*) >= 2') }, null]] },
};
// 退会した人を数える誤りは、別のデータ（北川）で見つかる。
PROJECT_SQL['PJ-03-DB'].wrong.at(-1)[1] = 'cause-more';

const products = `function listProducts(input) {
  const { category, inStock } = input.query;
  if (inStock !== undefined && inStock !== '1' && inStock !== '0') return { status: 400, body: { error: 'inStock' } };
  const items = input.rows.filter(row => category === undefined || row.category === category).map(row => {
    const stock = Math.max(0, row.stock);
    return { code: row.code, name: row.name, price: Math.floor(row.price_yen * 110 / 100), stock: stock, soldOut: stock === 0 };
  }).filter(item => inStock === undefined || item.soldOut === (inStock === '0'));
  return { status: 200, body: { items } };
}`;
const leave = `function decideLeave(input) {
  const reason = (input.reason ?? '').trim();
  if (input.decision !== 'approved' && input.decision !== 'rejected') return { status: 400, body: { error: 'decision' } };
  if (input.decision === 'rejected' && reason === '') return { status: 400, body: { error: 'reason' } };
  if (input.managerId === null || input.actorId !== input.managerId) return { status: 403, body: { error: 'forbidden' } };
  if (input.request.status !== 'requested') return { status: 409, body: { error: 'decided' } };
  return { status: 200, body: { id: input.request.id, status: input.decision, decidedBy: input.actorId, reason: reason === '' ? null : reason } };
}`;
const customers = `function searchCustomers(input) {
  const q = (input.q ?? '').trim();
  if (q.length < 2) return { status: 400, body: { error: 'q' } };
  const found = input.rows.filter(row => input.user.role === 'hq' || row.branch_id === input.user.branchId)
    .filter(row => row.name.includes(q) || row.phone_last4 === q);
  const items = found.slice(0, 20).map(row => ({ id: row.customer_id, name: row.name, phoneLast4: row.phone_last4, lastContactedOn: row.last_contacted_on }));
  return { status: 200, body: { items, more: found.length > 20 } };
}`;
export const PROJECT_CODE = {
  'PJ-01-PG': { right: [products], wrong: [products.replace('Math.max(0, row.stock)', 'row.stock'), products.replace('Math.floor(row.price_yen * 110 / 100)', 'row.price_yen'), products.replace("inStock !== undefined && ", 'inStock && ')] },
  'PJ-02-PG': { right: [leave], wrong: [leave.replace("!== 'requested'", "!== 'pending'"), leave.replace(".trim()", ''), leave.replace("if (input.managerId === null || input.actorId !== input.managerId) return { status: 403, body: { error: 'forbidden' } };\n", '')] },
  'PJ-03-PG': { right: [customers], wrong: [customers.replace("input.user.role === 'hq' || row.branch_id === input.user.branchId", 'true'), customers.replace('found.length > 20', 'found.length >= 20'), customers.replace(' || row.phone_last4 === q', '')] },
};
