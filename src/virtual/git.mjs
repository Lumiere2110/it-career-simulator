// 模擬 Git。ホストの Git は呼ばない。
//
// state.git = {
//   root, commits: Map(id → { id, parents, author, message, tree: Map(path → text) }),
//   branches: Map(name → id), head: { branch } | { detached: id }, index: Map(path → text),
//   merge: null | { id, label }, conflicts: Set(path), commitNumber,
//   remote: null | { branches: Map, tracking: Map, pulls: [] }
// }
// まだコミットのないリポジトリでは、head.branch が branches に存在しない。
import { allows, childrenOf, fail, isWithin, ok, parentOf, resolvePath, stamp } from './fs.mjs';
import { mergeText, unifiedDiff } from './textdiff.mjs';

const BRANCH = /^(?!.*(\.\.|\/\/|\/$|\.$|\.lock$))[A-Za-z0-9_][A-Za-z0-9_./-]*$/;
export const isBranchName = name => typeof name === 'string' && name !== 'HEAD' && BRANCH.test(name);

const byName = (a, b) => (a < b ? -1 : 1);
const EMPTY = new Map();

// 内容から決まる識別子。実 Git の SHA ではなく、暗号としての強さもない。
function hash(text) {
  let a = 0x811c9dc5;
  let b = 0x1b873593;
  for (let i = 0; i < text.length; i += 1) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193);
    b = Math.imul(b ^ text.charCodeAt(i), 0x5bd1e995) ^ (b >>> 13);
  }
  return [a, b].map(part => (part >>> 0).toString(16).padStart(8, '0')).join('');
}

export function createCommit(git, { parents, author, message, tree }) {
  const id = hash(JSON.stringify([parents, author, message, [...tree].sort((x, y) => byName(x[0], y[0]))]));
  git.commits.set(id, { id, parents, author, message, tree });
  return id;
}

export const headId = git => git.head.detached ?? git.branches.get(git.head.branch) ?? null;
export const treeOf = (git, id) => git.commits.get(id)?.tree ?? EMPTY;
export const headTree = git => treeOf(git, headId(git));

export function ancestorsOf(git, id) {
  const seen = new Set();
  const queue = id ? [id] : [];
  for (const next of queue) {
    if (seen.has(next)) continue;
    seen.add(next);
    queue.push(...git.commits.get(next).parents);
  }
  return seen;
}

// 複数の共通の祖先があるとき、実 Git は祖先どうしも統合する。ここでは最初に見つかった1つを使う。
function mergeBase(git, ours, theirs) {
  const mine = ancestorsOf(git, ours);
  const shared = [...ancestorsOf(git, theirs)].filter(id => mine.has(id));
  return shared.find(id => !shared.some(other => other !== id && ancestorsOf(git, other).has(id))) ?? null;
}

export function workTree(state) {
  const tree = new Map();
  for (const [path, node] of state.nodes) {
    if (node.type === 'file' && isWithin(state.git.root, path)) tree.set(path, node.text);
  }
  return tree;
}

const compare = (before, after) =>
  before === after ? 'none' : before === undefined ? 'added' : after === undefined ? 'deleted' : 'modified';

export function status(state) {
  const { git } = state;
  const head = headTree(git);
  const work = workTree(state);
  const entries = [];
  for (const path of [...new Set([...work.keys(), ...git.index.keys(), ...head.keys(), ...git.conflicts])].sort()) {
    const untracked = !head.has(path) && !git.index.has(path) && !git.conflicts.has(path);
    const entry = {
      path,
      indexChange: compare(head.get(path), git.index.get(path)),
      workTreeChange: untracked ? 'untracked' : compare(git.index.get(path), work.get(path)),
    };
    if (git.conflicts.has(path)) entry.conflicted = true;
    if (entry.conflicted || entry.indexChange !== 'none' || entry.workTreeChange !== 'none') entries.push(entry);
  }
  return entries;
}

