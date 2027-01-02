// 正式な教材カタログ（docs/CATALOG.md）を、ゲームと同じ教材データから作る。使い方: node tools/catalog.mjs
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { buildCatalog } from '../test/support/catalog.mjs';
import { withOrders } from '../src/core/continuous.mjs';
import { createGame, missingPrerequisites } from '../src/core/game.mjs';
import { stageOf } from '../src/core/practical-curriculum.mjs';

const ROLES = { programmer: 'プログラマー', 'network-engineer': 'ネットワーク', 'database-engineer': 'データベース' };
// 実操作: 自分で書いたもの・変えた構成を、動かして評価する。選択式: 選んだ案を、実際の DB などで動かして評価する。簡易: 規則を選ぶだけで、実物を動かさない。
function kind(task, pack) {
  if (pack.code.has(task.id)) return ['実操作', 'エディター・Git・端末', 'プログラムと履歴', '公開と非公開の入力で実行'];
  if (pack.forms.has(task.id)) return ['選択式', '報告書', '報告書', '項目ごとの条件'];
  if (pack.workspace.has(task.id)) return ['実操作', '端末・ファイル・Git', '仮想環境の状態', '仮想環境の最終状態'];
  if (pack.networkJobs.has(task.id)) return ['実操作（構成は JSON で編集）', 'ネットワーク管理', 'ネットワーク構成', '論理シミュレーターで疎通と遮断を確認'];
  if (pack.sqlWork.has(task.id)) return ['実操作', 'SQL 管理', 'SQL', '別のデータで実行した結果'];
  if (pack.sql.has(task.id)) return ['選択式', 'SQL 管理', 'SQL', '別のデータで実行した結果'];
  return ['簡易', '作業領域', '規則の選択', '規則を入力に当てはめた結果'];
}
export async function catalogText() {
  const catalog = await buildCatalog();
  const pack = catalog.practical;
  const state = createGame({ mode: 'player', pack: catalog });
  // 継続業務は、番号 1 の業務で代表する。前の版の継続業務は、前のセーブでだけ使うので載せない。
  const orders = pack.continuous.templates.map(({ id }) => pack.continuous.find(id, 1));
  const all = withOrders(pack, orders);
  const rows = all.tasks.filter(task => !/^TR-|-NEXT-|^GEN-/.test(task.id)).map(task => ({ ...task, id: task.continuous ?? task.id, key: task.id })).map(({ key, ...task }) => {
    const [status, tool, product, check] = kind({ id: key }, all);
    const from = missingPrerequisites(state, task).filter(id => !id.startsWith('TR-'));
    return { id: task.id, state: status, cells: [task.id, task.title, ROLES[task.role] ?? '共通', task.phase === 'common' ? '共通研修' : task.phase === 'specialty' ? '専門研修' : stageOf(task.id) ?? (task.projectId ? '連携' : '継続'),
      task.continuous ? '基本業務 15 件' : from.join('、') || '—', tool, product, check, pack.practice.has(task.id) ? '実演あり' : all.study.has(key) ? '導入あり' : 'ヒントのみ', status] };
  });
  const count = (pattern, state) => rows.filter(row => pattern.test(row.id) && row.state.startsWith(state)).length;
  const line = (name, pattern, all) => `| ${name} | ${all} | ${count(pattern, '実操作')} | ${count(pattern, '選択式')} | ${count(pattern, '簡易')} | ${Math.max(0, all - rows.filter(row => pattern.test(row.id)).length)} |`;
  return `# 教材カタログ

このファイルは \`node tools/catalog.mjs\` で作る。手で直さない。中身がゲームと違うと、テスト（test/catalog.test.mjs）が失敗する。

- **実操作**: 自分で書いたプログラムや、変えた構成を動かして評価する
- **選択式**: 用意した案や項目から選ぶ。選んだ SQL は、実際に DB で動かす
- **簡易**: 規則を選ぶだけで、実物は動かさない。完成した業務には数えない

| 範囲 | 予定 | 実操作 | 選択式 | 簡易 | 未収録 |
| --- | --- | --- | --- | --- | --- |
${[['共通研修 CT-01〜10', /^CT-\d\d$/, 10], ['部門別・専門研修', /-(D|S)01$/, 6], ['プログラマー PG-01〜15', /^PG-\d\d$/, 15], ['ネットワーク NE-01〜15', /^NE-\d\d$/, 15], ['データベース DBE-01〜15', /^DBE-\d\d$/, 15], ['職種間連携（3件×3職種）', /^PJ-/, 9], ['継続業務 CONT-PG', /^CONT-PG-\d\d$/, 15], ['継続業務 CONT-DBE', /^CONT-DBE-\d\d$/, 15], ['継続業務 CONT-NE', /^CONT-NE-\d\d$/, 15]].map(row => line(...row)).join('\n')}

教材はすべて暫定版。正式な Gemini 教材は届いていない（[不足一覧](CURRICULUM.md)）。保存データは、下のすべての業務で、途中の作業、研修の進み、提出物、レビュー結果を引き継ぐ。

| ID | 業務 | 職種 | 段階 | 前提 | 道具 | 成果物 | 評価 | 指導 | 状態 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
${rows.map(row => `| ${row.cells.map(cell => String(cell).replaceAll('|', '/')).join(' | ')} |`).join('\n')}
`;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await writeFile(new URL('../docs/CATALOG.md', import.meta.url), await catalogText());
