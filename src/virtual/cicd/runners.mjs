// CI/CD の標準の runner。どれも、渡された文字列だけを調べる。
import { createRuntime } from '../runtime.mjs';

const pass = log => ({ passed: true, log });

export const basicRunners = {
  // 必要なファイルがそろっているかを確かめ、1つの成果物にまとめる。config = { include: [先頭の文字列], required: [パス], output }
  bundle({ files, config }) {
    const missing = (config.required ?? []).filter(path => !(path in files));
    if (missing.length) return { passed: false, log: missing.map(path => `必要なファイルがありません: ${path}`) };
    const chosen = Object.entries(files).filter(([path]) => (config.include ?? ['']).some(prefix => path.startsWith(prefix))).sort(([a], [b]) => a < b ? -1 : 1);
    return { ...pass([`${chosen.length} 個のファイルをまとめました。`]), artifacts: { [config.output]: JSON.stringify(Object.fromEntries(chosen)) } };
  },

  // 静的解析。config.rules = [{ id, message, pattern, flags, files（パスの末尾） }]。見つかった場所を、ファイルと行で示す。
  lint({ files, config }) {
    const found = Object.entries(files).flatMap(([path, text]) => config.rules.filter(rule => path.endsWith(rule.files ?? ''))
      .flatMap(rule => text.split('\n').flatMap((line, i) => new RegExp(rule.pattern, rule.flags ?? 'u').test(line) ? [`${path}:${i + 1} ${rule.id} ${rule.message}`] : [])));
    return found.length ? { passed: false, log: found } : pass(['指摘はありません。']);
  },

  // 設定の確認。まとめた成果物の中の、名前=値 の設定を調べる。config = { artifact, file, expect: { 名前: 値 の正規表現 }, text }
  settings({ artifacts, config, settings }) {
    const bundle = JSON.parse(artifacts[config.artifact] ?? '{}');
    const text = bundle[config.file];
    if (text === undefined) return { passed: false, log: [`${config.file} がありません。`] };
    const values = { ...Object.fromEntries(text.split('\n').filter(line => /^[^#=]+=/.test(line)).map(line => [line.slice(0, line.indexOf('=')).trim(), line.slice(line.indexOf('=') + 1).trim()])), ...settings };
    const wrong = Object.entries(config.expect).filter(([name, pattern]) => !new RegExp(`^(?:${pattern})$`, 'u').test(values[name] ?? ''));
    return wrong.length ? { passed: false, log: wrong.map(([name]) => `${name} の値が正しくありません: ${values[name] ?? '(なし)'}`) } : pass(['確認に成功しました。']);
  },
};

// 仮想 Linux の中で、スクリプトを1行ずつ動かす runner。0 以外で終わった行で止まる。
// config = { root, lines: [コマンド], artifacts: { 名前: パス } }。system は os/kernel.mjs の linux。
export function shellRunner(system) {
  return ({ files, config }) => {
    const root = config.root ?? '/srv/build';
    const placed = Object.fromEntries(Object.entries(files).map(([path, text]) => [path.startsWith('/') ? path : `${root}/${path}`, text]));
    const runtime = createRuntime({ system, scenarios: [{ id: 'ci', version: 1, cwd: root, files: placed, system: { users: [{ name: 'ci' }], owners: { [root]: 'ci:ci' }, ...config.system } }] });
    let { revision, data: { sessionId } } = runtime.createSession('ci', 1);
    const log = [];
    for (const line of config.lines) {
      const result = runtime.execute(sessionId, revision, line);
      revision = result.revision;
      const { stdout = '', stderr = '', exitCode = 1 } = result.data ?? {};
      log.push(`$ ${line}`, ...(stdout + stderr).split('\n').filter(Boolean));
      if (result.code !== 'OK' || exitCode !== 0) return { passed: false, log: [...log, `終了コード ${exitCode}${result.code === 'OK' ? '' : `（${result.code}）`}`] };
    }
    const artifacts = {};
    for (const [name, path] of Object.entries(config.artifacts ?? {})) {
      const found = runtime.readFile(sessionId, path.startsWith('/') ? path : `${root}/${path}`);
      if (found.code !== 'OK') return { passed: false, log: [...log, `成果物がありません: ${path}`] };
      artifacts[name] = found.data.text;
    }
    return { passed: true, log, artifacts };
  };
}

// 仮想リポジトリのブランチの中身を、run に渡す形にする。git は runtime の inspect ではなく、仮想 Git の状態。
export function sourceOf(git, branch, { remote = true } = {}) {
  const id = (remote ? git.remote?.branches : git.branches)?.get(branch);
  if (!id) return null;
  const start = git.root === '/' ? 1 : git.root.length + 1;
  return { commit: id, branch, files: Object.fromEntries([...git.commits.get(id).tree].map(([path, text]) => [path.slice(start), text])) };
}