const changedPaths = (before, after) =>
  [...new Set([...before.keys(), ...after.keys()])].filter(path => before.get(path) !== after.get(path)).sort();

// 作業ツリーの1ファイルを text にする。undefined なら削除し、空になった親も消す。
function setWorkFile(state, path, text) {
  if (text !== undefined) {
    const missing = [];
    for (let dir = parentOf(path); !state.nodes.has(dir); dir = parentOf(dir)) missing.push(dir);
    missing.reverse().forEach(dir => state.nodes.set(dir, { type: 'directory', mode: 0o755, ...stamp(state) }));
    const old = state.nodes.get(path);
    state.nodes.set(path, { type: 'file', mode: old?.mode ?? 0o644, text, ...stamp(state) });
    return;
  }
  state.nodes.delete(path);
  for (let dir = parentOf(path); dir !== state.git.root && dir !== '/'; dir = parentOf(dir)) {
    if (!state.nodes.has(dir) || childrenOf(state, dir).length || isWithin(dir, state.cwd)) break;
    state.nodes.delete(dir);
  }
}

// from から to への変化を、利用者の未保存の変更を壊さない場合だけ適用する。
function applyTree(state, from, to) {
  const { git } = state;
  const work = workTree(state);
  const paths = changedPaths(from, to);
  for (const path of paths) {
    const [before, after] = [from.get(path), to.get(path)];
    const settled = value => value === before || value === after;
    const blocked = state.nodes.get(path)?.type === 'directory'
      && [...work.keys()].some(item => item.startsWith(path + '/') && !paths.includes(item));
    let parentIsFile = false;
    for (let dir = parentOf(path); dir !== '/'; dir = parentOf(dir)) {
      if (state.nodes.get(dir)?.type === 'file' && !paths.includes(dir)) parentIsFile = true;
    }
    if (!settled(git.index.get(path)) || !settled(work.get(path)) || blocked || parentIsFile) {
      return fail('WOULD_OVERWRITE', path);
    }
  }
  for (const path of paths.filter(item => !to.has(item))) setWorkFile(state, path, undefined);
  for (const path of paths.filter(item => to.has(item))) {
    if (state.nodes.get(path)?.type === 'directory') {
      if (childrenOf(state, path).length || isWithin(path, state.cwd)) return fail('WOULD_OVERWRITE', path);
      state.nodes.delete(path);
    }
    setWorkFile(state, path, to.get(path));
  }
  for (const path of paths) {
    if (to.has(path)) git.index.set(path, to.get(path));
    else git.index.delete(path);
  }
  return ok();
}

function mergeTrees(git, ours, theirs, labels) {
  const base = treeOf(git, mergeBase(git, ours, theirs));
  const [a, b] = [treeOf(git, ours), treeOf(git, theirs)];
  const tree = new Map();
  const conflicts = new Map();
  for (const path of new Set([...base.keys(), ...a.keys(), ...b.keys()])) {
    const [o, x, y] = [base.get(path), a.get(path), b.get(path)];
    let result;
    if (x === y || y === o) result = x;
    else if (x === o) result = y;
    else if (x === undefined || y === undefined) {
      result = x ?? y;
      conflicts.set(path, result);
    } else {
      const merged = mergeText(o ?? '', x, y, labels);
      result = merged.text;
      if (merged.conflict) conflicts.set(path, result);
    }
    if (result !== undefined) tree.set(path, result);
  }
  return { tree, conflicts };
}

function moveHead(git, id) {
  if (git.head.branch) git.branches.set(git.head.branch, id);
  else git.head = { detached: id };
}

function findCommit(git, name) {
  if (name === 'HEAD') return headId(git);
  if (git.branches.has(name)) return git.branches.get(name);
  const tracked = name.startsWith('origin/') ? git.remote?.tracking.get(name.slice(7)) : undefined;
  if (tracked) return tracked;
  if (!/^[0-9a-f]{4,16}$/.test(name)) return null;
  const starts = [...git.branches.values(), ...(git.remote?.tracking.values() ?? []), headId(git)].filter(Boolean);
  const known = new Set(starts.flatMap(id => [...ancestorsOf(git, id)]));
  const hits = [...known].filter(id => id.startsWith(name));
  return hits.length === 1 ? hits[0] : null;
}

