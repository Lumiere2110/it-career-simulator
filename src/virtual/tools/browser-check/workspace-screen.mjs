// 端末、エディター、PR を使う研修の、確認専用の画面。ゲームの画面ではない。
import { createWorkspaceAdapter } from '../../adapter.mjs';
import { completeLine, createHistory } from '../../completion.mjs';
import { createLesson } from '../../training/lesson.mjs';
import { confirmed } from '../../training/primer.mjs';
import { add, drive, field } from './screen.mjs';

// 練習と本番では環境の ID が違うので、表示のために状態を読む窓口も分ける。
export function workspaceScreen({ task, cases, system, primer = null }) {
  const reader = (id, workspace) => createWorkspaceAdapter({ id, starter: { scenarioVersion: task.starter.scenarioVersion, workspace } }, { condition: { id: 'view', kind: 'cwd_equals', path: workspace.cwd }, feedback: {} }, { system });
  const readers = { practice: reader(task.id + '-practice', task.lesson.practice), work: reader(task.id, task.starter.workspace) };
  const history = createHistory();
  return {
    create: () => createLesson({ task, cases, system, primer, confirmed: primer && confirmed }),
    title: () => task.title,
    body(root, { state, result, training, working, operate }) {
      const place = training ? 'practice' : 'work';
      const [adapter, saved] = [readers[place], state[place]];
      const shown = result?.events.filter(item => item.type === 'demo').map(item => item.line ? `$ ${item.line}\n${item.output}` : `（エディターで ${item.operate.args[0]} を保存）`).join('\n');
      add(root, 'pre', shown || (result?.data?.stdout ?? ''), { id: 'stdout' });
      add(root, 'pre', result?.data?.stderr ?? '', { id: 'stderr' });
      add(root, 'p', String(result?.data?.exitCode ?? ''), { id: 'exit' });
      if (!working) return;

      const line = field(root, '端末', 'input', { name: 'line', autocomplete: 'off' });
      line.addEventListener('keydown', event => {
        if (event.key === 'Tab' && line.value) { event.preventDefault(); const done = completeLine(line.value, adapter.inspect(saved), line.selectionStart); line.value = done.line; line.setSelectionRange(done.cursor, done.cursor); }
        if (event.key === 'ArrowUp') { event.preventDefault(); line.value = history.previous(line.value); }
        if (event.key === 'ArrowDown') { event.preventDefault(); line.value = history.next(line.value); }
      });
      add(root, 'button', '実行', { type: 'button', onclick: () => { history.add(line.value); operate('command', line.value); } });

      const { cwd, nodes } = adapter.inspect(saved);
      const file = field(root, 'ファイル', 'select', { name: 'file' });
      add(file, 'option', '選んでください', { value: '' });
      for (const node of nodes.filter(item => item.type === 'file' && item.path.startsWith(cwd + '/'))) add(file, 'option', node.path.slice(cwd.length + 1), { value: node.path });
      const text = field(root, '内容', 'textarea', { name: 'text' });
      file.addEventListener('change', () => { text.value = file.value ? adapter.readFile(saved, file.value).data.text : ''; });
      add(root, 'button', '保存', { type: 'button', onclick: () => operate('writeFile', file.value, text.value) });

      const remote = adapter.inspect(saved).git?.remote;
      if (!remote) return;
      const title = field(root, 'PR の題名', 'input', { name: 'title' });
      const branch = (name, label) => { const select = field(root, label, 'select', { name }); for (const item of ['', ...Object.keys(remote.branches)]) add(select, 'option', item || '選んでください', { value: item }); return select; };
      const [source, target] = [branch('source', '変更したブランチ'), branch('target', '取り込む先')];
      add(root, 'button', 'PR を作る', { type: 'button', onclick: () => operate('openPull', { title: title.value, source: source.value, target: target.value }) });
      const pulls = add(root, 'div', '', { id: 'pulls' });
      for (const pull of remote.pulls) {
        add(pulls, 'p', `#${pull.number} ${pull.title} [${pull.status}]`);
        const review = pull.reviews.at(-1);
        if (review) add(pulls, 'p', `${review.verdict}: ${review.comments.map(item => item.comment).join(' ')}`);
        if (pull.status !== 'open') continue;
        add(pulls, 'button', 'レビューを頼む', { type: 'button', onclick: () => operate('requestReview', pull.number) });
        add(pulls, 'button', '統合する', { type: 'button', onclick: () => operate('mergePull', pull.number) });
      }
    },
  };
}

export function driveWorkspace(options) {
  const ui = drive(workspaceScreen(options));
  const { type, press, select, find } = ui;
  const run = async line => { type('line', line); await press('実行'); };
  // エディターで開き、一部を書き換えて保存する。
  const edit = async (path, change) => { select('file', path); const before = find('text').value; const after = change(before); if (before === after) throw new Error(`${path} に、直す所がありません: ${before.slice(0, 80)}`); type('text', after); await press('保存'); };
  return Object.assign(ui, { run, edit });
}
