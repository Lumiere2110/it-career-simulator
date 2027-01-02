import assert from 'node:assert/strict';
import { test } from 'node:test';
import { operationOf } from '../../src/virtual/jobs/workspace.mjs';
import { readFeedback } from '../../src/virtual/jobs/kit.mjs';
import { linux } from '../../src/virtual/os/kernel.mjs';
import { DEFINITIONS } from '../../src/virtual/projects/index.mjs';
import { createProjects } from '../../src/virtual/projects/kit.mjs';
import { wasmEngine as engine } from './support/wasm-engine.mjs';

const projects = createProjects(DEFINITIONS, { engine, system: linux });
const SEEDS = (process.env.JOB_SEEDS ?? '1,2').split(',');

// 端末と書類の工程は、操作の並びを保存データにする。
function submissionOf(job, steps, strict, label) {
  if (job.kind === 'sql') return steps;
  const adapter = projects.adapterFor(job);
  let state = adapter.create();
  const log = [];
  for (const step of steps) {
    const [name, args] = job.kind === 'records' ? ['act', [step]] : operationOf(step);
    const result = adapter[name](state, ...args);
    log.push(`$ ${JSON.stringify(step).slice(0, 160)}\n${result.code} ${result.data?.stdout ?? ''}${result.data?.stderr ?? ''}${result.subject ?? ''}`);
    if (strict) assert.equal(result.code, 'OK', `${label}\n${log.join('\n')}`);
    state = result.state;
  }
  submissionOf.log = log.join('\n');
  return state;
}

for (const project of projects.list()) {
  test(`${project.key} ${project.title}: 前の工程の成果物を使って、最後まで進められる`, () => {
    assert.ok(project.steps.length >= 4);
    for (const seed of SEEDS) {
      // 2周する。1周目は模範解答、2周目は別解を引き継ぐ。
      for (const route of [0, 1]) {
        const artifacts = projects.npcArtifacts(project.key, seed);
        assert.ok(artifacts.every(item => item.producer === 'npc' && JSON.parse(item.data).projectId === project.key));
        for (const step of project.steps) {
          const label = `${project.key}-${step.key}@${seed} 経路${route}`;
          const opened = projects.open(project.key, step.key, artifacts, seed);
          assert.equal(opened.code, 'OK', `${label} ${opened.subject}`);
          const job = opened.data;
          assert.deepEqual(job, projects.open(project.key, step.key, artifacts, seed).data, '同じ材料なら同じ業務');
          const { answer, others, mistakes } = job.solution;
          const deliver = (steps, strict, name) => projects.deliver(project.key, step.key, artifacts, submissionOf(job, steps, strict, `${label} ${name}`), seed);
          if (route === 0) {
            for (const need of step.needs) assert.equal(projects.open(project.key, step.key, artifacts.filter(item => item.id !== need), seed).code, 'MISSING_ARTIFACT', label);
            assert.equal(deliver(job.kind === 'sql' ? '' : [], true, '初期状態').data.report.passed, false, `${label} 初期状態`);
            assert.ok(mistakes.length >= 2, label);
            for (const [n, bad] of mistakes.entries()) {
              assert.notDeepEqual(bad, answer, `${label} 誤答${n}`);
              const { data } = deliver(bad, false, `誤答${n}`);
              assert.equal(data.report.passed, false, `${label} 誤答${n}`);
              assert.equal(data.artifact, null);
              for (const comment of data.report.comments) assert.ok(Object.values(readFeedback(comment)).every(Boolean), `${label} ${comment}`);
            }
          }
          const { code, data } = deliver(route ? others.at(-1) ?? answer : answer, true, '解答');
          assert.equal(code, 'OK', `${label} ${code}`);
          assert.equal(data.report.passed, true, `${label}\n${data.report.comments.join('\n')}\n${job.kind === 'sql' ? '' : submissionOf.log}`);
          assert.equal(data.artifact.id, step.gives);
          artifacts.push(JSON.parse(JSON.stringify(data.artifact)));
        }
      }
    }
  });
}

test('壊れた成果物、ほかの案件の成果物では、工程を始められない', () => {
  const [npc] = projects.npcArtifacts('LP-01', 1);
  const open = data => projects.open('LP-01', 'load', [npc, { id: 'LP-01-design', data }], 1).code;
  assert.equal(open('{'), 'BROKEN_ARTIFACT');
  assert.equal(open(JSON.stringify({ projectId: 'LP-02', sql: 'SELECT 1' })), 'BROKEN_ARTIFACT');
  assert.equal(open(JSON.stringify({ projectId: 'LP-01', sql: 'CREATE TABLE' })), 'BROKEN_ARTIFACT');
  assert.equal(open(JSON.stringify({ projectId: 'LP-01', sql: 'x'.repeat(70000) })), 'BROKEN_ARTIFACT');
  assert.equal(projects.open('LP-01', 'nothing', [], 1).code, 'NOT_FOUND');
  assert.equal(projects.open('LP-01', 'design', [npc], '../x').code, 'NOT_FOUND');
  assert.equal(projects.deliver('LP-01', 'design', [npc], { sql: 1 }, 1).code, 'INVALID_ARGUMENT');
});