const short = id => id.slice(0, 7);
const relative = (git, path) => path.slice(git.root === '/' ? 1 : git.root.length + 1);
const where = git => git.head.branch ?? 'HEAD detached at ' + short(git.head.detached);

// 引数をリポジトリ内のパスの一覧にする。ディレクトリは中身に展開する。
function selectPaths(state, inputs, known) {
  const selected = new Set();
  for (const input of inputs) {
    const found = resolvePath(state, input);
    // 作業ツリーから消えたディレクトリの中は、たどれなくても索引から選べる。
    const path = found.code === 'OK' ? found.path
      : found.code === 'NOT_FOUND' && !/(^|\/)\.\.?(\/|$)/.test(input)
        ? (input.startsWith('/') ? input : state.cwd + '/' + input).replace(/\/$/, '') : null;
    if (path === null) return found;
    if (!isWithin(state.git.root, path)) return fail('OUTSIDE_REPOSITORY', input);
    const hits = known.filter(item => isWithin(path, item));
    if (hits.length === 0 && found.node?.type !== 'directory') return fail('NOT_FOUND', input);
    hits.forEach(item => selected.add(item));
  }
  return ok({ paths: [...selected].sort() });
}

function startMerge(state, theirs, label) {
  const { git } = state;
  const ours = headId(git);
  if (git.merge) return fail('MERGE_IN_PROGRESS');
  if (ours && ancestorsOf(git, ours).has(theirs)) {
    return ok({ stdout: 'Already up to date.\n', data: { result: 'up_to_date' } });
  }
  if (!ours || ancestorsOf(git, theirs).has(ours)) {
    const applied = applyTree(state, headTree(git), treeOf(git, theirs));
    if (applied.code !== 'OK') return applied;
    moveHead(git, theirs);
    return ok({ stdout: `Fast-forward to ${short(theirs)}\n`, data: { result: 'fast_forward', id: theirs } });
  }
  if (changedPaths(headTree(git), git.index).length) return fail('DIRTY_INDEX');
  const { tree, conflicts } = mergeTrees(git, ours, theirs, { ours: 'HEAD', theirs: label });
  const applied = applyTree(state, headTree(git), tree);
  if (applied.code !== 'OK') return applied;
  if (conflicts.size) {
    git.merge = { id: theirs, label };
    git.conflicts = new Set(conflicts.keys());
    for (const path of conflicts.keys()) {
      const original = headTree(git).get(path);
      if (original === undefined) git.index.delete(path);
      else git.index.set(path, original);
    }
    const names = [...conflicts.keys()].sort();
    return ok({
      stdout: names.map(path => `CONFLICT: ${relative(git, path)}\n`).join('')
        + 'Automatic merge failed; fix conflicts and then commit the result.\n',
      exitCode: 1, data: { result: 'conflict', conflicts: names },
    });
  }
  const message = `Merge ${label.startsWith('origin/') ? 'remote-tracking branch' : 'branch'} '${label}'`;
  const id = createCommit(git, { parents: [ours, theirs], author: state.user, message, tree });
  moveHead(git, id);
  git.commitNumber += 1;
  return ok({ stdout: `Merge made. ${short(id)}\n`, data: { result: 'merged', id } });
}

function fetchRemote(git) {
  const before = [...git.remote.tracking].map(String).sort().join();
  git.remote.tracking = new Map(git.remote.branches);
  return before !== [...git.remote.tracking].map(String).sort().join();
}

