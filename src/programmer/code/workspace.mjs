// コードを仮想のリポジトリに置く業務。ファイル、端末、Git は、ほかの研修と同じ仮想環境を使う。
// 提出の前に、コードのテストと、コミットを済ませたかを確かめる。
import { createWorkspaceAdapter } from '../../virtual/adapter.mjs';
import { describeError, evaluateCode } from './run.mjs';

const ROOT = '/work/app';
export const codePath = spec => `${ROOT}/src/${spec.file}`;
const UNSAVED = 'コミットしていない変更があります。「変更を記録」か、git add と git commit で、履歴に残してから提出してください。';

export function repositoryOf(spec) {
  const readme = `${ROOT}/README.md`;
  const path = codePath(spec);
  if (!spec.repository) return { scenarioVersion: 1, workspace: { cwd: ROOT, files: { [readme]: `# ${spec.title}\n\n${spec.instructions}\n`, [path]: spec.starter } } };
  const files = { [readme]: `# ${spec.title}\n\n${spec.instructions}\n`, [path]: spec.starter, ...Object.fromEntries(Object.entries(spec.files ?? {}).map(([name, text]) => [`${ROOT}/${name}`, text])) };
  const git = spec.conflict ? {
    commits: [
      { key: 'base', author: '佐藤', message: '最初の版', files: { ...files, [path]: spec.conflict.base } },
      { key: 'theirs', parents: ['base'], author: '青木', message: spec.conflict.theirsMessage, files: { ...files, [path]: spec.conflict.theirs } },
      { key: 'ours', parents: ['base'], author: 'あなた', message: spec.conflict.oursMessage, files },
    ],
    branches: { main: 'theirs', [spec.branch]: 'ours' }, head: spec.branch, remote: { main: 'theirs' }, tracking: { main: 'theirs' },
  } : { commits: [{ key: 'base', author: '佐藤', message: '業務を始める前の版', files }], branches: { main: 'base', [spec.branch]: 'base' }, head: spec.branch, remote: { main: 'base' }, tracking: { main: 'base' } };
  return { scenarioVersion: 1, workspace: { cwd: ROOT, git: { root: ROOT, ...git, protected: ['main'] } } };
}

function testReport(report) {
  const lines = report.details.map(item => `${item.passed ? '✓' : '✗'} ${item.id}${item.passed ? '' : item.error ? `  ${describeError(item.error)}` : `  ${item.actual !== undefined && !item.right ? `期待 ${item.expected} / 実際 ${item.actual}` : item.feedback}`}`);
  if (!report.details.length) lines.push(...report.comments);
  return [...lines, '', `合格 ${report.details.filter(item => item.passed).length} / ${report.details.length}（公開テスト）`].join('\n');
}

export function createCodeWorkspace(spec) {
  const conditions = !spec.repository ? [{ id: 'kept', kind: 'file_exists', path: codePath(spec) }] : [{ id: 'clean', kind: 'work_tree_clean' }, { id: 'settled', kind: 'git_settled' },
    ...(spec.conflict ? [{ id: 'merged', kind: 'history_is', branch: spec.branch, includes: [spec.conflict.theirsMessage, spec.conflict.oursMessage] }] : [])];
  const adapter = createWorkspaceAdapter({ id: spec.id, starter: repositoryOf(spec) }, {
    condition: { id: 'repository', kind: 'all', conditions },
    feedback: { kept: 'プログラムのファイルがありません。「初期化」で戻せます。', clean: UNSAVED, settled: 'マージが途中です。競合を直して git add し、git commit で終えてください。',
      merged: `main の変更（${spec.conflict?.theirsMessage}）が、まだ取り込まれていません。git merge main を実行し、競合を直してください。` },
  });
  const path = codePath(spec);
  const sourceOf = state => { const result = adapter.readFile(state, path); return result.code === 'OK' ? result.data.text : null; };
  return {
    ...adapter, path, source: sourceOf,
    test: state => { const source = sourceOf(state); return source === null ? null : evaluateCode(spec, source, true); },
    command(state, line) {
      if (!/^\s*(?:npm\s+(?:run\s+)?test|node\s+--test)\s*$/.test(String(line))) return adapter.command(state, line);
      const source = sourceOf(state);
      if (source === null) return { code: 'OK', state, data: { stdout: '', stderr: `${path} がありません。\n`, exitCode: 1 } };
      const report = evaluateCode(spec, source, true);
      return { code: 'OK', state, data: { stdout: testReport(report) + '\n', stderr: '', exitCode: report.passed ? 0 : 1 } };
    },
    evaluate(state, publicOnly = false) {
      const source = sourceOf(state);
      if (source === null) return { passed: false, code: 'EVALUATED', cases: [], hiddenFailures: 0, comments: [`${path} がありません。git restore で戻してください。`] };
      const { details: _, ...report } = evaluateCode(spec, source, publicOnly);
      if (publicOnly) return report; // 提出の前の確認では、コミットの有無は見ない
      const repository = adapter.evaluate(state);
      return { ...report, passed: report.passed && repository.passed, comments: [...report.comments, ...repository.comments] };
    },
  };
}
