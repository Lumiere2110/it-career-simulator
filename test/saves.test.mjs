// 前の公開版（0.8.2）で作ったセーブを、読む、続ける、新しい教材へ移す、控えから戻す。test/fixtures/saves は、その版のプログラムで書き出したもの。
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkWorkspace, curriculumFor, dispatch, restore, scopedTasks, serialize } from '../src/core/game.mjs';
import { createRandom } from '../src/virtual/jobs/kit.mjs';
import { buildCatalog } from './support/catalog.mjs';

const catalog = await buildCatalog();
const folder = new URL('fixtures/saves/', import.meta.url);
const saves = readdirSync(folder).map(name => [name, readFileSync(new URL(name, folder), 'utf8')]);

for (const [name, json] of saves) {
  test(`${name}: 内容を変えずに読め、作業を続けられる`, () => {
    const state = restore(json, catalog);
    const before = JSON.parse(json).state;
    assert.deepEqual(state.attempts, before.attempts);
    assert.deepEqual([state.phase, state.role, state.artifacts], [before.phase, before.role, before.artifacts]);
    for (const task of scopedTasks(state, catalog)) if (['working', 'revision'].includes(state.attempts[task.id]?.status)) {
      assert.equal(dispatch(state, { type: 'hint', taskId: task.id, expectedRevision: state.revision }, curriculumFor(state, catalog)).code, 'OK', task.id);
    }
  });
  test(`${name}: 新しい教材に移すと、承認は残り、途中の業務はどれも提出まで進められる`, () => {
    const old = restore(json, catalog);
    const { code, state } = dispatch(old, { type: 'upgradeCurriculum', practical: catalog.practical, expectedRevision: old.revision }, curriculumFor(old, catalog));
    assert.equal(code, 'OK');
    const approved = from => Object.keys(from.attempts).filter(id => from.attempts[id].status === 'approved');
    assert.deepEqual(approved(state), approved(old));
    const next = restore(serialize(state), catalog);
    const pack = curriculumFor(next, catalog);
    for (const task of scopedTasks(next, pack)) {
      const attempt = next.attempts[task.id];
      if (!attempt) continue;
      const report = checkWorkspace(task, attempt, pack);
      assert.ok(!['INVALID_JSON', 'INVALID_TOPOLOGY'].includes(report.code), `${task.id} ${report.code}`);
    }
    // 移す前の控えは、そのまま読める
    assert.deepEqual(restore(json, catalog).attempts, JSON.parse(json).state.attempts);
  });
  test(`${name}: 途中で切れたり、値が変わったりしたセーブは、決まったエラーで断るか、正しく読む`, () => {
    const r = createRandom(name);
    const known = /^(INVALID_SAVE|PACK_MISMATCH|UNSUPPORTED_SAVE_VERSION)$/;
    const check = text => { let state; try { state = restore(text, catalog); } catch (error) { assert.match(error.message, known); return; } scopedTasks(state, catalog); serialize(state); };
    for (let i = 0; i < 40; i += 1) check(json.slice(0, r.int(0, json.length - 1)));
    for (let i = 0; i < 160; i += 1) {
      const save = JSON.parse(json);
      let [parent, key] = [save, 'state'];
      for (let depth = r.int(1, 5); depth > 0 && parent[key] && typeof parent[key] === 'object' && Object.keys(parent[key]).length; depth -= 1) { parent = parent[key]; key = r.pick(Object.keys(parent)); }
      if (r.chance(1, 4)) delete parent[key]; else parent[key] = r.pick([null, -1, 1.5, '', 'x', [], {}, true, 9_999_999_999]);
      check(JSON.stringify(save));
    }
  });
}