function checkout(state, name, { create = false, from, detach = false }) {
  const { git } = state;
  if (git.merge) return fail('MERGE_IN_PROGRESS');
  let id;
  let head;
  if (create) {
    if (!isBranchName(name)) return fail('INVALID_ARGUMENT', name);
    if (git.branches.has(name)) return fail('ALREADY_EXISTS', name);
    id = from ? findCommit(git, from) : headId(git);
    if (from && !id) return fail('REVISION_NOT_FOUND', from);
    head = { branch: name };
  } else if (git.branches.has(name)) {
    id = git.branches.get(name);
    head = { branch: name };
  } else if (git.remote?.tracking.has(name)) {
    id = git.remote.tracking.get(name);
    head = { branch: name };
  } else {
    id = findCommit(git, name);
    if (!id) return fail('REVISION_NOT_FOUND', name);
    if (!detach) return fail('BRANCH_EXPECTED', name);
    head = { detached: id };
  }
  const applied = applyTree(state, headTree(git), treeOf(git, id));
  if (applied.code !== 'OK') return applied;
  if (head.branch && id) git.branches.set(head.branch, id);
  git.head = head;
  return ok({ stdout: `Switched to ${head.branch ? `branch '${name}'` : short(id)}\n`, data: { head } });
}

function restore(state, inputs, staged) {
  const { git } = state;
  if (staged && !headId(git)) return fail('NO_COMMITS');
  const source = staged ? headTree(git) : git.index;
  const target = staged ? git.index : workTree(state);
  const selected = selectPaths(state, inputs, [...new Set([...source.keys(), ...(staged ? target.keys() : [])])]);
  if (selected.code !== 'OK') return selected;
  for (const path of selected.paths) {
    if (git.conflicts.has(path)) return fail('UNMERGED_PATHS', path);
    if (!staged) {
      if (state.nodes.get(path)?.type === 'directory') return fail('WOULD_OVERWRITE', path);
      setWorkFile(state, path, source.get(path));
    } else if (source.has(path)) git.index.set(path, source.get(path));
    else git.index.delete(path);
  }
  return ok({ data: { paths: selected.paths } });
}

