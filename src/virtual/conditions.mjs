// 課題の判定。状態と観測だけを見る。入力した文字列や回数は使わない。
// v1 で確定した型に、研修用の型を加えている（docs は README.md）。
import { ancestorsOf, headId, headTree, ignoredPaths, status, treeOf } from './git.mjs';
import { formatMode } from './fs.mjs';

const MAX_DEPTH = 16;
const sameTree = (a, b) => a.size === b.size && [...a].every(([path, text]) => b.get(path) === text);
const fileText = (state, path) => state.nodes.get(path)?.type === 'file' ? state.nodes.get(path).text : undefined;
const sortedLines = text => text?.split('\n').filter(Boolean).sort().join('\n');

const refId = ({ git }, { branch, remote }) => (remote ? git?.remote?.branches.get(branch) : git?.branches.get(branch)) ?? null;
function refTree(state, condition) {
  const { git } = state;
  const id = refId(state, condition);
  return id ? treeOf(git, id) : null;
}

const checks = {
  head_text_equals: (state, { path, text }) => state.git !== null && headTree(state.git).get(path) === text,
  index_clean: state => state.git !== null && state.git.conflicts.size === 0
    && sameTree(headTree(state.git), state.git.index),
  observed: (state, { probe, target, port, outcome }) => state.observations.some(item =>
    item.kind === probe && item.target === target && item.port === port && item.outcome === outcome),

  cwd_equals: (state, { path }) => state.cwd === path,
  file_exists: (state, { path }) => fileText(state, path) !== undefined,
  directory_exists: (state, { path }) => state.nodes.get(path)?.type === 'directory',
  path_absent: (state, { path }) => !state.nodes.has(path),
  file_text_equals: (state, { path, text }) => fileText(state, path) === text,
  file_contains: (state, { path, text }) => fileText(state, path)?.includes(text) ?? false,
  file_lines_equal_any_order: (state, { path, text }) => sortedLines(fileText(state, path)) === sortedLines(text),
  mode_equals: (state, { path, mode }) =>
    state.nodes.has(path) && formatMode(state.nodes.get(path)).slice(1) === mode,
  work_tree_clean: state => state.git !== null && status(state).length === 0,
  current_branch: (state, { branch }) => state.git?.head.branch === branch,
  branch_exists: (state, condition) => refTree(state, condition) !== null,
  branch_text_equals: (state, condition) => refTree(state, condition)?.get(condition.path) === condition.text,
  branch_contains: (state, condition) => refTree(state, condition)?.get(condition.path)?.includes(condition.text) ?? false,
  branch_lacks: (state, condition) => {
    const tree = refTree(state, condition);
    return tree !== null && !(tree.get(condition.path) ?? '').includes(condition.text);
  },
  // 履歴を保ったまま統合したか（リモートの先頭が HEAD の祖先か）。
  head_includes_remote: (state, { branch }) => {
    const id = state.git?.remote?.branches.get(branch);
    return Boolean(id) && ancestorsOf(state.git, headId(state.git)).has(id);
  },
  // 履歴の内容。includes と excludes は件名の一部、author は includes の作成者、linear は統合コミットがないこと。
  // onTopOf は、そのブランチの先頭を含むこと。
  history_is: (state, condition) => {
    const { git } = state;
    const id = refId(state, condition);
    if (!id) return false;
    const known = ancestorsOf(git, id);
    const commits = [...known].map(item => git.commits.get(item));
    const has = text => commits.some(commit => commit.message.includes(text) && (!condition.author || commit.author === condition.author));
    return (condition.includes ?? []).every(has) && !(condition.excludes ?? []).some(text => commits.some(commit => commit.message.includes(text)))
      && (!condition.linear || commits.every(({ parents }) => parents.length < 2))
      && (!condition.onTopOf || known.has(refId(state, condition.onTopOf)))
      && (condition.maxCommits === undefined || commits.length <= condition.maxCommits);
  },
  // 件名に message を含むコミットが、paths のファイルだけを変えていること。初回以外は、1つめの親と比べる。
  commit_touches: (state, condition) => {
    const { git } = state;
    const id = refId(state, condition);
    if (!id) return false;
    return [...ancestorsOf(git, id)].some(item => {
      const commit = git.commits.get(item);
      if (!commit.message.includes(condition.message)) return false;
      const [now, before] = [treeOf(git, item), commit.parents.length ? treeOf(git, commit.parents[0]) : new Map()];
      const changed = [...new Set([...now.keys(), ...before.keys()])].filter(path => now.get(path) !== before.get(path)).sort();
      return JSON.stringify(changed) === JSON.stringify([...condition.paths].sort());
    });
  },
  // 履歴のどの版にも、そのファイルがないこと。
  never_committed: (state, condition) => {
    const id = refId(state, condition);
    return Boolean(id) && [...ancestorsOf(state.git, id)].every(item => !treeOf(state.git, item).has(condition.path));
  },
  tag_on: (state, { tag, remote, branch }) => {
    const { git } = state;
    const id = (remote ? git?.extra?.remoteTags : git?.extra?.tags)?.get(tag)?.id;
    return Boolean(id) && (!branch || id === refId(state, { branch, remote }));
  },
  // 統合・取り込み・付け替えの途中でないこと。
  git_settled: ({ git }) => git !== null && !git.merge && !git.conflicts.size && !git.extra?.picking,
  stash_empty: ({ git }) => git !== null && !git.extra?.stash.length,
  tracked: ({ git }, { path, tracked = true }) => git !== null && git.index.has(path) === tracked,
  ignored: (state, { path }) => state.git !== null && ignoredPaths(state).has(path),
  // 同僚の PR へのレビュー。points のすべてに、場所の合う指摘があること。extra は、ほかの場所への指摘を許す数。
  review_given: (state, { source, verdict, points = [], extra = 0 }) => {
    const pull = state.git?.remote?.pulls.find(item => item.source === source);
    const hits = (comment, { path, lines }) => comment.path === path && (!lines || lines.includes(comment.line));
    return pull?.reviews.some(review => review.reviewer === state.user && review.verdict === verdict
      && points.every(point => review.comments.some(comment => hits(comment, point)))
      && review.comments.filter(comment => !points.some(point => hits(comment, point))).length <= extra) ?? false;
  },
  pull_status: (state, { source, target, status: wanted }) => state.git?.remote?.pulls.some(pull =>
    pull.source === source && pull.target === target && pull.status === wanted) ?? false,
};

