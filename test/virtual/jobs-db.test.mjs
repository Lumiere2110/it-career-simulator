import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DB_TEMPLATES } from '../../src/virtual/jobs/db/templates.mjs';
import { readFeedback } from '../../src/virtual/jobs/kit.mjs';
import { createJobChecks } from '../../src/virtual/jobs/sql-checks.mjs';
import { evaluateSql, text } from '../../src/virtual/training/evaluate.mjs';
import { wasmEngine as engine } from './support/wasm-engine.mjs';

const extension = createJobChecks(engine);
const SEEDS = (process.env.JOB_SEEDS ?? '1,2,3,4,5,6').split(',');
const judge = (job, submission) => evaluateSql({ cases: job.cases, submission, engine, extension });
const starterOf = ({ starter: { editor } }) => Array.isArray(editor) ? text(editor) : Object.fromEntries(Object.entries(editor).map(([step, sql]) => [step, text(sql)]));
const brief = result => JSON.stringify(result.results.filter(item => !item.passed).map(({ caseId, reason, feedback }) => [caseId, reason, feedback]));

test('DB の業務テンプレートは30種で、どれも3種類以上の題材がある', () => {
  assert.equal(new Set(DB_TEMPLATES.map(item => item.key)).size, 30);
  for (const item of DB_TEMPLATES) {
    assert.ok(item.variants >= 3, item.key);
    assert.equal(new Set(Array.from({ length: 40 }, (_, seed) => item.generate(seed).task.variant)).size, item.variants, item.key);
  }
});

for (const template of DB_TEMPLATES) {
  test(`${template.key} ${template.title}: 模範解答と別解は合格し、初期状態とよくある誤りは合格しない`, () => {
    for (const seed of SEEDS) {
      const job = template.generate(seed);
      const label = `${template.key}@${seed}`;
      assert.deepEqual(job, template.generate(seed), '同じシードなら同じ業務');
      assert.deepEqual(JSON.parse(JSON.stringify(job.task)), job.task);
      for (const [n, good] of [job.solution.answer, ...job.solution.others].entries()) { const result = judge(job, good); assert.equal(result.status, 'passed', `${label} 解答${n} ${brief(result)}`); }
      assert.equal(judge(job, starterOf(job.task)).status, 'pending', `${label} 初期状態`);
      assert.equal(judge(job, '').status, 'pending', `${label} 空の提出`);
      assert.ok(job.solution.mistakes.length >= 2, label);
      for (const [n, bad] of job.solution.mistakes.entries()) {
        assert.ok(![job.solution.answer, ...job.solution.others].includes(bad), `${label} 誤答${n} が解答と同じ`);
        const result = judge(job, bad);
        assert.equal(result.status, 'pending', `${label} 誤答${n}`);
        for (const item of result.results.filter(one => !one.passed)) assert.ok(Object.values(readFeedback(item.feedback)).every(Boolean), `${label} ${item.feedback}`);
      }
    }
  });
}