const subcommands = {
  status(state, args) {
    if (args.length) return fail('INVALID_ARGUMENT', args[0]);
    const { git } = state;
    const entries = status(state);
    const name = entry => relative(git, entry.path);
    const section = (title, rows) => rows.length ? title + ':\n' + rows.map(row => '  ' + row + '\n').join('') : '';
    const calm = entries.filter(entry => !entry.conflicted);
    const stdout = `On ${git.head.branch ? 'branch ' : ''}${where(git)}\n`
      + (git.merge ? 'You are in the middle of a merge.\n' : '')
      + section('Unmerged paths', entries.filter(entry => entry.conflicted).map(name))
      + section('Changes to be committed', calm.filter(entry => entry.indexChange !== 'none')
        .map(entry => `${entry.indexChange}: ${name(entry)}`))
      + section('Changes not staged for commit', calm.filter(entry => !['none', 'untracked'].includes(entry.workTreeChange))
        .map(entry => `${entry.workTreeChange}: ${name(entry)}`))
      + section('Untracked files', calm.filter(entry => entry.workTreeChange === 'untracked').map(name))
      + (entries.length ? '' : 'nothing to commit, working tree clean\n');
    return ok({ stdout, data: { entries } });
  },

  diff(state, args) {
    const { git } = state;
    const staged = args[0] === '--staged' || args[0] === '--cached';
    const inputs = staged ? args.slice(1) : args;
    if (inputs.some(input => input.startsWith('-'))) return fail('INVALID_ARGUMENT', inputs[0]);
    const before = staged ? headTree(git) : git.index;
    const after = staged ? git.index : workTree(state);
    const known = [...new Set([...before.keys(), ...(staged ? after.keys() : [])])];
    const selected = inputs.length ? selectPaths(state, inputs, known) : ok({ paths: known.sort() });
    if (selected.code !== 'OK') return selected;
    const paths = selected.paths.filter(path => before.get(path) !== after.get(path));
    return ok({
      stdout: paths.map(path => unifiedDiff(relative(git, path), before.get(path), after.get(path))).join(''),
      data: { paths },
    });
  },

  add(state, args) {
    const { git } = state;
    const all = args.length === 1 && ['-A', '--all'].includes(args[0]);
    if (args.length === 0 || (!all && args.some(arg => arg.startsWith('-')))) return fail('INVALID_ARGUMENT', args[0]);
    const work = workTree(state);
    const known = [...new Set([...work.keys(), ...git.index.keys(), ...git.conflicts])];
    const selected = all ? ok({ paths: known.sort() }) : selectPaths(state, args, known);
    if (selected.code !== 'OK') return selected;
    for (const path of selected.paths) {
      if (!work.has(path)) git.index.delete(path);
      else if (!allows(state.nodes.get(path), 'r', state)) return fail('PERMISSION_DENIED', path);
      else git.index.set(path, work.get(path));
      git.conflicts.delete(path);
    }
    return ok({ data: selected.paths.length === 1 ? { path: selected.paths[0] } : { paths: selected.paths } });
  },

  commit(state, args) {
    const { git } = state;
    const merging = git.merge && args.length === 0;
    if (!merging && (args.length !== 2 || args[0] !== '-m' || args[1].trim() === '')) {
      return fail('INVALID_ARGUMENT', args.length === 0 ? '-m' : args[0]);
    }
    if (git.conflicts.size) return fail('UNMERGED_PATHS', [...git.conflicts][0]);
    if (!git.merge && changedPaths(headTree(git), git.index).length === 0) return fail('NOTHING_STAGED');
    const parents = [headId(git), git.merge?.id].filter(Boolean);
    const message = merging ? `Merge branch '${git.merge.label}'` : args[1];
    const id = createCommit(git, { parents, author: state.user, message, tree: new Map(git.index) });
    moveHead(git, id);
    git.merge = null;
    git.commitNumber += 1;
    return ok({
      stdout: `[${where(git)} ${short(id)}] ${message}\n`, data: { commitNumber: git.commitNumber, id },
    });
  },

  log(state, args) {
    const { git } = state;
    let oneline = false;
    let limit = Infinity;
    let name = 'HEAD';
    for (let i = 0; i < args.length; i += 1) {
      if (args[i] === '--oneline') oneline = true;
      else if (args[i] === '-n' && /^\d+$/.test(args[i + 1] ?? '')) limit = Number(args[i += 1]);
      else if (!args[i].startsWith('-') && name === 'HEAD') name = args[i];
      else return fail('INVALID_ARGUMENT', args[i]);
    }
    const start = findCommit(git, name);
    if (!start) return name === 'HEAD' ? fail('NO_COMMITS') : fail('REVISION_NOT_FOUND', name);
    // 日時がないため、子が必ず親より先に並ぶ順で表示する。
    const order = [];
    const seen = new Set();
    const visit = [[start, false]];
    while (visit.length) {
      const [id, done] = visit.pop();
      if (done) { order.push(git.commits.get(id)); continue; }
      if (seen.has(id)) continue;
      seen.add(id);
      visit.push([id, true], ...git.commits.get(id).parents.map(parent => [parent, false]));
    }
    const commits = order.reverse().slice(0, limit);
    return ok({
      stdout: commits.map(({ id, author, message }) => oneline
        ? `${short(id)} ${message}\n` : `commit ${id}\nAuthor: ${author}\n\n    ${message}\n\n`).join(''),
      data: { commits: commits.map(({ id, parents, author, message }) => ({ id, parents, author, message })) },
    });
  },

  branch(state, args) {
    const { git } = state;
    if (args.length === 0 || (args.length === 1 && args[0] === '-a')) {
      const names = [...git.branches.keys()].sort();
      const remote = args.length ? [...(git.remote?.tracking.keys() ?? [])].sort().map(name => 'origin/' + name) : [];
      return ok({
        stdout: names.map(name => `${name === git.head.branch ? '*' : ' '} ${name}\n`).join('')
          + remote.map(name => `  ${name}\n`).join(''),
        data: { current: git.head.branch ?? null, branches: names, remoteBranches: remote },
      });
    }
    if (args[0] === '-d' || args[0] === '-D') {
      const id = git.branches.get(args[1]);
      if (args.length !== 2) return fail('INVALID_ARGUMENT', args[0]);
      if (!id) return fail('REVISION_NOT_FOUND', args[1]);
      if (args[1] === git.head.branch) return fail('REFUSED', args[1]);
      if (args[0] === '-d' && !ancestorsOf(git, headId(git)).has(id)) return fail('NOT_MERGED', args[1]);
      git.branches.delete(args[1]);
      return ok({ stdout: `Deleted branch ${args[1]}\n` });
    }
    if (args.length > 2 || !isBranchName(args[0])) return fail('INVALID_ARGUMENT', args[0]);
    if (git.branches.has(args[0])) return fail('ALREADY_EXISTS', args[0]);
    const id = findCommit(git, args[1] ?? 'HEAD');
    if (!id) return args[1] ? fail('REVISION_NOT_FOUND', args[1]) : fail('NO_COMMITS');
    git.branches.set(args[0], id);
    return ok();
  },

  switch(state, args) {
    const create = args[0] === '-c';
    const detach = args[0] === '--detach';
    const rest = create || detach ? args.slice(1) : args;
    if (rest.length < 1 || rest.length > (create ? 2 : 1)) return fail('INVALID_ARGUMENT', args[0]);
    return checkout(state, rest[0], { create, detach, from: rest[1] });
  },

  checkout(state, args) {
    if (args[0] === '--') return args.length > 1 ? restore(state, args.slice(1), false) : fail('INVALID_ARGUMENT', '--');
    const create = args[0] === '-b';
    const rest = create ? args.slice(1) : args;
    if (rest.length < 1 || rest.length > (create ? 2 : 1)) return fail('INVALID_ARGUMENT', args[0]);
    return checkout(state, rest[0], { create, detach: true, from: rest[1] });
  },

  restore(state, args) {
    const staged = args[0] === '--staged';
    const inputs = staged ? args.slice(1) : args;
    if (inputs.length === 0 || inputs[0].startsWith('-')) return fail('INVALID_ARGUMENT', args[0]);
    return restore(state, inputs, staged);
  },

  merge(state, args) {
    const { git } = state;
    if (args.length !== 1) return fail('INVALID_ARGUMENT', args[0]);
    if (args[0] !== '--abort') {
      const id = findCommit(git, args[0]);
      return id ? startMerge(state, id, args[0]) : fail('REVISION_NOT_FOUND', args[0]);
    }
    if (!git.merge) return fail('NO_MERGE');
    const head = headTree(git);
    for (const path of new Set([...changedPaths(head, git.index), ...git.conflicts])) {
      setWorkFile(state, path, head.get(path));
    }
    git.index = new Map(head);
    git.conflicts = new Set();
    git.merge = null;
    return ok();
  },

  fetch(state, args) {
    if (args.length > 1 || (args.length && args[0] !== 'origin')) return fail('INVALID_ARGUMENT', args[0]);
    if (!state.git.remote) return fail('NO_REMOTE');
    return ok({ data: { updated: fetchRemote(state.git) } });
  },

  pull(state, args) {
    const { git } = state;
    if (!git.remote) return fail('NO_REMOTE');
    if (args.length > 2 || (args.length && args[0] !== 'origin')) return fail('INVALID_ARGUMENT', args[0]);
    const name = args[1] ?? git.head.branch;
    if (!name) return fail('BRANCH_EXPECTED');
    if (git.merge) return fail('MERGE_IN_PROGRESS');
    if (!git.remote.branches.has(name)) return fail('REVISION_NOT_FOUND', 'origin/' + name);
    fetchRemote(git);
    return startMerge(state, git.remote.tracking.get(name), 'origin/' + name);
  },

  push(state, args) {
    const { git } = state;
    const rest = args[0] === '-u' ? args.slice(1) : args;
    if (!git.remote) return fail('NO_REMOTE');
    if (rest.length > 2 || rest.some(arg => arg.startsWith('-')) || (rest.length && rest[0] !== 'origin')) {
      return fail('INVALID_ARGUMENT', rest[0]);
    }
    const name = rest[1] ?? git.head.branch;
    if (!name) return fail('BRANCH_EXPECTED');
    const id = git.branches.get(name);
    if (!id) return fail('REVISION_NOT_FOUND', name);
    const current = git.remote.branches.get(name);
    if (current && !ancestorsOf(git, id).has(current)) return fail('NON_FAST_FORWARD', name);
    if (git.remote.protected.includes(name) && current !== id) return fail('PROTECTED_BRANCH', name);
    git.remote.branches.set(name, id);
    git.remote.tracking.set(name, id);
    return ok({ stdout: current === id ? 'Everything up-to-date\n' : `${name} -> origin/${name}\n`, data: { branch: name, id } });
  },
};

