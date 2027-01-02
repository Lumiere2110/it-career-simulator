// 画面の確認を分けて動かすための、途中からの保存データ。共通研修を全部承認された所から始める。
import { createGame, curriculumFor, restore, scopedTasks, serialize } from '../../../core/game.mjs';
import { buildCatalog } from '../../../../test/support/catalog.mjs';

// 調べる部分と、その始まり。start は最初から。
export const PARTS = ['start', 'database', 'programmer', 'network'];
export async function seed(part) {
  const catalog = await buildCatalog();
  const state = { ...createGame({ mode: 'player', pack: catalog }), phase: 'common' };
  const pack = curriculumFor(state, catalog);
  for (const task of scopedTasks(state, pack)) {
    const workspace = pack.workspace?.get(task.id);
    state.attempts[task.id] = { status: 'approved', workspace: task.starter, guidance: 0, dialogue: [], snapshots: [], submissions: 1, report: { passed: true }, ...(workspace && { virtualState: workspace.create() }) };
  }
  const save = serialize({ ...state, phase: part === 'database' ? 'common' : 'placement', goal: 'database-engineer' });
  restore(save, catalog);
  return save;
}
