import test from 'node:test';
import assert from 'node:assert/strict';
import { load, toGuest } from '../src/programmer/code/interpreter.mjs';
import { CODE_LESSONS } from '../src/programmer/code/lessons.mjs';
import { evaluateCode, runCase } from '../src/programmer/code/run.mjs';
import { codePath, createCodeWorkspace } from '../src/programmer/code/workspace.mjs';
import { ANSWERS } from './support/code-answers.mjs';

for (const lesson of CODE_LESSONS) test(`${lesson.id}: 正解と別解は合格し、初期状態と誤答は不合格になる`, () => {
  assert.equal(evaluateCode(lesson, lesson.starter).passed, false);
  const { right, wrong } = ANSWERS[lesson.id];
  for (const source of right) { const report = evaluateCode(lesson, source); assert.ok(report.passed, `${source}\n${report.comments}`); }
  for (const source of wrong) { const report = evaluateCode(lesson, source); assert.ok(!report.passed, source); assert.ok(report.comments.length, source); }
});

test('実演で通るすべての行に説明があり、練習は初期状態で未完了', () => {
  for (const lesson of CODE_LESSONS) {
    const shown = load(lesson.demo.code, { trace: true }).call(lesson.demo.entry, toGuest(lesson.demo.input));
    assert.equal(shown.code, 'OK', lesson.id);
    assert.deepEqual([...new Set(shown.trace.map(item => item.line))].sort((a, b) => a - b), Object.keys(lesson.demo.notes).map(Number), lesson.id);
    for (const step of lesson.guided) assert.ok(step.cases.some(item => !runCase(step, step.starter, item).passed), lesson.id);
  }
});

test('リポジトリの業務は、コミットするまで提出が通らない', () => {
  for (const lesson of CODE_LESSONS.filter(item => item.repository)) {
    const app = createCodeWorkspace(lesson);
    const run = (state, line) => { const result = app.command(state, line); assert.equal(result.data?.exitCode, 0, `${lesson.id} ${line}: ${result.data?.stderr}`); return result.state; };
    let state = app.create();
    assert.ok(app.valid(state), lesson.id);
    if (lesson.conflict) { const merge = app.command(state, 'git merge main'); assert.notEqual(merge.data.exitCode, 0); state = merge.state; }
    state = app.writeFile(state, codePath(lesson), ANSWERS[lesson.id].right[0] + '\n').state;
    assert.equal(app.command(state, 'npm test').data.exitCode, 0, lesson.id);
    const early = app.evaluate(state);
    assert.ok(!early.passed && early.comments.length, lesson.id);
    state = run(state, 'git add .');
    state = run(state, "git commit -m '対応'");
    const report = app.evaluate(state);
    assert.ok(report.passed, `${lesson.id}: ${report.comments}`);
  }
});