export function runGit(state, args) {
  const [name, ...rest] = args;
  if (!Object.hasOwn(subcommands, name ?? '')) return fail('UNSUPPORTED_COMMAND', 'git ' + (name ?? ''));
  if (!state.git || !isWithin(state.git.root, state.cwd)) return fail('NOT_IN_REPOSITORY');
  return subcommands[name](state, rest);
}

// 以下は模擬 PR。ターミナルではなく、模擬リモートの画面から使う操作。

const findPull = (git, number) => git.remote?.pulls.find(pull => pull.number === number);

export function openPull(state, { title, body = '', source, target }) {
  const { git } = state;
  if (!git?.remote) return fail('NO_REMOTE');
  if (typeof title !== 'string' || title.trim() === '' || typeof body !== 'string') return fail('INVALID_ARGUMENT', 'title');
  const from = git.remote.branches.get(source);
  const to = git.remote.branches.get(target);
  if (!from || !to) return fail('REVISION_NOT_FOUND', from ? target : source);
  if (git.remote.pulls.some(pull => pull.status === 'open' && pull.source === source && pull.target === target)) {
    return fail('ALREADY_EXISTS', source);
  }
  if (ancestorsOf(git, to).has(from)) return fail('NOTHING_TO_MERGE', source);
  const pull = { number: git.remote.pulls.length + 1, title, body, source, target, status: 'open', reviews: [] };
  git.remote.pulls.push(pull);
  return ok({ data: { number: pull.number } });
}

