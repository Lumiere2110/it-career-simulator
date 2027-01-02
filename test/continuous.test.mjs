// 継続業務 45 件。どのシードでも解けること、誤りが通らないこと、同じシードなら同じ業務になること、保存と再挑戦を確かめる。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DB_ORDERS } from '../src/content/continuous-db.mjs';
import { PG_TEMPLATES } from '../src/content/continuous-pg.mjs';
import { createContinuous, MAX_ORDERS } from '../src/core/continuous.mjs';
import { checkParam, drawParams, oneOf, range } from '../src/core/continuous-params.mjs';
import { canTakeOrders, createGame, curriculumFor, dispatch, restore, scopedTasks, serialize } from '../src/core/game.mjs';
import { createRandom } from '../src/virtual/jobs/kit.mjs';
import { buildCatalog } from './support/catalog.mjs';
import { wasmEngine } from './virtual/support/wasm-engine.mjs';

const catalog = await buildCatalog();
const { continuous } = catalog.practical;
const plain = item => JSON.stringify([item.task, item.study, item.code?.spec, item.sql?.setup]);

test('45 件が、職種ごとに 15 件ずつある。同じ生成器を2つの業務で使わない', () => {
  assert.equal(continuous.templates.length, 45);
  for (const [role, name] of [['programmer', 'PG'], ['database-engineer', 'DBE'], ['network-engineer', 'NE']]) {
    assert.deepEqual(continuous.templates.filter(item => item.role === role).map(item => item.id), Array.from({ length: 15 }, (_, i) => `CONT-${name}-${String(i + 1).padStart(2, '0')}`));
  }
  const keys = DB_ORDERS.flatMap(item => item.keys);
  assert.equal(new Set(keys).size, keys.length);
});

test('条件は、範囲と選択肢を書き分ける。あいまいな書き方と、範囲の外の値は断る', () => {
  assert.throws(() => range(5, 1));
  assert.throws(() => range(1, 10, 4));
  assert.throws(() => oneOf(1, 1));
  assert.throws(() => oneOf(1, '2'));
  assert.throws(() => checkParam([1, 5], 3));
  assert.deepEqual([1, 3, 4, 5, 9].map(value => checkParam(range(1, 5, 2), value)), [true, true, false, true, false]);
  assert.deepEqual([1, 3, 5].map(value => checkParam(oneOf(1, 5), value)), [true, false, true]);
  for (const { id, params } of PG_TEMPLATES) for (let seed = 1; seed <= 30; seed += 1) {
    for (const [name, value] of Object.entries(drawParams(params, createRandom(`${id}:${seed}`)))) assert.ok(checkParam(params[name], value), `${id} ${name} ${value}`);
  }
});

for (const [name, seeds] of [['PG', 12], ['DBE', 4], ['NE', 12]]) test(`CONT-${name}: 複数のシードで、正解は合格し、最初の状態と誤りは不合格になる`, () => {
  for (const { id } of continuous.templates.filter(item => item.id.startsWith(`CONT-${name}-`))) {
    const seen = new Set();
    for (let i = 1; i <= seeds; i += 1) {
      const order = continuous.find(id, i * 701);
      assert.ok(order, `${id} ${i * 701}`);
      assert.deepEqual(continuous.check(order), [], `${id} ${JSON.stringify(order)}`);
      const { task, code, sql } = continuous.build(order);
      seen.add(JSON.stringify([task.instructions, task.starter, code?.spec.starter, sql?.setup]));
    }
    assert.ok(seen.size >= Math.min(seeds, 4) - 1, `${id} は、シードを変えても内容が変わらない`);
  }
});

test('同じ番号なら、作り直しても同じ業務になる', () => {
  const again = createContinuous(wasmEngine);
  for (const { id } of continuous.templates) {
    const order = continuous.find(id, 4321);
    assert.deepEqual(again.find(id, 4321), order);
    assert.equal(plain(again.build(order)), plain(continuous.build(order)), id);
  }
  assert.equal(continuous.find('CONT-PG-01', 0), null);
  assert.equal(continuous.find('CONT-XX-01', 1), null);
});