// extra は、仮想 Linux（os/kernel.mjs）が加える判定。
export function assertCondition(node, extra = {}, seen = new Set(), depth = 1) {
  if (typeof node?.id !== 'string' || seen.has(node.id)) throw new Error('condition id is missing or duplicated');
  seen.add(node.id);
  if (depth > MAX_DEPTH) throw new Error('condition is nested too deeply: ' + node.id);
  if (node.kind === 'all' || node.kind === 'any') {
    if (!node.conditions?.length) throw new Error('empty condition group: ' + node.id);
    node.conditions.forEach(child => assertCondition(child, extra, seen, depth + 1));
    return;
  }
  if (node.kind === 'probe' && node.then) assertCondition(node.then, extra, seen, depth + 1);
  if (!Object.hasOwn(checks, node.kind ?? '') && !Object.hasOwn(extra, node.kind ?? '')) throw new Error('unknown condition kind: ' + node.kind);
}

export function unmetConditions(node, state, extra = {}) {
  if (node.kind === 'all') return node.conditions.flatMap(child => unmetConditions(child, state, extra));
  const met = node.kind === 'any'
    ? node.conditions.some(child => unmetConditions(child, state, extra).length === 0)
    : (Object.hasOwn(checks, node.kind) ? checks : extra)[node.kind](state, node);
  return met ? [] : [node.id];
}
