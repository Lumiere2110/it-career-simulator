import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createDatabase } from '../../src/virtual/db/database.mjs';
import { FEATURES } from '../../src/virtual/db/features.mjs';
import { CATALOG, FIDELITY } from '../../src/virtual/training/catalog.mjs';
import { databaseExtension } from '../../src/virtual/training/evaluate-database.mjs';
import { evaluateSql } from '../../src/virtual/training/evaluate.mjs';
import { mutationsOf } from '../../src/virtual/tools/mutate-sql/mutate.mjs';
import { submissions } from './support/submissions.mjs';
import { wasmEngine } from './support/wasm-engine.mjs';

const load = (kind, id) => JSON.parse(readFileSync(new URL(`../../src/virtual/training/${kind}/${id}.json`, import.meta.url)));

test('機能の一覧は、実際の動きと一致する', () => {
  for (const { name, support, sample, code = 'OK' } of FEATURES.filter(item => item.sample)) {
    const database = createDatabase(wasmEngine);
    assert.equal(database.execute(sample).code, support === 'native' ? 'OK' : code, name);
    database.close();
  }
});

test('本物で動かない業務には、模擬と本物の区別がある', () => {
  for (const { id, status } of CATALOG) {
    assert.equal(Object.hasOwn(FIDELITY, id) || status === 'ready', true, id);
    if (status !== 'ready') assert.ok(load('tasks', id).fidelity.notes.length, id);
  }
});

// 意味が同じになる変異と、課題で求めていないものだけを許す。増えたら、評価器に見落としがある。
const ALLOWED = { 'DBE-04': 2, 'DBE-06': 1, 'DBE-13': 2 };
test('正解を1か所だけ壊した SQL は、合格しない', () => {
  for (const [id, { right: [answer] }] of Object.entries(submissions)) {
    if (!id.startsWith('DBE') || id === 'DBE-08') continue;
    const cases = load('cases', id);
    const steps = typeof answer === 'string' ? [[null, answer]] : Object.entries(answer);
    const alive = steps.flatMap(([step, sql]) => mutationsOf(sql)
      .filter(({ sql: text }) => evaluateSql({ cases, submission: step ? { ...answer, [step]: text } : text, engine: wasmEngine, extension: databaseExtension }).status === 'passed')
      .map(({ label }) => label));
    assert.ok(alive.length <= (ALLOWED[id] ?? 0), `${id}\n${alive.join('\n')}`);
  }
});