// findings は教材の規則から求めた指摘。空なら承認する。
export function reviewPull(state, number, findings, reviewer) {
  const pull = findPull(state.git, number);
  if (!pull) return fail('NOT_FOUND', String(number));
  if (pull.status !== 'open') return fail('REFUSED', String(number));
  const review = {
    reviewer, head: state.git.remote.branches.get(pull.source),
    verdict: findings.length ? 'changes_requested' : 'approved', comments: findings,
  };
  pull.reviews.push(review);
  return ok({ data: { review } });
}

export function mergePull(state, number) {
  const { git } = state;
  const pull = findPull(git, number);
  if (!pull) return fail('NOT_FOUND', String(number));
  if (pull.status !== 'open') return fail('REFUSED', String(number));
  const from = git.remote.branches.get(pull.source);
  const to = git.remote.branches.get(pull.target);
  const last = pull.reviews.at(-1);
  if (last?.verdict !== 'approved' || last.head !== from) return fail('REVIEW_REQUIRED', String(number));
  const { tree, conflicts } = mergeTrees(git, to, from, { ours: pull.target, theirs: pull.source });
  if (conflicts.size) return fail('MERGE_CONFLICT', [...conflicts.keys()][0]);
  const message = `Merge pull request #${pull.number} from ${pull.source}`;
  const id = createCommit(git, { parents: [to, from], author: state.user, message, tree });
  git.remote.branches.set(pull.target, id);
  pull.status = 'merged';
  return ok({ data: { id } });
}
