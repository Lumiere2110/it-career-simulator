// 教材用の権限モデル（db/roles.mjs）を、本物の PostgreSQL（PGlite）と比べる。PGlite はリポジトリに含めていない。
// 使い方: node src/virtual/tools/compare-roles/run.mjs <pglite の dist/index.js> [シード] [秒]
import { pathToFileURL } from 'node:url';
import { createRoleServer } from '../../db/roles.mjs';

const { PGlite } = await import(pathToFileURL(process.argv[2]));
const pg = await PGlite.create();
const seed0 = Number(process.argv[3] ?? 1);
const seconds = Number(process.argv[4] ?? 20);
let s = seed0;
const r = n => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 8) % n; };
const pick = a => a[r(a.length)];
const SETUP = "CREATE TABLE customers (customer_id integer PRIMARY KEY, name text, email text, city text); CREATE TABLE orders (order_id integer PRIMARY KEY, customer_id integer REFERENCES customers, amount integer, status text); CREATE ROLE ra; CREATE ROLE rb; CREATE ROLE rc;";
const cols = { customers: ['customer_id', 'name', 'email', 'city'], orders: ['order_id', 'customer_id', 'amount', 'status'] };
const priv = t => { const w = pick(['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'ALL', 'SELECT, UPDATE', 'REFERENCES']); return ['SELECT', 'INSERT', 'UPDATE', 'ALL'].includes(w) && r(3) === 0 ? `${w} (${[...new Set([pick(cols[t]), pick(cols[t])])].join(', ')})` : w; };
const grant = () => { const t = pick(['customers', 'orders']); const who = pick(['ra', 'rb', 'rc', 'ra, rb', 'PUBLIC']); const k = r(14);
  if (k === 0) return `GRANT ${pick(['ra', 'rb', 'rc'])} TO ${pick(['ra', 'rb', 'rc'])}`; if (k === 1) return `REVOKE ${pick(['ra', 'rb', 'rc'])} FROM ${pick(['ra', 'rb', 'rc'])}`;
  if (k === 2) return `ALTER ROLE ${pick(['ra', 'rb', 'rc'])} ${pick(['NOINHERIT', 'INHERIT', 'CREATEROLE', 'NOCREATEROLE', 'LOGIN'])}`; if (k === 3) return `GRANT CREATE ON SCHEMA public TO ${who}`; if (k === 4) return `GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${who}`;
  return k < 9 ? `GRANT ${priv(t)} ON ${t} TO ${who}${who !== 'PUBLIC' && r(5) === 0 ? ' WITH GRANT OPTION' : ''}` : `REVOKE ${r(5) === 0 ? 'GRANT OPTION FOR ' : ''}${priv(t)} ON ${t} FROM ${who} CASCADE`; };
const PROBES = ['SELECT * FROM customers', 'SELECT city FROM customers', 'SELECT count(*) FROM customers', 'SELECT c.name, o.amount FROM customers c JOIN orders o ON o.customer_id = c.customer_id', 'SELECT sum(amount) FROM orders WHERE status = \'a\'',
  "INSERT INTO customers VALUES (9, 'x', 'x', 'x')", 'INSERT INTO orders (order_id, amount) VALUES (9, 1)', 'INSERT INTO orders (order_id, amount) VALUES (9, 1) RETURNING order_id', 'INSERT INTO orders (order_id, amount) SELECT customer_id, 1 FROM customers',
  "UPDATE orders SET status = 'x'", "UPDATE orders SET status = 'x' WHERE order_id = 1", 'UPDATE orders SET amount = amount + 1', 'UPDATE customers SET city = name', 'DELETE FROM orders', 'DELETE FROM orders WHERE amount > 3', 'TRUNCATE orders', 'CREATE TABLE extra (x integer)', 'CREATE ROLE extra', 'DROP TABLE orders', 'GRANT SELECT ON orders TO rb', 'GRANT SELECT (city) ON customers TO rc', 'SELECT nothing_here FROM orders'];
const attempt = async (x, sql) => { try { await x.exec(sql); return 'OK'; } catch (e) { return e.code; } };
let n = 0, bad = 0; const t0 = Date.now();
while (Date.now() - t0 < seconds * 1000 && bad < 8) {
  await pg.exec("ROLLBACK; RESET ROLE; DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT USAGE ON SCHEMA public TO PUBLIC; DO $$ DECLARE r text; BEGIN FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('ra','rb','rc') LOOP EXECUTE 'DROP OWNED BY ' || r; EXECUTE 'DROP ROLE ' || r; END LOOP; END $$");
  const model = createRoleServer(); await pg.exec(SETUP); await model.exec(SETUP); const steps = [];
  for (let i = 0; i < 2 + r(7); i++) { const g = grant(); steps.push(g); const a = await attempt(pg, g), b = await attempt(model, g); n++; if (a !== b) { bad++; console.log('付与', steps.join('; '), '| 実物', a, '模擬', b); break; } }
  for (const sql of PROBES) for (const role of ['ra', 'rb', 'rc']) { const res = []; for (const x of [pg, model]) { await x.exec('BEGIN'); await x.exec('SET LOCAL ROLE ' + role); res.push(await attempt(x, sql)); await x.exec('ROLLBACK'); } n++; if (res[0] !== res[1]) { bad++; console.log(steps.join('; '), '|', role, sql, '| 実物', res[0], '模擬', res[1]); } }
}
console.log('シード', seed0, '比べた操作', n, '違い', bad);
if (bad) process.exitCode = 1;
