import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { evaluateSqlTask } from '../../src/virtual/adapter.mjs';
import { createWasmEngine } from '../../src/virtual/db/engine-wasm.mjs';
import { readQuery } from '../../src/virtual/db/statements.mjs';
import { submissions } from './support/submissions.mjs';

const TABLES = ['departments', 'employees'];
const engine = await createWasmEngine({ wasm: await readFile(new URL('../../src/virtual/db/vendor/sqlite3.wasm', import.meta.url)), now: () => performance.now() });
const cases = JSON.parse(await readFile(new URL('../../src/virtual/training/cases/CT-06.json', import.meta.url), 'utf8'));
const base = submissions['CT-06'].right[0];
const judge = answer => {
  const checked = Object.fromEntries(Object.entries({ ...base, ...answer }).map(([step, sql]) => [step, readQuery(sql, TABLES)]));
  for (const [step, { code, message }] of Object.entries(checked)) assert.equal(code, 'OK', `${step}: ${message}`);
  return evaluateSqlTask(cases, Object.fromEntries(Object.entries(checked).map(([step, { sql }]) => [step, sql])), engine);
};

test('CT-06: 書き方が違っても、結果が正しければ合格する', () => {
  for (const answer of [
    ...submissions['CT-06'].right,
    { aggregate: 'SELECT d.name AS department, COUNT(e.employee_id) AS member_count FROM departments AS d LEFT JOIN employees AS e ON d.department_id = e.department_id GROUP BY d.department_id' },
    { aggregate: 'select d.name as department, sum(case when e.employee_id is null then 0 else 1 end) as member_count\nfrom departments d left outer join employees e using (department_id)\ngroup by d.department_id -- 部署ごと\n;' },
    { aggregate: 'SELECT d.name AS department, coalesce(c.n, 0) AS member_count FROM departments d LEFT JOIN (SELECT department_id, count(*) AS n FROM employees GROUP BY department_id) c ON c.department_id = d.department_id' },
    { join: 'SELECT e.name, d.name AS department FROM employees e, departments d WHERE e.department_id = d.department_id' },
    { join: 'SELECT "e"."name", (SELECT d.name FROM departments d WHERE d.department_id = e.department_id) AS department FROM "employees" e WHERE e.department_id IN (SELECT department_id FROM departments)' },
    { filter: "SELECT name, hired_on FROM employees WHERE NOT hired_on < '2026-01-01' ORDER BY 2" },
    { filter: "SELECT name, hired_on FROM employees /* 当日を含む */ WHERE substr(hired_on, 1, 4) >= '2026' ORDER BY hired_on, name" },
  ]) assert.equal(judge(answer).passed, true, JSON.stringify(answer));
});

test('CT-06: 結果が誤っていれば、どこが違うかを伝えて差し戻す', () => {
  for (const [answer, id] of submissions['CT-06'].wrong.filter(([item]) => Object.keys(item).length === 3)) assert.equal(judge(answer).passed, false, id);
  const { passed, comments } = judge({ aggregate: base.aggregate.replace('LEFT JOIN', 'JOIN') });
  assert.equal(passed, false);
  assert.match(comments.join(), /社員のいない部署も/);
  assert.equal(judge({ filter: 'SELECT nothing FROM employees' }).passed, false);
});

test('終わらない検索、値の膨らむ検索、ほかの表や設定に届く書き方は、動かす前に断る', () => {
  for (const sql of [
    '', '  ', ';', '-- だけ', null, 1, {}, 'SELECT 1; SELECT 2', 'DELETE FROM employees', 'PRAGMA table_list', 'VALUES (1)', 'EXPLAIN SELECT 1',
    'WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n) SELECT count(*) FROM n',
    'SELECT * FROM (WITH RECURSIVE n(x) AS (SELECT 1) SELECT * FROM n)', 'SELECT (WITH n AS (SELECT 1) SELECT 1)',
    'SELECT * FROM sqlite_schema', 'SELECT * FROM employees, sqlite_schema', 'SELECT * FROM employees e JOIN employees f ON 1, pragma_table_list', 'SELECT * FROM pragma_table_list', "SELECT * FROM pragma_table_info('employees')",
    'SELECT * FROM generate_series(1, 9999999)', 'SELECT * FROM "generate_series"(1, 9999999)', 'SELECT 1 IN pragma_table_list', 'SELECT 1 = pragma_table_list', 'SELECT 1 WHERE 1 IN sqlite_schema', 'SELECT * FROM main.employees', 'SELECT * FROM (employees, sqlite_schema)', 'SELECT * FROM employees(1)',
    'SELECT randomblob(99999999)', 'SELECT zeroblob(99999999)', "SELECT printf('%99999999d', 1)", "SELECT replace('a', 'a', 'b')", 'SELECT group_concat(name) FROM employees', 'SELECT "zeroblob"(9999)', "SELECT name || name FROM employees", "SELECT load_extension('x')",
    `SELECT '${'a'.repeat(300)}' LIKE '${'%a'.repeat(200)}b'`, "SELECT 'a' GLOB '*a*a'", 'SELECT row_number() OVER () FROM employees',
    `SELECT count(*) FROM ${Array(7).fill('employees').join(', ')}`, 'SELECT ?', 'SELECT @a', 'SELECT :a', 'SELECT [name] FROM employees', 'SELECT `name` FROM employees', "SELECT 'a", 'SELECT * FROM', 'SELECT 1\0', `SELECT ${'1+'.repeat(600)}1`,
  ]) {
    const { code, message, sql: kept } = readQuery(sql, TABLES);
    assert.notEqual(code, 'OK', String(sql));
    assert.ok(message, String(sql));
    assert.equal(kept, undefined);
  }
});

test('通した検索は、上限いっぱいでもすぐ終わる', () => {
  const pad = (sql, piece) => { let text = sql; while (text.length + piece.length <= 1000) text += piece; return text; };
  const all = Array.from({ length: 6 }, (_, i) => `employees t${i}`).join(', ');
  const like = `'%${'a'.repeat(200)}%b'`;
  for (const sql of [
    pad(`SELECT count(*) FROM ${all} WHERE t0.name <> 'x'`, ' AND upper(t1.name) < lower(t5.name)'),
    pad(`SELECT t0.name FROM ${all} ORDER BY t0.name`, ', t5.name, t4.hired_on'),
    `SELECT '${'a'.repeat(600)}' LIKE ${like} FROM ${all}`,
    'SELECT (SELECT count(*) FROM employees b WHERE b.name >= a.name AND (SELECT count(*) FROM employees c, employees d, employees e, employees f WHERE c.name >= b.name) > 0) FROM employees a',
  ]) {
    const checked = readQuery(sql, TABLES);
    assert.equal(checked.code, 'OK', checked.message);
    const began = performance.now();
    evaluateSqlTask(cases, { ...base, filter: checked.sql }, engine);
    const spent = performance.now() - began;
    assert.ok(spent < 1000, `${Math.round(spent)} ミリ秒: ${sql.slice(0, 80)}`);
    if (process.env.SHOW_TIME) console.log(Math.round(spent), sql.slice(0, 60));
  }
});
