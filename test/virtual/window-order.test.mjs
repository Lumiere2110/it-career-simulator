// DBE-06: LAG の並び順の書き忘れは、SQLite ではたまたま正しい値になる。指定の有無を調べて見つける。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { evaluateSql } from '../../src/virtual/training/evaluate.mjs';
import { wasmEngine } from './support/wasm-engine.mjs';

const cases = JSON.parse(readFileSync(new URL('../../src/virtual/training/cases/DBE-06.json', import.meta.url), 'utf8'));
const query = (over, rest = '', lag = 'LAG(amount)') => `SELECT branch, month, amount, RANK() OVER (PARTITION BY month ORDER BY amount DESC) AS month_rank,
  SUM(amount) OVER (PARTITION BY branch ORDER BY month) AS running_total, amount - ${lag} OVER ${over} AS difference FROM monthly_sales ${rest}`;
const evaluate = submission => evaluateSql({ cases, submission, engine: wasmEngine });

test('並び順のない LAG は、値が合っていても、理由を示して差し戻す', () => {
  for (const sql of [
    query('(PARTITION BY branch)'), query('(PARTITION BY branch ORDER BY branch)'), query('(PARTITION BY branch ORDER BY 1)'), query('(partition by "branch" order by branch desc)'),
    query('w', 'WINDOW w AS (PARTITION BY branch)'), query('(w)', 'WINDOW w AS (PARTITION BY branch)'), query('(w ORDER BY branch)', 'WINDOW w AS (PARTITION BY branch)'),
    query('(PARTITION BY branch /* ORDER BY month */)'), `WITH s AS (${query('(PARTITION BY branch)')}) SELECT * FROM s`,
  ]) {
    const { status, results } = evaluate(sql);
    assert.deepEqual([status, results[0].reason], ['pending', 'ORDER_NOT_GUARANTEED'], sql);
    assert.match(results[0].feedback, /ORDER BY/);
  }
});
test('並び順を指定した、いろいろな書き方は合格する', () => {
  for (const sql of [
    query('(PARTITION BY branch ORDER BY month)'), query('(PARTITION BY branch ORDER BY branch, month)'), query('(PARTITION BY branch ORDER BY substr(month, 1, 4), substr(month, 6) ASC)'),
    query('w', 'WINDOW w AS (PARTITION BY branch ORDER BY month)'), query('(w ORDER BY month)', 'WINDOW w AS (PARTITION BY branch)'), query('W', 'WINDOW w AS (PARTITION BY branch ORDER BY month)'),
    query('(PARTITION BY branch ORDER BY month DESC)', '', 'LEAD(amount)'), query('(PARTITION BY branch ORDER BY month ROWS BETWEEN 1 PRECEDING AND 1 PRECEDING)', '', 'FIRST_VALUE(amount)'),
    query('(PARTITION BY branch ORDER BY month ROWS BETWEEN 1 PRECEDING AND 1 PRECEDING)', '', 'MAX(amount)'),
    `WITH s AS (${query('(PARTITION BY branch ORDER BY month)')}) SELECT * FROM s`,
  ]) assert.deepEqual(evaluate(sql).results.map(({ passed, reason, feedback }) => passed || [reason, feedback]), [true, true], sql);
});
