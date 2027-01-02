// 実装から作れる資料を書き出す。   node src/virtual/tools/docs/build.mjs
// 書き出した内容が実装と合っているかは、test/virtual/docs.test.mjs が確かめる。
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { FEATURES } from '../../db/features.mjs';
import { listJobs } from '../../jobs/index.mjs';
import { DIFFERENCES, MANUAL } from '../../os/manual.mjs';
import { DEFINITIONS } from '../../projects/index.mjs';

const NOTE = '<!-- tools/docs/build.mjs が作ります。直接は編集しないでください。 -->\n';
const cell = text => String(text ?? '').replaceAll('|', '\\|').replaceAll('\n', ' ');
const code = text => text.includes('|') ? '<code>' + text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('|', '&#124;') + '</code>' : '`' + text + '`';
const table = (head, rows) => `| ${head.join(' | ')} |\n|${' --- |'.repeat(head.length)}\n${rows.map(row => `| ${row.join(' | ')} |`).join('\n')}\n`;
const SUPPORT = { native: '実際に動く', tool: '独自の道具で提供', simulated: '模擬', refused: '使えない（実行を断る）' };
const KINDS = { sql: 'SQL', workspace: '端末', records: '書類' };

export const documents = () => ({
  'commands.md': `${NOTE}# 対応コマンド一覧

仮想 Linux で使える ${Object.keys(MANUAL).length} 個のコマンド。\`man コマンド\` でも同じ内容を読める。表にないオプションは、無視せずエラーにする。Git のサブコマンドは [Git 対応機能一覧](git-features.md) にある。

${table(['コマンド', '内容', '使い方', 'オプション・補足', '実際の Linux との違い'], Object.entries(MANUAL).map(([name, [summary, usage, extra]]) => [code(name), cell(summary), code(usage), cell(extra), cell(DIFFERENCES[name])]))}`,

  'database-features.md': `${NOTE}# データベース機能一覧

中身は SQLite。「実際に動く」は、テストで例を実行して確かめている。「模擬」は、考え方を学ぶための再現で、実際のデータベースの動きではない。

${table(['機能', '扱い', '補足'], FEATURES.map(({ name, support, note }) => [cell(name), SUPPORT[support], cell(note)]))}`,

  'job-catalog.md': `${NOTE}# 追加実務と長期プロジェクトの一覧

ID はすべて暫定。正式な業務 ID、職種、解放の順番は Codex が決める。

## 追加実務（${listJobs().length} 種）

1種類が1つの生成テンプレートで、シードを変えると題材とデータが変わる。シード 1 の版を、固定の追加実務として使える。

${table(['ID', '業務', '扱う技術', '題材の数'], listJobs().map(({ key, title, topic, variants }) => [key, cell(title), cell(topic), variants ?? '-']))}
## 長期プロジェクト（${DEFINITIONS.length} 件、${DEFINITIONS.reduce((sum, item) => sum + item.steps.length, 0)} 工程）

${DEFINITIONS.map(({ key, title, summary, steps }) => `### ${key} ${title}\n\n${summary}\n\n${table(['工程', '内容', '形式', '受け取る成果物', '渡す成果物'], steps.map(step => [step.key, cell(step.title), KINDS[step.kind], step.needs.join('、') || '-', step.gives]))}`).join('\n')}`,
});

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const [name, text] of Object.entries(documents())) writeFileSync(new URL(`../../docs/${name}`, import.meta.url), text);
}
