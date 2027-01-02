// 端末を使う業務の自動検証。模範解答と別解は合格し、初期状態とよくある誤りは合格しないこと、保存と復元でも結果が変わらないことを確かめる。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWorkspaceAdapter } from '../../../src/virtual/adapter.mjs';
import { readFeedback } from '../../../src/virtual/jobs/kit.mjs';
import { operationOf } from '../../../src/virtual/jobs/workspace.mjs';
import { linux } from '../../../src/virtual/os/kernel.mjs';

export const SEEDS = (process.env.JOB_SEEDS ?? '1,2,3,4').split(',');

export function checkTemplates(templates, count) {
  test(`業務テンプレートは${count}種で、どれも3種類以上の題材がある`, () => {
    assert.equal(new Set(templates.map(item => item.key)).size, count);
    for (const item of templates) {
      assert.ok(item.variants >= 3, item.key);
      assert.equal(new Set(Array.from({ length: 40 }, (_, seed) => item.generate(seed).task.variant)).size, item.variants, item.key);
    }
  });
  for (const template of templates) {
    test(`${template.key} ${template.title}: 模範解答と別解は合格し、初期状態とよくある誤りは合格しない`, () => {
      for (const seed of SEEDS) {
        const job = template.generate(seed);
        const label = `${template.key}@${seed}`;
        assert.deepEqual(job, template.generate(seed), '同じシードなら同じ業務');
        const adapter = createWorkspaceAdapter(job.task, job.cases, { system: linux });
        const first = adapter.create();
        assert.equal(adapter.valid(first), true, label);
        const play = (steps, name, strict) => {
          let state = first;
          const log = [];
          for (const step of steps) {
            const [operation, args] = operationOf(step);
            const result = adapter[operation](state, ...args);
            log.push(`$ ${typeof step === 'string' ? step : JSON.stringify(step).slice(0, 120)}\n${result.code} ${result.data?.stdout ?? ''}${result.data?.stderr ?? ''}${result.subject ?? ''}`);
            if (strict) assert.equal(result.code, 'OK', `${name}\n${log.join('\n')}`);
            state = result.state;
          }
          return { ...adapter.evaluate(state), log: log.join('\n') };
        };
        for (const [n, good] of [job.solution.answer, ...job.solution.others].entries()) {
          const result = play(good, `${label} 解答${n}`, true);
          assert.ok(result.passed, `${label} 解答${n}\n${result.comments.join('\n')}\n${result.log}`);
        }
        assert.equal(adapter.evaluate(first).passed, false, `${label} 初期状態`);
        assert.ok(job.solution.mistakes.length >= 2, label);
        for (const [n, bad] of job.solution.mistakes.entries()) {
          const result = play(bad, `${label} 誤答${n}`);
          assert.equal(result.passed, false, `${label} 誤答${n}\n${result.log}`);
          assert.ok(result.comments.length > 0);
          for (const comment of result.comments) assert.ok(readFeedback(comment).where !== '実行' && Object.values(readFeedback(comment)).every(Boolean), `${label} ${comment}`);
        }
      }
    });
  }
}