// 基本業務を全部終えた状態
function professional(role) {
  const state = { ...createGame({ mode: 'player', pack: catalog }), phase: 'work', role };
  const pack = curriculumFor(state, catalog);
  for (const task of scopedTasks(state, pack)) if (/^(PG|NE|DBE)-\d\d$/.test(task.id)) {
    const workspace = pack.workspace.get(task.id);
    state.attempts[task.id] = { status: 'approved', workspace: task.starter, guidance: 0, dialogue: [], snapshots: [], submissions: 1, report: { passed: true }, ...(workspace && { virtualState: workspace.create() }) };
  }
  return restore(serialize(state), catalog);
}
const session = first => {
  let state = first;
  const act = (type, extra = {}) => { const result = dispatch(state, { type, expectedRevision: state.revision, ...extra }, curriculumFor(state, catalog)); state = result.state; return result; };
  return { act, get state() { return state; }, reload() { state = restore(serialize(state), catalog); } };
};

test('基本業務が残っている間と、ほかの職種の業務は、受けられない', () => {
  const state = professional('programmer');
  assert.equal(canTakeOrders(state, curriculumFor(state, catalog)), true);
  assert.equal(session(state).act('takeOrder', { template: 'CONT-DBE-01', seed: 1 }).code, 'ORDER_LOCKED');
  state.attempts['PG-15'].status = 'revision';
  assert.equal(session(state).act('takeOrder', { template: 'CONT-PG-01', seed: 1 }).code, 'ORDER_LOCKED');
  assert.ok(!scopedTasks(state, catalog).some(task => /NEXT|^GEN/.test(task.id)), '前の版の継続業務が出ている');
});

for (const [role, template] of [['programmer', 'CONT-PG-11'], ['database-engineer', 'CONT-DBE-10'], ['network-engineer', 'CONT-NE-10']]) {
  test(`${template}: 受注、差し戻し、保存と復元、リセット、再提出、承認、片付けができる`, () => {
    const game = session(professional(role));
    const { taskId } = game.act('takeOrder', { template, seed: 88 }).data;
    assert.equal(game.act('takeOrder', { template, seed: 88 }).code, 'ORDER_ALREADY_TAKEN');
    assert.equal(game.act('start', { taskId }).code, 'OK');
    const { right, wrong } = continuous.answers(game.state.orders[0]);
    const pack = () => curriculumFor(game.state, catalog);
    const write = text => {
      const code = pack().code.get(taskId);
      if (!code) return game.act('edit', { taskId, text });
      game.act('writeVirtualFile', { taskId, path: code.app.path, text });
      return game.act('command', { taskId, line: 'git commit -am "修正"' });
    };
    const attempt = () => game.state.attempts[taskId];
    const first = JSON.stringify([attempt().workspace, attempt().virtualState]);
    assert.equal(write(wrong.at(-1)).code, 'OK');
    game.reload();
    game.act('submit', { taskId }); game.act('review', { taskId });
    assert.equal(attempt().status, 'revision');
    assert.ok(attempt().report.comments.length || attempt().report.cases.length);
    game.reload();
    assert.equal(game.act('reset', { taskId }).code, 'OK');
    assert.equal(JSON.stringify([attempt().workspace, attempt().virtualState]), first);
    assert.equal(write(right.at(-1)).code, 'OK');
    game.act('submit', { taskId }); game.act('review', { taskId });
    assert.equal(attempt().status, 'approved', JSON.stringify(attempt().report));
    game.reload();
    assert.equal(game.act('closeOrder', { taskId }).code, 'OK');
    assert.ok(!game.state.orders.length && !attempt() && !game.state.artifacts.some(item => item.taskId === taskId));
    game.reload();
    assert.equal(game.act('takeOrder', { template, seed: 88 }).data.taskId, taskId, '片付けた後も、同じ番号でもう一度受けられる');
  });
}

test('受けられる数には上限があり、壊れた受注の記録は読み込まない', () => {
  const game = session(professional('network-engineer'));
  for (let seed = 1; seed <= MAX_ORDERS; seed += 1) assert.equal(game.act('takeOrder', { template: 'CONT-NE-01', seed }).code, 'OK');
  assert.equal(game.act('takeOrder', { template: 'CONT-NE-01', seed: 999 }).code, 'ORDER_LIMIT');
  game.reload();
  const broken = change => { const save = JSON.parse(serialize(game.state)); change(save.state.orders); return () => restore(JSON.stringify(save), catalog); };
  for (const change of [orders => { orders[0].seed = 1.5; }, orders => { orders[0].template = 'CONT-PG-01'; }, orders => { orders[0].branch = 99; }, orders => { orders[1] = orders[0]; }, orders => { orders[0].more = 1; }, orders => { orders[0] = null; }]) assert.throws(broken(change), /INVALID_SAVE/);
});
