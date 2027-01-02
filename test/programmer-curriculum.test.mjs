import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { addProgrammerRevision, addTrialCurriculum } from '../src/core/trial-curriculum.mjs';
import { addNetworkCareer } from '../src/core/network-career.mjs';
import { createIntegratedPack, integratedIds } from '../src/core/virtual-pack.mjs';
import { dbeIds } from '../src/core/dbe-plans.mjs';
import { available, checkWorkspace, createGame, curriculumFor, dispatch, restore, scopedTasks, serialize } from '../src/core/game.mjs';
import { evaluateWorkspace } from '../src/programmer/evaluate.mjs';
import { wasmEngine } from './virtual/support/wasm-engine.mjs';

const load = async name => JSON.parse(await readFile(new URL('../' + name, import.meta.url), 'utf8'));
const records = new Map(await Promise.all([...integratedIds, ...dbeIds].map(async id => [id, {
  task: await load('src/virtual/training/tasks/' + id + '.json'),
  cases: await load('src/virtual/training/cases/' + id + '.json'),
}])));
const previous = addTrialCurriculum(addNetworkCareer(createIntegratedPack(await load('fixtures/foundation-pack.json'),
  await load('fixtures/terminal-lessons.json'), await load('fixtures/network-lessons.json'), records, wasmEngine,
  { dbeEngine: wasmEngine, variants: await load('fixtures/dbe-variants.json') })), await load('fixtures/trial-lessons.json'), wasmEngine);
const lessons = await load('fixtures/programmer-curriculum.json');
const catalog = addProgrammerRevision(previous, lessons);
const titles = ['開発環境構築', '料金計算', '単体テスト', '商品検索REST API', 'CSVバリデーション', 'SQLインジェクション修正', '日付処理バグ修正',
  'Gitコンフリクト解消', 'API再試行・べき等性', 'N+1問題', '在庫更新の競合', 'JWT認証・認可', 'リファクタリング', 'メモリ不足障害', 'キャッシュ改善'];
const ids = titles.map((_, index) => 'PG-' + String(index + 1).padStart(2, '0'));
const rule = operation => JSON.stringify({ kind: 'career-rule', operation });
const kept = {
  'PG-02': '{"kind":"fee","ratePercent":10,"rounding":"floor"}',
  'PG-04': '{"kind":"search","match":"contains","emptyQuery":"bad_request"}',
  'PG-06': '{"kind":"parameterized_lookup","statement":"findUserByName","bind":"input.name"}',
};

test('each revised lesson accepts one operation, and explains what every faulty one misses', () => {
  for (const { id, cases, allowedOperations: [right, ...wrong], instructions, ...task } of lessons) {
    const evaluate = operation => evaluateWorkspace({ ...task, allowedOperations: [right, ...wrong] }, rule(operation), cases);
    assert.deepEqual(evaluate(right), { passed: true, code: 'EVALUATED', cases: [{ id: 'case-1', passed: true }], hiddenFailures: 0 }, id);
    assert.ok(wrong.length >= 2, id);
    for (const operation of wrong) {
      const report = evaluate(operation);
      assert.equal(report.code, 'EVALUATED', id + ' ' + operation);
      assert.equal(report.passed, false, id + ' ' + operation);
      assert.ok(report.comments?.length, id + ' ' + operation);
    }
    // The public case alone must not give the answer away.
    assert.ok(wrong.some(operation => evaluate(operation).cases[0].passed), id);
    for (const operation of [right, ...wrong]) assert.ok(instructions.includes('・' + operation + ' … '), id + ' ' + operation);
    assert.equal(evaluate('').code, 'INVALID_RULE', id);
    assert.equal(evaluate('constructor').code, 'INVALID_RULE', id);
  }
});

test('a new programmer works through the revised PG-01 to PG-15 in order, across saves', () => {
  let state = createGame({ mode: 'player', pack: catalog });
  assert.equal(state.programmerCurriculum, 2);
  state.phase = 'work';
  state.role = 'programmer';
  const pack = curriculumFor(state, catalog);
  assert.deepEqual(scopedTasks(state, pack).filter(task => ids.includes(task.id)).sort((a, b) => a.id < b.id ? -1 : 1).map(task => task.title), titles);
  const act = (type, extra, code = 'OK') => {
    const result = dispatch(state, { type, ...extra, expectedRevision: state.revision }, pack);
    assert.equal(result.code, code);
    state = restore(serialize(result.state), catalog);
  };
  for (const [index, taskId] of ids.entries()) {
    const task = pack.tasks.find(item => item.id === taskId);
    assert.equal(available(state, task, pack), true, taskId);
    if (ids[index + 1]) act('start', { taskId: ids[index + 1] }, 'TASK_LOCKED');
    act('start', { taskId });
    act('submit', { taskId });
    act('review', { taskId });
    assert.equal(state.attempts[taskId].status, 'revision');
    if (task.allowedOperations) {
      act('edit', { taskId, text: rule(task.allowedOperations[1]) });
      assert.equal(checkWorkspace(task, state.attempts[taskId], pack).passed, false);
    }
    act('edit', { taskId, text: kept[taskId] ?? rule(task.allowedOperations[0]) });
    act('submit', { taskId });
    act('review', { taskId });
    assert.equal(state.attempts[taskId].status, 'approved', taskId);
  }
});

test('a save from before the revision keeps its lessons, work in progress and submissions', () => {
  let old = createGame({ mode: 'player', pack: previous });
  old.phase = 'work';
  old.role = 'programmer';
  assert.equal(old.programmerCurriculum, undefined);
  for (const action of [{ type: 'start' }, { type: 'edit', text: rule('validate-quantity') }, { type: 'submit' }]) {
    const result = dispatch(old, { ...action, taskId: 'PG-01', expectedRevision: old.revision }, previous);
    assert.equal(result.code, 'OK');
    old = result.state;
  }
  const loaded = restore(serialize(old), catalog);
  assert.deepEqual(loaded, old);
  const pack = curriculumFor(loaded, catalog);
  assert.equal(pack.tasks.find(task => task.id === 'PG-01').title, '注文数量の入力検証');
  const reviewed = dispatch(loaded, { type: 'review', taskId: 'PG-01', expectedRevision: loaded.revision }, pack);
  assert.equal(reviewed.state.attempts['PG-01'].status, 'approved');
  assert.equal(restore(serialize(reviewed.state), catalog).programmerCurriculum, undefined);
});

test('a broken curriculum marker, or a game without the revision, is refused', () => {
  const state = createGame({ mode: 'player', pack: catalog });
  assert.throws(() => restore(serialize(state), previous), /INVALID_SAVE/);
  for (const programmerCurriculum of [1, '2', null]) assert.throws(() => restore(serialize({ ...state, programmerCurriculum }), catalog), /INVALID_SAVE/);
});
