// 模擬 Git。ホストの Git は呼ばない。
//
// state.git = {
//   root, commits: Map(id → { id, parents, author, message, tree: Map(path → text) }),
//   branches: Map(name → id), head: { branch } | { detached: id }, index: Map(path → text),
//   merge: null | { id, label }, conflicts: Set(path), commitNumber,
//   remote: null | { branches: Map, tracking: Map, pulls: [] }
// }
// まだコミットのないリポジトリでは、head.branch が branches に存在しない。
// original は ORIG_HEAD。git.extra（使ったときだけ作る）= {
//   stash: [{ base, index, work, message }], tags: Map(name → { id, message }), remoteTags: Map, reflog: [{ id, action }],
//   picking: null | { kind, id, message, author, todo, ids, onto, branch, original, done }, fired: [id], root（init・clone したとき）, url
// }
import { allows, childrenOf, descendantsOf, fail, isWithin, makeDirectory, movePath, ok, parentOf, resolvePath, stamp } from './fs.mjs';
import { matchGlob } from './pattern.mjs';
import { matchLines, mergeText, toLines, unifiedDiff } from './textdiff.mjs';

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

export const extraOf = git => (git.extra ??= { stash: [], tags: new Map(), remoteTags: new Map(), reflog: [], picking: null, original: null, fired: [], root: null, url: null });

function mergeBases(git, ours, theirs) {
  const mine = ancestorsOf(git, ours);
  const shared = [...ancestorsOf(git, theirs)].filter(id => mine.has(id));
  return shared.filter(id => !shared.some(other => other !== id && ancestorsOf(git, other).has(id)));
}
const mergeBase = (git, ours, theirs) => mergeBases(git, ours, theirs)[0] ?? null;
// 共通の祖先が複数あるときは、Git と同じく、祖先どうしを先に統合したものを基準にする。
function baseTree(git, ours, theirs) {
  const [first, ...rest] = mergeBases(git, ours, theirs);
  return rest.reduce((tree, id) => mergeMaps(baseTree(git, first, id), tree, treeOf(git, id), { ours: 'Temporary merge branch 1', theirs: 'Temporary merge branch 2' }).tree, treeOf(git, first ?? null));
}

// .gitignore。後に書いた規則が優先し、! は取り消し。まだ管理していないファイルだけに効く。
function ignoreRules(state) {
  const rules = [];
  for (const [path, node] of state.nodes) {
    if (node.type !== 'file' || !path.endsWith('/.gitignore') || !isWithin(state.git.root, path)) continue;
    for (const raw of node.text.split('\n')) {
      const line = raw.replace(/\r$/, '').replace(/(?<!\\) +$/, '');
      if (!line || line.startsWith('#')) continue;
      const not = line.startsWith('!');
      const body = not ? line.slice(1) : line;
      const parts = body.replace(/\/$/, '').replace(/^\//, '').split('/');
      const anchored = body.replace(/\/$/, '').includes('/');
      rules.push({ base: parentOf(path), not, directory: body.endsWith('/'), parts: anchored ? parts : ['**', ...parts] });
    }
  }
  return rules.sort((a, b) => a.base.length - b.base.length);
}
const matchParts = (pattern, names) => pattern.length === 0 ? names.length === 0
  : pattern[0] === '**' ? names.some((_, n) => matchParts(pattern.slice(1), names.slice(n))) || (pattern.length === 1 && names.length > 0)
    : names.length > 0 && matchGlob([...pattern[0]].map(char => ({ char, quoted: false })), names[0]) && matchParts(pattern.slice(1), names.slice(1));
function ignoredBy(rules, root, path) {
  const names = path.slice(root === '/' ? 1 : root.length + 1).split('/');
  // 上のディレクトリが対象外なら、中のファイルを ! で戻すことはできない。
  for (let end = 1; end <= names.length; end += 1) {
    const target = (root === '/' ? '' : root) + '/' + names.slice(0, end).join('/');
    let hit = false;
    for (const rule of rules) {
      if (!isWithin(rule.base, target) || target === rule.base || (rule.directory && end === names.length)) continue;
      if (matchParts(rule.parts, target.slice(rule.base === '/' ? 1 : rule.base.length + 1).split('/'))) hit = !rule.not;
    }
    if (hit) return true;
  }
  return false;
}
// まだ管理していないファイルのうち、.gitignore に当たるもの。
export function ignoredPaths(state) {
  const rules = ignoreRules(state);
  const { git } = state;
  if (!rules.length) return new Set();
  return new Set([...workTree(state).keys()].filter(path => !git.index.has(path) && !git.conflicts.has(path) && ignoredBy(rules, git.root, path)));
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
  const ignored = ignoredPaths(state);
  for (const path of [...new Set([...[...work.keys()].filter(item => !ignored.has(item)), ...git.index.keys(), ...head.keys(), ...git.conflicts])].sort()) {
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

// 競合の種類（git status -s の2文字）。どちらの側で、追加・変更・削除されたか。
// しまった変更（stash）や --squash の競合は、相手側を記録していないので、手元の索引だけで決める。
function conflictSides(git) {
  const picking = git.extra?.picking;
  const ours = headTree(git);
  if (git.merge) return { base: baseTree(git, headId(git), git.merge.id), ours, theirs: treeOf(git, git.merge.id) };
  if (!picking?.id) return null;
  const { parents, tree } = git.commits.get(picking.id);
  const before = treeOf(git, parents[0]);
  return picking.kind === 'revert' ? { base: tree, ours, theirs: before } : { base: before, ours, theirs: tree };
}
function conflictMark(git, path, sides) {
  if (!sides) return git.index.has(path) ? 'UU' : 'DU';
  const [base, ours, theirs] = [sides.base, sides.ours, sides.theirs].map(tree => tree.has(path));
  return !ours ? 'DU' : !theirs ? 'UD' : base ? 'UU' : 'AA';
}
const CONFLICTS = { UU: 'both modified', AA: 'both added', DU: 'deleted by us', UD: 'deleted by them' };
const conflictLine = (git, path) => {
  const mark = conflictMark(git, path, conflictSides(git));
  return `CONFLICT (${{ UU: 'content', AA: 'add/add', DU: 'modify/delete', UD: 'modify/delete' }[mark]}): ${{ DU: `${relative(git, path)} deleted in HEAD`, UD: `${relative(git, path)} deleted in the other side` }[mark] ?? `Merge conflict in ${relative(git, path)}`}\n`;
};

// 名前の変更を見つける。Git と同じく、行の重なりが大きいほうの 50% 以上なら同じファイルとみなす。
function similarity(before, after) {
  if (before === after) return 100;
  const bytes = text => new TextEncoder().encode(text).length;
  const counts = new Map();
  for (const line of toLines(before)) counts.set(line, (counts.get(line) ?? 0) + 1);
  let kept = 0;
  for (const line of toLines(after)) if (counts.get(line)) { counts.set(line, counts.get(line) - 1); kept += bytes(line); }
  return Math.floor(kept * 100 / Math.max(bytes(before), bytes(after), 1));
}
// 戻り値は Map(新しい名前 → { from, score })。組み合わせが多すぎるときは、同じ内容だけを見る。
function renamesOf(before, after) {
  const gone = [...before.keys()].filter(path => !after.has(path) && before.get(path) !== '');
  const added = [...after.keys()].filter(path => !before.has(path) && after.get(path) !== '');
  const loose = gone.length * added.length <= 400;
  const pairs = added.flatMap(to => gone.map(from => ({ from, to, score: loose || before.get(from) === after.get(to) ? similarity(before.get(from), after.get(to)) : 0 })))
    .filter(pair => pair.score >= 50).sort((a, b) => b.score - a.score || byName(a.to, b.to) || byName(a.from, b.from));
  const found = new Map();
  const used = new Set();
  for (const { from, to, score } of pairs) if (!found.has(to) && !used.has(from)) { found.set(to, { from, score }); used.add(from); }
  return found;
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
  // 索引がすでに移り先と同じファイルは、作業ツリーも含めてそのまま残す（Git と同じ）。
  const paths = changedPaths(from, to).filter(path => git.index.get(path) !== to.get(path) || (!to.has(path) && work.has(path)));
  for (const path of paths) {
    const before = from.get(path);
    const blocked = state.nodes.get(path)?.type === 'directory'
      && [...work.keys()].some(item => item.startsWith(path + '/') && !paths.includes(item));
    let parentIsFile = false;
    for (let dir = parentOf(path); dir !== '/'; dir = parentOf(dir)) {
      if (state.nodes.get(dir)?.type === 'file' && !paths.includes(dir)) parentIsFile = true;
    }
    // 作業ツリーから消えているだけのファイルは、失う変更がないので作り直す（Git と同じ）。
    if (git.index.get(path) !== before || (work.has(path) && work.get(path) !== before) || blocked || parentIsFile) {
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

const mergeTrees = (git, ours, theirs, labels) =>
  mergeMaps(baseTree(git, ours, theirs), treeOf(git, ours), treeOf(git, theirs), labels);

function mergeMaps(base, a, b, labels) {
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

function moveHead(git, id, action = 'commit') {
  if (git.extra?.reflog.length) git.extra.reflog.push({ id, action });
  if (git.head.branch) git.branches.set(git.head.branch, id);
  else git.head = { detached: id };
}

function findCommit(git, name) {
  const [, base, suffix] = /^(.*?)((?:\^\d*|~\d*)*)$/.exec(name);
  let id = findBase(git, base);
  for (const [, mark, digits] of suffix.matchAll(/([~^])(\d*)/g)) {
    const count = digits === '' ? 1 : Number(digits);
    if (mark === '^') id = count === 0 ? id : git.commits.get(id)?.parents[count - 1] ?? null;
    else for (let n = 0; n < count && id; n += 1) id = git.commits.get(id).parents[0] ?? null;
  }
  return id ?? null;
}

// 枝・タグ・stash・reflog から、たどれるコミット。
const knownCommits = git => new Set([...git.branches.values(), ...(git.remote?.tracking.values() ?? []), headId(git),
  ...[...(git.extra?.tags.values() ?? [])].map(tag => tag.id), ...(git.extra?.reflog ?? []).map(item => item.id)].filter(Boolean).flatMap(id => [...ancestorsOf(git, id)]));

function findBase(git, name) {
  if (name === 'HEAD' || name === '@') return headId(git);
  if (git.branches.has(name)) return git.branches.get(name);
  if (git.extra?.tags.has(name)) return git.extra.tags.get(name).id;
  if (name === 'ORIG_HEAD') return git.extra?.original ?? null;
  const past = /^(?:HEAD)?@\{(\d+)\}$/.exec(name);
  if (past) return reflogOf(git)[Number(past[1])]?.id ?? null;
  const tracked = name.startsWith('origin/') ? git.remote?.tracking.get(name.slice(7)) : undefined;
  if (tracked) return tracked;
  if (!/^[0-9a-f]{4,16}$/.test(name)) return null;
  const hits = [...knownCommits(git)].filter(id => id.startsWith(name));
  return hits.length === 1 ? hits[0] : null;
}

// 新しい順。記録を始める前の分は、今の枝の履歴から補う。
function reflogOf(git) {
  const list = [...(git.extra?.reflog ?? [])].reverse();
  for (let id = list.length ? git.commits.get(list.at(-1).id)?.parents[0] : headId(git); id; id = git.commits.get(id).parents[0]) list.push({ id, action: 'commit: ' + git.commits.get(id).message.split('\n')[0] });
  return list;
}

// 履歴を書き換える操作の前に呼ぶ。元の位置を reflog と ORIG_HEAD に残す。
function remember(git) {
  const extra = extraOf(git);
  const id = headId(git);
  extra.original = id;
  if (id && extra.reflog.at(-1)?.id !== id) extra.reflog.push({ id, action: 'HEAD' });
  return id;
}

const short = id => id.slice(0, 7);
const PROJECT_URL = 'https://git.example.test/team/project.git';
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

// 主な枝以外への統合では、どこへ入れたかも記録に残る。
const intoOf = git => ['main', 'master'].includes(git.head.branch) ? '' : ` into ${git.head.branch ?? 'HEAD'}`;

// 競合したファイルの索引は、こちら側の内容のままにしておく。
function markConflicts(git, conflicts, ours) {
  git.conflicts = new Set(conflicts.keys());
  for (const path of conflicts.keys()) {
    const original = ours.get(path);
    if (original === undefined) git.index.delete(path);
    else git.index.set(path, original);
  }
  return [...conflicts.keys()].sort();
}

function startMerge(state, theirs, label, { fastForward = true, only = false, squash = false, message: given, source } = {}) {
  const { git } = state;
  const ours = headId(git);
  if (git.merge) return fail('MERGE_IN_PROGRESS');
  if (git.conflicts.size) return fail('UNMERGED_PATHS', [...git.conflicts][0]);
  if (git.extra?.picking?.id && git.extra.picking.kind === 'cherry-pick') return fail('PICK_IN_PROGRESS');
  if (ours && ancestorsOf(git, ours).has(theirs)) {
    return ok({ stdout: 'Already up to date.\n', data: { result: 'up_to_date' } });
  }
  if (git.extra?.picking?.id) return fail('PICK_IN_PROGRESS');
  if (!ours || (ancestorsOf(git, theirs).has(ours) && fastForward && !squash)) {
    const applied = applyTree(state, headTree(git), treeOf(git, theirs));
    if (applied.code !== 'OK') return applied;
    moveHead(git, theirs, `merge ${label}: Fast-forward`);
    return ok({ stdout: `Fast-forward to ${short(theirs)}\n`, data: { result: 'fast_forward', id: theirs } });
  }
  if (!mergeBase(git, ours, theirs)) return fail('UNRELATED_HISTORIES', label);
  if (only) return fail('NOT_FAST_FORWARD', label);
  if (changedPaths(headTree(git), git.index).length) return fail('DIRTY_INDEX');
  const { tree, conflicts } = mergeTrees(git, ours, theirs, { ours: 'HEAD', theirs: label });
  const applied = applyTree(state, headTree(git), tree);
  if (applied.code !== 'OK') return applied;
  if (conflicts.size) {
    if (!squash) git.merge = { id: theirs, label: source ? `${label} ${source}` : label };
    const names = markConflicts(git, conflicts, headTree(git));
    return ok({
      stdout: names.map(path => conflictLine(git, path)).join('')
        + 'Automatic merge failed; fix conflicts and then commit the result.\n',
      exitCode: 1, data: { result: 'conflict', conflicts: names },
    });
  }
  if (squash) return ok({ stdout: 'Squash commit -- not updating HEAD\n', data: { result: 'squashed' } });
  const message = given ?? `Merge ${source ? source + intoOf(git) : `${label.startsWith('origin/') ? 'remote-tracking branch' : git.extra?.tags.has(label) ? 'tag' : 'branch'} '${label}'${intoOf(git)}`}`;
  const id = createCommit(git, { parents: [ours, theirs], author: state.user, message, tree });
  moveHead(git, id, `merge ${label}`);
  git.commitNumber += 1;
  return ok({ stdout: `Merge made. ${short(id)}\n`, data: { result: 'merged', id } });
}

// 枝を1つだけ指定したときは、その枝の記録だけを新しくする（Git と同じ）。
function fetchRemote(git, only) {
  const before = [...git.remote.tracking].map(String).sort().join();
  if (only === undefined) git.remote.tracking = new Map(git.remote.branches);
  else git.remote.tracking.set(only, git.remote.branches.get(only));
  for (const [name, tag] of git.extra?.remoteTags ?? []) if (!git.extra.tags.has(name)) git.extra.tags.set(name, tag);
  return before !== [...git.remote.tracking].map(String).sort().join();
}

const previousPlace = git => (git.extra?.reflog ?? []).map(item => /^checkout: moving from (\S+) to/.exec(item.action)?.[1]).filter(Boolean).at(-1);

function checkout(state, name, { create = false, from, detach = false }) {
  const { git } = state;
  if (name === '-' && !create) {
    name = previousPlace(git);
    if (!name) return fail('REVISION_NOT_FOUND', '-');
    detach ||= !git.branches.has(name);
  }
  if (git.merge) return fail('MERGE_IN_PROGRESS');
  if (git.extra?.picking?.id || git.extra?.picking?.kind === 'rebase') return fail('PICK_IN_PROGRESS');
  if (git.conflicts.size) return fail('UNMERGED_PATHS', [...git.conflicts][0]);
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
  const left = git.head.branch ?? git.head.detached;
  const start = headId(git);
  if (head.branch && id) git.branches.set(head.branch, id);
  git.head = head;
  // どこから移ったかを残す（switch - で戻れる）。
  if (id) { const { reflog } = extraOf(git); if (!reflog.length && start) reflog.push({ id: start, action: 'HEAD' }); reflog.push({ id, action: `checkout: moving from ${left} to ${name}` }); }
  return ok({ stdout: `Switched to ${head.branch ? `branch '${name}'` : short(id)}\n`, data: { head } });
}

function restore(state, inputs, staged, from = null) {
  const { git } = state;
  if (staged && !headId(git)) return fail('NO_COMMITS');
  const source = from ?? (staged ? headTree(git) : git.index);
  const target = staged ? git.index : workTree(state);
  const selected = selectPaths(state, inputs, [...new Set([...source.keys(), ...(staged ? target.keys() : [])])]);
  if (selected.code !== 'OK') return selected;
  for (const path of selected.paths) {
    if (git.conflicts.has(path) && !(staged || from)) return fail('UNMERGED_PATHS', path);
    if (staged) git.conflicts.delete(path);
    if (!staged) {
      if (state.nodes.get(path)?.type === 'directory') return fail('WOULD_OVERWRITE', path);
      setWorkFile(state, path, source.get(path));
    } else if (source.has(path)) git.index.set(path, source.get(path));
    else git.index.delete(path);
  }
  return ok({ data: { paths: selected.paths } });
}

// 競合したファイルを、どちらか一方の内容にする。競合の解消には、このあと git add が要る。
function takeSide(state, side, inputs) {
  const { git } = state;
  const sides = conflictSides(git);
  if (!inputs.length || inputs[0].startsWith('-')) return fail('INVALID_ARGUMENT', inputs[0] ?? '--' + side);
  if (!sides) return fail('NO_MERGE');
  const selected = selectPaths(state, inputs, [...git.conflicts]);
  if (selected.code !== 'OK') return selected;
  const missing = selected.paths.find(path => !sides[side].has(path));
  if (missing) return fail('NO_VERSION', relative(git, missing));
  selected.paths.forEach(path => setWorkFile(state, path, sides[side].get(path)));
  return ok({ data: { paths: selected.paths } });
}

// 子が必ず親より先に並ぶ順。日時がないため、この順で表示する。
function historyOf(git, starts, firstOnly = false) {
  const order = [];
  const seen = new Set();
  const visit = [...starts].reverse().map(id => [id, false]);
  while (visit.length) {
    const [id, done] = visit.pop();
    if (done) { order.push(git.commits.get(id)); continue; }
    if (seen.has(id)) continue;
    seen.add(id);
    visit.push([id, true], ...git.commits.get(id).parents.slice(0, firstOnly ? 1 : undefined).map(parent => [parent, false]));
  }
  return order.reverse();
}

function decorate(git, id) {
  const names = [...(headId(git) === id ? [git.head.branch ? 'HEAD -> ' + git.head.branch : 'HEAD'] : []), ...[...(git.extra?.tags ?? [])].filter(([, tag]) => tag.id === id).map(([name]) => 'tag: ' + name),
    ...[...(git.remote?.tracking ?? [])].filter(([, other]) => other === id).map(([name]) => 'origin/' + name), ...[...git.branches].filter(([name, other]) => other === id && name !== git.head.branch).map(([name]) => name)];
  return names.length ? ` (${names.join(', ')})` : '';
}

function renderDiff(git, paths, before, after, kind) {
  if (kind === '--name-only') return paths.map(path => relative(git, path) + '\n').join('');
  if (kind === '--name-status') {
    const pick = tree => new Map(paths.filter(path => tree.has(path)).map(path => [path, tree.get(path)]));
    const renames = renamesOf(pick(before), pick(after));
    const moved = new Set([...renames.values()].map(item => item.from));
    return paths.filter(path => !moved.has(path)).map(path => renames.has(path) ? `R${String(renames.get(path).score).padStart(3, '0')}\t${relative(git, renames.get(path).from)}\t${relative(git, path)}\n`
      : `${{ added: 'A', deleted: 'D', modified: 'M' }[compare(before.get(path), after.get(path))]}\t${relative(git, path)}\n`).join('');
  }
  if (kind !== '--stat') return paths.map(path => unifiedDiff(relative(git, path), before.get(path), after.get(path))).join('');
  let [added, removed] = [0, 0];
  const rows = paths.map(path => {
    const lines = unifiedDiff('', before.get(path), after.get(path)).split('\n').slice(2);
    const [plus, minus] = ['+', '-'].map(sign => lines.filter(line => line.startsWith(sign)).length);
    added += plus;
    removed += minus;
    return ` ${relative(git, path)} | ${plus + minus} ${'+'.repeat(Math.min(plus, 30))}${'-'.repeat(Math.min(minus, 30))}\n`;
  });
  return paths.length ? rows.join('') + ` ${paths.length} file${paths.length > 1 ? 's' : ''} changed, ${added} insertions(+), ${removed} deletions(-)\n` : '';
}

function readCommitOptions(args) {
  const option = {};
  const messages = [];
  for (let i = 0; i < args.length; i += 1) {
    const word = args[i];
    if (word === '-m' || word === '-am' || word === '--message') { if (word === '-am') option.all = true; if (args[i + 1] === undefined) return { bad: word }; messages.push(args[i += 1]); }
    else if (word === '-a' || word === '--all') option.all = true;
    else if (word === '--amend') option.amend = true;
    else if (word === '--allow-empty') option.empty = true;
    else if (word === '-q' || word === '--quiet') option.quiet = true;
    else if (word === '--' || !word.startsWith('-')) { option.paths = args.slice(word === '--' ? i + 1 : i); break; }
    else if (word !== '--no-edit') return { bad: word };
  }
  return { ...option, ...(messages.length && { message: messages.join('\n\n') }) };
}

// 作業ツリーと索引を target に合わせる。管理していないファイルは残す。
function forceTree(state, target) {
  const { git } = state;
  for (const path of new Set([...git.index.keys(), ...git.conflicts])) if (!target.has(path)) setWorkFile(state, path, undefined);
  for (const [path, text] of target) {
    for (let dir = parentOf(path); dir !== '/'; dir = parentOf(dir)) if (state.nodes.get(dir)?.type === 'file') state.nodes.delete(dir);
    if (state.nodes.get(path)?.type === 'directory') { if (isWithin(path, state.cwd)) return fail('WOULD_OVERWRITE', path); descendantsOf(state, path).forEach(item => state.nodes.delete(item)); state.nodes.delete(path); }
    if (state.nodes.get(path)?.text !== text) setWorkFile(state, path, text);
  }
  git.index = new Map(target);
  git.conflicts = new Set();
  return ok();
}

// 統合や取り込みの途中の変更だけを戻す（git reset --merge）。始める前からの変更は残す。
function undoIndex(state) {
  const { git } = state;
  const head = headTree(git);
  const work = workTree(state);
  const paths = new Set([...changedPaths(head, git.index), ...git.conflicts]);
  for (const path of paths) if (!git.conflicts.has(path) && work.get(path) !== git.index.get(path)) return fail('WOULD_OVERWRITE', path);
  for (const path of paths) setWorkFile(state, path, head.get(path));
  git.index = new Map(head);
  git.conflicts = new Set();
  return ok();
}

// overlay は checkout の動き。もとの版にないファイルは消さずに、誤りとして知らせる。
function restoreFrom(state, id, inputs, { staged, work, overlay = false }) {
  const source = treeOf(state.git, id);
  const { git } = state;
  const selected = selectPaths(state, inputs, [...new Set([...source.keys(), ...(overlay ? [] : git.index.keys())])]);
  if (selected.code !== 'OK') return selected;
  for (const path of selected.paths) {
    if (work) setWorkFile(state, path, source.get(path));
    if (staged) { git.conflicts.delete(path); if (source.has(path)) git.index.set(path, source.get(path)); else git.index.delete(path); }
  }
  return ok({ data: { paths: selected.paths } });
}

// 取り込み（cherry-pick）、打ち消し（revert）、付け替え（rebase） ----------

// コミット済みになった。残りがなければ、途中の状態を終える。
function concludePick(git) {
  const picking = git.extra?.picking;
  if (!picking || picking.kind === 'rebase') { if (picking) picking.id = null; return; }
  picking.id = null;
  if (!picking.todo.length) git.extra.picking = null;
}

const subject = commit => commit.message.split('\n')[0];
function patchOf(git, { parents, tree }) {
  const before = treeOf(git, parents[0]);
  return changedPaths(before, tree).map(path => unifiedDiff(path, before.get(path), tree.get(path)).replace(/^@@.*$/gm, '@@')).join('');
}

// 1件を適用する。戻り値の result は committed・empty・conflict。
function pickOne(state, picking, id) {
  const { git } = state;
  const commit = git.commits.get(id);
  const before = treeOf(git, commit.parents[0]);
  const head = headId(git);
  const message = picking.kind === 'revert' ? `Revert "${subject(commit)}"\n\nThis reverts commit ${id}.` : commit.message;
  const author = picking.kind === 'revert' ? state.user : commit.author;
  if (picking.kind === 'rebase' && commit.parents[0] === head) {
    const moved = applyTree(state, headTree(git), commit.tree);
    if (moved.code !== 'OK') return moved;
    moveHead(git, id, 'rebase (pick): ' + subject(commit));
    return ok({ result: 'committed', id });
  }
  const label = `${short(id)} (${subject(commit)})`;
  const { tree, conflicts } = picking.kind === 'revert' ? mergeMaps(commit.tree, headTree(git), before, { ours: 'HEAD', theirs: 'parent of ' + label })
    : mergeMaps(before, headTree(git), commit.tree, { ours: 'HEAD', theirs: label });
  const ours = headTree(git);
  const applied = applyTree(state, ours, tree);
  if (applied.code !== 'OK') return applied;
  Object.assign(picking, { id, message, author });
  if (conflicts.size) return ok({ result: 'conflict', conflicts: markConflicts(git, conflicts, ours) });
  if (!changedPaths(ours, tree).length && (picking.kind !== 'rebase' || changedPaths(before, commit.tree).length)) return ok({ result: 'empty', id });
  const made = createCommit(git, { parents: [head].filter(Boolean), author, message, tree });
  moveHead(git, made, `${picking.kind}: ${message.split('\n')[0]}`);
  picking.id = null;
  return ok({ result: 'committed', id: made });
}

function runPicks(state) {
  const { git } = state;
  const { picking } = git.extra;
  let stdout = '';
  while (picking.todo.length) {
    const [id] = picking.todo;
    const done = pickOne(state, picking, id);
    if (done.code !== 'OK') return done;
    picking.todo = picking.todo.slice(1);
    if (done.result === 'conflict') {
      return ok({ stdout: stdout + done.conflicts.map(path => conflictLine(git, path)).join('') + `error: could not apply ${short(id)}... ${subject(git.commits.get(id))}\nResolve the conflicts, then run "git ${picking.kind} --continue".\n`, exitCode: 1, data: { result: 'conflict', conflicts: done.conflicts } });
    }
    if (done.result === 'empty') {
      if (picking.kind === 'rebase') { stdout += `dropping ${short(id)} -- patch contents already upstream\n`; picking.id = null; continue; }
      return ok({ stdout: stdout + `The previous ${picking.kind} is now empty. (git ${picking.kind} --skip)\n`, exitCode: 1, data: { result: 'empty' } });
    }
    stdout += `[${where(git)} ${short(done.id)}] ${subject(git.commits.get(done.id))}\n`;
  }
  const id = headId(git);
  if (picking.kind === 'rebase' && picking.branch) { git.branches.set(picking.branch, id); git.head = { branch: picking.branch }; stdout += `Successfully rebased and updated ${picking.branch}.\n`; }
  git.extra.picking = null;
  return ok({ stdout, data: { result: 'done', id } });
}

// kind の続行・中止・飛ばし。
function resumePicks(state, kind, action) {
  const { git } = state;
  const picking = git.extra?.picking;
  if (picking?.kind !== kind) return fail('NO_PICK', kind);
  if (action === '--abort') {
    const target = treeOf(git, picking.original);
    if (kind === 'rebase') {
      const undone = forceTree(state, target);
      if (undone.code !== 'OK') return undone;
      git.head = picking.branch ? { branch: picking.branch } : { detached: picking.original };
    } else {
      const undone = undoIndex(state);
      if (undone.code !== 'OK') return undone;
      const moved = applyTree(state, headTree(git), target);
      if (moved.code !== 'OK') return moved;
      moveHead(git, picking.original, kind + ' (abort)');
    }
    git.extra.picking = null;
    return ok();
  }
  if (action === '--skip') {
    const undone = kind === 'rebase' ? forceTree(state, headTree(git)) : undoIndex(state);
    if (undone.code !== 'OK') return undone;
    picking.id = null;
    return runPicks(state);
  }
  if (git.conflicts.size) return fail('UNMERGED_PATHS', [...git.conflicts][0]);
  if (kind === 'rebase' && changedPaths(git.index, new Map([...workTree(state)].filter(([path]) => git.index.has(path)))).length) return fail('DIRTY_WORK_TREE');
  const changed = changedPaths(headTree(git), git.index).length > 0;
  if (picking.id) {
    if (changed) {
      const id = createCommit(git, { parents: [headId(git)].filter(Boolean), author: picking.author, message: picking.message, tree: new Map(git.index) });
      moveHead(git, id, `${kind} (continue): ${picking.message.split('\n')[0]}`);
      git.commitNumber += 1;
    } else if (kind !== 'rebase') return fail('NOTHING_STAGED');
    picking.id = null;
  } else if (changed) return fail('DIRTY_INDEX');
  return runPicks(state);
}

const SEQUENCE = ['--continue', '--abort', '--skip'];
const pickCommand = kind => (state, args) => {
  const { git } = state;
  if (args.length === 1 && SEQUENCE.includes(args[0])) return resumePicks(state, kind, args[0]);
  const names = args.filter(arg => arg !== '--no-edit');
  if (!names.length || names.some(name => name.startsWith('-'))) return fail('INVALID_ARGUMENT', names[0] ?? kind);
  if (git.merge) return fail('MERGE_IN_PROGRESS');
  if (git.extra?.picking) return fail('PICK_IN_PROGRESS');
  if (!headId(git)) return fail('NO_COMMITS');
  if (git.conflicts.size) return fail('UNMERGED_PATHS', [...git.conflicts][0]);
  const todo = [];
  for (const name of names) {
    const range = /^(.+?)\.\.(.*)$/.exec(name);
    const ids = (range ? [range[1], range[2] || 'HEAD'] : [name]).map(item => findCommit(git, item));
    if (ids.includes(null)) return fail('REVISION_NOT_FOUND', name);
    if (!range) todo.push(ids[0]);
    else { const hidden = ancestorsOf(git, ids[0]); const list = historyOf(git, [ids[1]]).filter(({ id }) => !hidden.has(id)).map(({ id }) => id); todo.push(...(kind === 'revert' ? list : list.reverse())); }
  }
  const merge = todo.find(id => git.commits.get(id).parents.length > 1);
  if (merge) return fail('MERGE_COMMIT', short(merge));
  if (!todo.length) return fail('NOTHING_TO_MERGE', names[0]);
  if (changedPaths(headTree(git), git.index).length) return fail('DIRTY_INDEX');
  const original = remember(git);
  extraOf(git).picking = { kind, id: null, message: '', author: state.user, todo, onto: null, branch: null, original };
  git.commitNumber += 1;
  return runPicks(state);
};

function startRebase(state, upstream, onto = upstream) {
  const { git } = state;
  const head = headId(git);
  if (git.merge) return fail('MERGE_IN_PROGRESS');
  if (git.extra?.picking) return fail('PICK_IN_PROGRESS');
  if (!head) return fail('NO_COMMITS');
  const tracked = new Map([...workTree(state)].filter(([path]) => git.index.has(path)));
  if (git.conflicts.size || changedPaths(headTree(git), git.index).length || changedPaths(git.index, tracked).length) return fail('DIRTY_WORK_TREE');
  const known = ancestorsOf(git, upstream);
  const own = historyOf(git, [head]).filter(({ id }) => !known.has(id)).reverse();
  const linear = own.every(({ parents }) => parents.length < 2);
  if (linear && ancestorsOf(git, head).has(onto) && (own.length ? own[0].parents[0] === onto : head === onto)) return ok({ stdout: 'Current branch is up to date.\n', data: { result: 'up_to_date' } });
  // 相手側にすでに同じ変更があるコミットは外す。
  const mine = ancestorsOf(git, head);
  const applied = new Set([...known].filter(id => !mine.has(id)).map(id => git.commits.get(id)).filter(({ parents }) => parents.length < 2).map(commit => patchOf(git, commit)).filter(Boolean));
  const todo = own.filter(commit => commit.parents.length < 2 && !applied.has(patchOf(git, commit))).map(({ id }) => id);
  const original = remember(git);
  const { branch = null } = git.head;
  const moved = applyTree(state, headTree(git), treeOf(git, onto));
  if (moved.code !== 'OK') return moved;
  git.head = { detached: onto };
  git.extra.reflog.push({ id: onto, action: 'rebase (start)' });
  git.extra.picking = { kind: 'rebase', id: null, message: '', author: state.user, todo, onto, branch, original };
  git.commitNumber += 1;
  return runPicks(state);
}

// 退避（stash） ----------------------------------------------------------

function applyStash(state, entry, withIndex) {
  const { git } = state;
  if (git.conflicts.size) return fail('UNMERGED_PATHS', [...git.conflicts][0]);
  const base = treeOf(git, entry.base);
  const ours = new Map(git.index);
  for (const path of entry.untracked.keys()) if (state.nodes.has(path)) return fail('WOULD_OVERWRITE', path);
  let staged = null;
  if (withIndex && changedPaths(base, entry.index).length) {
    const merged = mergeMaps(base, ours, entry.index, { ours: '', theirs: '' });
    if (merged.conflicts.size) return fail('MERGE_CONFLICT', [...merged.conflicts.keys()][0]);
    staged = merged.tree;
  }
  const { tree, conflicts } = mergeMaps(base, ours, entry.work, { ours: 'Updated upstream', theirs: 'Stashed changes' });
  const applied = applyTree(state, ours, tree);
  if (applied.code !== 'OK') return applied;
  for (const [path, text] of entry.untracked) setWorkFile(state, path, text);
  if (conflicts.size) {
    const names = markConflicts(git, conflicts, ours);
    return ok({ stdout: names.map(path => conflictLine(git, path)).join('') + 'The stash entry is kept in case you need it again.\n', exitCode: 1, data: { result: 'conflict', conflicts: names } });
  }
  // 新しいファイルだけは、追加した状態のままにする。
  git.index = staged ?? new Map([...ours, ...[...tree].filter(([path]) => !ours.has(path))]);
  return ok({ data: { result: 'applied' } });
}

function stash(state, args) {
  const { git } = state;
  const [verb = 'push', ...rest] = args[0]?.startsWith('-') ? ['push', ...args] : args;
  const list = git.extra?.stash ?? [];
  const pickEntry = name => { const found = /^(?:stash@\{)?(\d+)\}?$/.exec(name ?? '0'); return found ? Number(found[1]) : -1; };
  if (verb === 'list') return ok({ stdout: list.map(({ message }, n) => `stash@{${n}}: ${message}\n`).join(''), data: { entries: list.map(({ message }) => message) } });
  if (verb === 'clear') { if (list.length) git.extra.stash = []; return ok(); }
  if (verb === 'push' || verb === 'save') {
    const at = rest.indexOf('-m');
    const named = at >= 0 ? rest[at + 1] : verb === 'save' ? rest.filter(arg => !arg.startsWith('-')).join(' ') || undefined : undefined;
    const untracked = rest.includes('-u') || rest.includes('--include-untracked');
    const odd = rest.find((arg, n) => !['-u', '--include-untracked', '-m'].includes(arg) && !(at >= 0 && n === at + 1) && verb !== 'save');
    if (odd || (at >= 0 && !named)) return fail('INVALID_ARGUMENT', odd ?? '-m');
    const head = headId(git);
    if (!head) return fail('NO_COMMITS');
    if (git.conflicts.size) return fail('UNMERGED_PATHS', [...git.conflicts][0]);
    const work = new Map([...workTree(state)].filter(([path]) => git.index.has(path) || headTree(git).has(path)));
    const ignored = ignoredPaths(state);
    const extra = new Map(untracked ? [...workTree(state)].filter(([path]) => !git.index.has(path) && !headTree(git).has(path) && !ignored.has(path)) : []);
    if (!changedPaths(headTree(git), git.index).length && !changedPaths(git.index, work).length && !extra.size) return ok({ stdout: 'No local changes to save\n', data: { result: 'nothing' } });
    const message = named ? `On ${git.head.branch ?? '(no branch)'}: ${named}` : `WIP on ${git.head.branch ?? '(no branch)'}: ${short(head)} ${subject(git.commits.get(head))}`;
    extraOf(git).stash.unshift({ base: head, index: new Map(git.index), work, untracked: extra, message });
    for (const path of extra.keys()) setWorkFile(state, path, undefined);
    const cleared = forceTree(state, headTree(git));
    if (cleared.code !== 'OK') return cleared;
    git.merge = null;
    concludePick(git);
    return ok({ stdout: `Saved working directory and index state ${message}\n`, data: { result: 'saved' } });
  }
  const withIndex = rest.includes('--index');
  const names = rest.filter(arg => !['--index', '-p'].includes(arg));
  const at = pickEntry(names[0]);
  if (!['pop', 'apply', 'drop', 'show'].includes(verb) || names.length > 1) return fail('INVALID_ARGUMENT', verb);
  if (!list[at]) return fail('REVISION_NOT_FOUND', names[0] ?? 'stash@{0}');
  if (verb === 'show') {
    const before = treeOf(git, list[at].base);
    return ok({ stdout: renderDiff(git, changedPaths(before, list[at].work), before, list[at].work, rest.includes('-p') ? undefined : '--stat') });
  }
  const result = verb === 'drop' ? ok() : applyStash(state, list[at], withIndex);
  if (result.code !== 'OK' || result.exitCode || verb === 'apply') return result;
  list.splice(at, 1);
  return { ...result, stdout: `Dropped stash@{${at}}\n` };
}

function pushTags(git, names) {
  const extra = extraOf(git);
  const clash = names.find(name => extra.remoteTags.has(name) && extra.remoteTags.get(name).id !== extra.tags.get(name).id);
  if (clash) return fail('ALREADY_EXISTS', clash);
  const fresh = names.filter(name => !extra.remoteTags.has(name));
  fresh.forEach(name => extra.remoteTags.set(name, extra.tags.get(name)));
  return ok({ stdout: fresh.length ? fresh.map(name => ` * [new tag]  ${name}\n`).join('') : 'Everything up-to-date\n', data: { tags: fresh } });
}

// 2つの版が、それぞれ相手にないコミットをいくつ持つか。
function apart(git, ours, theirs) {
  const [mine, other] = [ancestorsOf(git, ours), ancestorsOf(git, theirs)];
  return [[...mine].filter(id => !other.has(id)).length, [...other].filter(id => !mine.has(id)).length];
}

const subcommands = {
  status(state, args) {
    const words = args.flatMap(arg => /^-[sb]{2,}$/.test(arg) ? [...arg.slice(1)].map(char => '-' + char) : [arg]);
    const odd = words.find(arg => !['-s', '--short', '--porcelain', '-b', '--branch', '-uall', '--untracked-files=all', '-u'].includes(arg));
    if (odd !== undefined) return fail('INVALID_ARGUMENT', odd);
    const brief = words.some(arg => ['-s', '--short', '--porcelain'].includes(arg));
    const every = words.some(arg => ['-uall', '--untracked-files=all', '-u'].includes(arg));
    const { git } = state;
    const entries = status(state);
    const renames = renamesOf(headTree(git), git.index);
    const moved = new Set([...renames.values()].map(item => item.from));
    const name = entry => (entry.indexChange === 'added' && renames.has(entry.path) ? relative(git, renames.get(entry.path).from) + ' -> ' : '') + relative(git, entry.path);
    // 中のファイルが1つも管理されていないフォルダーは、Git と同じく、名前だけを出す。
    const tracked = [...git.index.keys(), ...headTree(git).keys(), ...git.conflicts];
    const folded = entry => {
      if (every) return relative(git, entry.path);
      for (let dir = parentOf(entry.path), top = null; ; dir = parentOf(dir)) {
        if (dir === git.root || tracked.some(path => isWithin(dir, path))) return top ? relative(git, top) + '/' : relative(git, entry.path);
        top = dir;
      }
    };
    const loose = [...new Set(entries.filter(entry => entry.workTreeChange === 'untracked').map(folded))].sort();
    const upstream = git.head.branch && git.remote?.tracking.get(git.head.branch);
    const [ahead, behind] = upstream && headId(git) ? apart(git, headId(git), upstream) : [0, 0];
    const sides = git.conflicts.size ? conflictSides(git) : null;
    if (brief) {
      const mark = { none: ' ', added: 'A', modified: 'M', deleted: 'D' };
      const line = entry => `${entry.conflicted ? conflictMark(git, entry.path, sides) : (entry.indexChange === 'added' && renames.has(entry.path) ? 'R' : mark[entry.indexChange]) + mark[entry.workTreeChange]} ${name(entry)}\n`;
      // 改名した元のファイルは、新しい名前の行にまとめる。同じ名前で作り直したものは、管理外として出す。
      const shown = entries.filter(entry => entry.workTreeChange !== 'untracked' && !moved.has(entry.path));
      const again = entries.filter(entry => entry.indexChange === 'deleted' && entry.workTreeChange === 'added' && !entry.conflicted);
      const gap = [ahead && `ahead ${ahead}`, behind && `behind ${behind}`].filter(Boolean).join(', ');
      const heading = words.some(arg => ['-b', '--branch'].includes(arg)) ? `## ${!headId(git) ? 'No commits yet on ' : ''}${git.head.branch ?? 'HEAD (no branch)'}${upstream ? `...origin/${git.head.branch}${gap && ` [${gap}]`}` : ''}\n` : '';
      const plain = entry => again.includes(entry) ? { ...entry, workTreeChange: 'none' } : entry;
      return ok({ stdout: heading + shown.map(plain).map(line).join('') + [...new Set([...loose, ...again.map(entry => relative(git, entry.path))])].sort().map(path => `?? ${path}\n`).join(''), data: { entries } });
    }
    const section = (title, rows) => rows.length ? title + ':\n' + rows.map(row => '  ' + row + '\n').join('') : '';
    const calm = entries.filter(entry => !entry.conflicted);
    const many = count => `${count} commit${count === 1 ? '' : 's'}`;
    const stdout = `On ${git.head.branch ? 'branch ' : ''}${where(git)}\n`
      + (!upstream || !headId(git) ? '' : ahead && behind ? `Your branch and 'origin/${git.head.branch}' have diverged,\nand have ${ahead} and ${behind} different commits each, respectively.\n`
        : ahead ? `Your branch is ahead of 'origin/${git.head.branch}' by ${many(ahead)}.\n` : behind ? `Your branch is behind 'origin/${git.head.branch}' by ${many(behind)}, and can be fast-forwarded.\n` : `Your branch is up to date with 'origin/${git.head.branch}'.\n`)
      + (git.merge ? 'You are in the middle of a merge.\n' : '')
      + (git.extra?.picking ? `You are in the middle of a ${git.extra.picking.kind}. (git ${git.extra.picking.kind} --continue / --skip / --abort)\n` : '')
      + section('Unmerged paths', entries.filter(entry => entry.conflicted).map(entry => `${CONFLICTS[conflictMark(git, entry.path, sides)]}: ${relative(git, entry.path)}`))
      + section('Changes to be committed', calm.filter(entry => entry.indexChange !== 'none' && !moved.has(entry.path))
        .map(entry => `${entry.indexChange === 'added' && renames.has(entry.path) ? 'renamed' : entry.indexChange}: ${name(entry)}`))
      + section('Changes not staged for commit', calm.filter(entry => !['none', 'untracked'].includes(entry.workTreeChange))
        .map(entry => `${entry.workTreeChange}: ${name(entry)}`))
      + section('Untracked files', loose)
      + (entries.length ? '' : 'nothing to commit, working tree clean\n');
    return ok({ stdout, data: { entries } });
  },

  diff(state, args) {
    const { git } = state;
    const flags = args.filter(arg => ['--name-only', '--stat', '--name-status', '--check'].includes(arg));
    const list = args.filter(arg => !flags.includes(arg) && !['--staged', '--cached'].includes(arg));
    const staged = list.length + flags.length < args.length;
    // 先頭から、版として読める引数を最大2つまで版とみなす。-- より後ろはパス。
    const split = list.indexOf('--');
    const candidates = split < 0 ? list : list.slice(0, split);
    const revisions = [];
    for (const word of candidates) {
      const range = /^(.*?)(\.{2,3})(.*)$/.exec(word);
      const pair = range && [range[1] || 'HEAD', range[3] || 'HEAD'].map(name => findCommit(git, name));
      if (pair && pair.every(Boolean) && !revisions.length) { revisions.push(range[2] === '...' ? mergeBase(git, ...pair) : pair[0], pair[1]); break; }
      const id = resolvePath(state, word).node && split < 0 && !git.branches.has(word) ? null : findCommit(git, word);
      if (!id || revisions.length === 2) break;
      revisions.push(id);
    }
    const used = candidates.some(word => word.includes('..') && revisions.length === 2) ? 1 : revisions.length;
    const inputs = [...candidates.slice(used), ...(split < 0 ? [] : list.slice(split + 1))];
    if (inputs.some(input => input.startsWith('-'))) return fail('INVALID_ARGUMENT', inputs[0]);
    if (split >= 0 && candidates.length > used) return fail('REVISION_NOT_FOUND', candidates[used]);
    const before = revisions.length ? treeOf(git, revisions[0]) : staged ? headTree(git) : git.index;
    const after = revisions.length === 2 ? treeOf(git, revisions[1]) : staged ? git.index : workTree(state);
    const known = [...new Set([...before.keys(), ...(staged || revisions.length === 2 ? after.keys() : revisions.length ? git.index.keys() : [])])];
    const selected = inputs.length ? selectPaths(state, inputs, known) : ok({ paths: known.sort() });
    if (selected.code !== 'OK') return selected;
    const paths = selected.paths.filter(path => before.get(path) !== after.get(path));
    if (flags.includes('--check')) {
      // 消し忘れた競合の印と、行末の空白。増えた行だけを見る。
      const found = paths.filter(path => after.has(path)).flatMap(path => {
        const [old, now] = [toLines(before.get(path) ?? ''), toLines(after.get(path))];
        const kept = new Set(matchLines(old, now).map(pair => pair[1]));
        return now.flatMap((line, n) => kept.has(n) ? [] : /^(<{7} |={7}$|>{7} )/m.test(line.trimEnd() + ' ') || /^={7}\s*$/.test(line) ? [`${relative(git, path)}:${n + 1}: leftover conflict marker\n`]
          : /[ \t\r]\n?$/.test(line) ? [`${relative(git, path)}:${n + 1}: trailing whitespace.\n+${line.replace(/\n?$/, '\n')}`] : []);
      });
      return ok({ stdout: found.join(''), data: { paths }, ...(found.length && { exitCode: 2 }) });
    }
    return ok({
      stdout: renderDiff(git, paths, before, after, flags[0]), data: { paths },
    });
  },

  add(state, args) {
    const { git } = state;
    const all = args.length === 1 && ['-A', '--all', '-u'].includes(args[0]);
    if (args.length === 0 || (!all && args.some(arg => arg.startsWith('-')))) return fail('INVALID_ARGUMENT', args[0]);
    const work = workTree(state);
    const ignored = ignoredPaths(state);
    for (const input of all ? [] : args) { const found = resolvePath(state, input); if (found.code === 'OK' && ignored.has(found.path)) return fail('IGNORED', input); }
    const known = [...new Set([...work.keys(), ...git.index.keys(), ...git.conflicts])].filter(path => !ignored.has(path) && (args[0] !== '-u' || git.index.has(path) || git.conflicts.has(path)));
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
    const option = readCommitOptions(args);
    const picking = git.extra?.picking?.id ? git.extra.picking : null;
    const defaulted = (git.merge || picking || option.amend) && option.message === undefined;
    if (option.bad !== undefined || (!defaulted && !option.message?.trim())) return fail('INVALID_ARGUMENT', option.bad ?? '-m');
    if (option.amend && (git.merge || picking)) return fail(git.merge ? 'MERGE_IN_PROGRESS' : 'PICK_IN_PROGRESS');
    // 場所を指定したコミットは、そのファイルの今の内容だけを入れ、ほかの add 済みの変更は残す。
    let tree = null;
    if (option.paths) {
      const wrong = option.paths.find(word => word.startsWith('-'));
      if (option.all || wrong || !option.paths.length) return fail('INVALID_ARGUMENT', wrong ?? option.paths[0] ?? '--');
      if (git.merge || picking) return fail(git.merge ? 'MERGE_IN_PROGRESS' : 'PICK_IN_PROGRESS');
      const chosen = selectPaths(state, option.paths, [...new Set([...git.index.keys(), ...headTree(git).keys()])]);
      if (chosen.code !== 'OK') return chosen;
      const work = workTree(state);
      tree = new Map(headTree(git));
      for (const path of chosen.paths) for (const target of [tree, git.index]) if (work.has(path)) target.set(path, work.get(path)); else target.delete(path);
      chosen.paths.forEach(path => git.conflicts.delete(path));
    }
    if (option.all) { const added = subcommands.add(state, ['-u']); if (added.code !== 'OK') return added; }
    // 場所を指定したときは、ほかのファイルの競合（stash を戻したときなど）が残っていても記録できる。
    if (git.conflicts.size && !option.paths) return fail('UNMERGED_PATHS', [...git.conflicts][0]);
    const last = option.amend ? git.commits.get(headId(git)) : null;
    if (option.amend && !last) return fail('NO_COMMITS');
    const compared = last ? treeOf(git, last.parents[0]) : headTree(git);
    if (!git.merge && !option.empty && (last?.parents.length ?? 0) < 2 && changedPaths(compared, tree ?? git.index).length === 0) return fail('NOTHING_STAGED');
    const parents = last ? last.parents : [headId(git), git.merge?.id].filter(Boolean);
    const message = option.message ?? last?.message ?? picking?.message ?? `Merge ${/^\S+ branch '/.test(git.merge.label) ? git.merge.label.slice(git.merge.label.indexOf(' ') + 1) + intoOf(git) : `${git.merge.label.startsWith('origin/') ? 'remote-tracking branch' : 'branch'} '${git.merge.label}'${intoOf(git)}`}`;
    if (last) remember(git);
    const id = createCommit(git, { parents, author: last?.author ?? picking?.author ?? state.user, message, tree: tree ?? new Map(git.index) });
    moveHead(git, id, last ? 'commit (amend)' : 'commit');
    git.merge = null;
    concludePick(git);
    git.commitNumber += 1;
    return ok({
      stdout: option.quiet ? '' : `[${where(git)} ${short(id)}] ${message}\n`, data: { commitNumber: git.commitNumber, id },
    });
  },

  log(state, args) {
    const { git } = state;
    const option = { limit: Infinity, starts: [], exclude: [] };
    const divide = args.indexOf('--');
    const words = divide < 0 ? args : args.slice(0, divide);
    const paths = divide < 0 ? [] : args.slice(divide + 1);
    for (let i = 0; i < words.length; i += 1) {
      const word = words[i];
      const number = /^-(\d+)$/.exec(word) ?? /^-n(\d+)$/.exec(word);
      if (['--oneline', '--all', '-p', '--patch', '--stat', '--graph', '--name-only', '--decorate', '--merges', '--no-merges', '--first-parent', '--reverse'].includes(word)) option[word.replace(/^-+/, '').replace('patch', 'p')] = true;
      else if (number) option.limit = Number(number[1]);
      else if (word === '-n' && /^\d+$/.test(words[i + 1] ?? '')) option.limit = Number(words[i += 1]);
      else if (word.startsWith('--author=')) option.author = word.slice(9);
      else if (word.startsWith('--grep=')) option.grep = word.slice(7);
      else if (/^--(format=|pretty=t?format:)/.test(word)) {
        option.format = word.replace(/^--(format=|pretty=)(t?format:)?/, '');
        option.joined = /^--(format=|pretty=)format:/.test(word);
        if (/%(?!an|[Hhsn%Pp])/.test(option.format.replaceAll('%%', ''))) return fail('INVALID_ARGUMENT', word);
      }
      else if (word.startsWith('-')) return fail('INVALID_ARGUMENT', word);
      else {
        const range = /^(.*?)\.\.(.*)$/.exec(word);
        const names = range ? [range[1] || 'HEAD', range[2] || 'HEAD'] : [word.replace(/^\^/, '')];
        const ids = names.map(name => findCommit(git, name));
        const missing = names[ids.indexOf(null)];
        if (missing !== undefined) {
          if (!range && resolvePath(state, word).node) { paths.push(...words.slice(i)); break; }
          return fail('REVISION_NOT_FOUND', missing);
        }
        if (range || word.startsWith('^')) option.exclude.push(ids[0]);
        if (range || !word.startsWith('^')) option.starts.push(ids.at(-1));
      }
    }
    if (option.all) option.starts.push(...[...git.branches].sort().map(([, id]) => id), ...(git.remote?.tracking.values() ?? []), ...[...(git.extra?.tags.values() ?? [])].map(tag => tag.id));
    if (!option.starts.length) { if (!headId(git)) return fail('NO_COMMITS'); option.starts.push(headId(git)); }
    const hidden = new Set(option.exclude.flatMap(id => [...ancestorsOf(git, id)]));
    const known = [...new Set([...git.commits.values()].flatMap(commit => [...commit.tree.keys()]))];
    const selected = paths.length ? selectPaths(state, paths, known) : null;
    if (selected && selected.code !== 'OK') return selected;
    let commits = historyOf(git, option.starts, option['first-parent']).filter(({ id }) => !hidden.has(id));
    if (selected) commits = commits.filter(({ parents, tree }) => parents.length < 2 && selected.paths.some(path => treeOf(git, parents[0]).get(path) !== tree.get(path)));
    commits = commits.filter(({ author, message, parents }) => (!option.author || author.includes(option.author)) && (!option.grep || message.includes(option.grep)) && (!option.merges || parents.length > 1) && (!option['no-merges'] || parents.length < 2)).slice(0, option.limit);
    if (option.reverse) commits.reverse();
    const mark = option.graph ? '* ' : '';
    const names = id => option.decorate ? decorate(git, id) : '';
    const changes = ({ parents, tree }) => {
      const kind = option.p ? undefined : option.stat ? '--stat' : option['name-only'] ? '--name-only' : null;
      if (kind === null || parents.length > 1) return '';
      const before = treeOf(git, parents[0]);
      return renderDiff(git, changedPaths(before, tree), before, tree, kind);
    };
    const fill = ({ id, parents, author, message }) => option.format.replace(/%(an|.)/g, (_, key) => ({ H: id, h: short(id), s: message.split('\n')[0], an: author, n: '\n', P: parents.join(' '), p: parents.map(short).join(' '), '%': '%' })[key]);
    return ok({
      stdout: commits.map((commit, n) => {
        const body = changes(commit);
        if (option.format !== undefined) return fill(commit) + (option.joined && n === commits.length - 1 && !body ? '' : '\n') + (body ? '\n' + body : '');
        return option.oneline ? `${mark}${short(commit.id)}${names(commit.id)} ${commit.message.split('\n')[0]}\n${body}`
          : `${mark}commit ${commit.id}${names(commit.id)}\nAuthor: ${commit.author}\n\n${commit.message.split('\n').map(line => '    ' + line + '\n').join('')}\n${body}${body ? '\n' : ''}`;
      }).join(''),
      data: { commits: commits.map(({ id, parents, author, message }) => ({ id, parents, author, message })) },
    });
  },

  branch(state, args) {
    const { git } = state;
    if (args.length === 1 && args[0] === '--show-current') return ok({ stdout: git.head.branch ? git.head.branch + '\n' : '' });
    if (args.length === 1 && ['-v', '-vv'].includes(args[0])) {
      const rows = [...(git.head.branch ? [] : [[`(HEAD detached at ${short(git.head.detached)})`, git.head.detached]]), ...[...git.branches].sort((a, b) => byName(a[0], b[0]))];
      const width = Math.max(0, ...rows.map(([name]) => name.length));
      return ok({ stdout: rows.map(([name, id]) => {
        const upstream = git.branches.has(name) ? git.remote?.tracking.get(name) : undefined;
        const [ahead, behind] = upstream ? apart(git, id, upstream) : [0, 0];
        const gap = [ahead && `ahead ${ahead}`, behind && `behind ${behind}`].filter(Boolean).join(', ');
        const note = !upstream ? '' : args[0] === '-vv' ? ` [origin/${name}${gap && ': ' + gap}]` : gap && ` [${gap}]`;
        return `${name === git.head.branch || id === git.head.detached ? '*' : ' '} ${name.padEnd(width)} ${short(id)}${note} ${subject(git.commits.get(id))}\n`;
      }).join(''), data: { branches: [...git.branches.keys()].sort() } });
    }
    if (args[0] === '-m' || args[0] === '-M') {
      const [from, to] = args.length === 2 ? [git.head.branch, args[1]] : args.slice(1);
      if (args.length < 2 || args.length > 3 || !isBranchName(to)) return fail('INVALID_ARGUMENT', to ?? args[0]);
      if (!from || (!git.branches.has(from) && from !== git.head.branch)) return fail('REVISION_NOT_FOUND', from ?? 'HEAD');
      if (git.branches.has(to) && to !== from && args[0] === '-m') return fail('ALREADY_EXISTS', to);
      const id = git.branches.get(from);
      git.branches.delete(from);
      if (id) git.branches.set(to, id);
      if (git.head.branch === from) git.head = { branch: to };
      return ok();
    }
    if (args.length === 1 && ['--merged', '--no-merged', '-r'].includes(args[0])) {
      const reachable = ancestorsOf(git, headId(git));
      const names = args[0] === '-r' ? [...(git.remote?.tracking.keys() ?? [])].sort().map(name => 'origin/' + name) : [...git.branches].filter(([, id]) => reachable.has(id) === (args[0] === '--merged')).map(([name]) => name).sort();
      return ok({ stdout: names.map(name => `${name === git.head.branch ? '*' : ' '} ${name}\n`).join(''), data: { branches: names } });
    }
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
      if (args[0] === '-D' && !ancestorsOf(git, headId(git)).has(id)) { remember(git); git.extra.reflog.splice(-1, 0, { id, action: `branch ${args[1]} deleted` }); }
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
    const { git } = state;
    if (args[0] === '--') return args.length > 1 ? restore(state, args.slice(1), false) : fail('INVALID_ARGUMENT', '--');
    if (['--ours', '--theirs'].includes(args[0])) return takeSide(state, args[0].slice(2), args.slice(1).filter(arg => arg !== '--'));
    const divide = args.indexOf('--');
    const from = divide === 1 ? findCommit(git, args[0]) : null;
    if (divide === 1) return !from ? fail('REVISION_NOT_FOUND', args[0]) : args.length > 2 ? restoreFrom(state, from, args.slice(2), { staged: true, work: true, overlay: true }) : fail('INVALID_ARGUMENT', '--');
    const create = args[0] === '-b';
    const rest = create ? args.slice(1) : args;
    if (rest.length < 1 || rest.length > (create ? 2 : 1)) return fail('INVALID_ARGUMENT', args[0]);
    return checkout(state, rest[0], { create, detach: true, from: rest[1] });
  },

  restore(state, args) {
    if (['--ours', '--theirs'].includes(args[0])) return takeSide(state, args[0].slice(2), args.slice(1).filter(arg => arg !== '--'));
    const at = args.findIndex(arg => arg === '-s' || arg === '--source');
    const source = at >= 0 ? args[at + 1] : args.find(arg => arg.startsWith('--source='))?.slice(9);
    const inputs = args.filter((arg, n) => !['--staged', '-S', '--worktree', '-W', '--'].includes(arg) && !arg.startsWith('--source=') && (at < 0 || (n !== at && n !== at + 1)));
    const staged = args.includes('--staged') || args.includes('-S');
    const work = !staged || args.includes('--worktree') || args.includes('-W');
    if (inputs.length === 0 || inputs[0].startsWith('-')) return fail('INVALID_ARGUMENT', args[0]);
    if (source === undefined && staged !== work) return restore(state, inputs, staged);
    const id = findCommit(state.git, source ?? 'HEAD');
    return id ? restoreFrom(state, id, inputs, { staged, work }) : fail('REVISION_NOT_FOUND', source ?? 'HEAD');
  },

  merge(state, args) {
    const { git } = state;
    if (args[0] === '--continue' && args.length === 1) return git.merge ? subcommands.commit(state, []) : fail('NO_MERGE');
    if (args[0] !== '--abort') {
      const at = args.indexOf('-m');
      const message = at < 0 ? undefined : args[at + 1];
      const rest = args.filter((arg, n) => !['--no-ff', '--ff-only', '--squash', '--no-edit'].includes(arg) && (at < 0 || (n !== at && n !== at + 1)));
      if (rest.length !== 1 || (at >= 0 && !message?.trim())) return fail('INVALID_ARGUMENT', args[0]);
      const id = findCommit(git, rest[0]);
      return id ? startMerge(state, id, rest[0], { fastForward: !args.includes('--no-ff'), only: args.includes('--ff-only'), squash: args.includes('--squash'), message }) : fail('REVISION_NOT_FOUND', rest[0]);
    }
    if (args.length !== 1) return fail('INVALID_ARGUMENT', args[0]);
    if (!git.merge) return fail('NO_MERGE');
    const undone = undoIndex(state);
    if (undone.code === 'OK') git.merge = null;
    return undone;
  },

  fetch(state, args) {
    const rest = args.filter(arg => !['--prune', '-p', '--tags', '--all'].includes(arg));
    if (rest.length > 2 || rest[1]?.startsWith('-') || (rest.length && rest[0] !== 'origin')) return fail('INVALID_ARGUMENT', rest[0]);
    if (!state.git.remote) return fail('NO_REMOTE');
    if (rest[1] && !state.git.remote.branches.has(rest[1])) return fail('REVISION_NOT_FOUND', 'origin/' + rest[1]);
    return ok({ data: { updated: fetchRemote(state.git, rest[1]) } });
  },

  pull(state, args) {
    const { git } = state;
    if (!git.remote) return fail('NO_REMOTE');
    const rebase = args.includes('--rebase');
    const only = args.includes('--ff-only');
    const rest = args.filter(arg => !['--rebase', '--no-rebase', '--ff-only', '--no-edit'].includes(arg));
    if (rest.length > 2 || (rest.length && rest[0] !== 'origin')) return fail('INVALID_ARGUMENT', rest[0]);
    const name = rest[1] ?? git.head.branch;
    if (!name) return fail('BRANCH_EXPECTED');
    if (git.merge) return fail('MERGE_IN_PROGRESS');
    if (!git.remote.branches.has(name)) return fail('REVISION_NOT_FOUND', 'origin/' + name);
    fetchRemote(git, rest[1]);
    return rebase ? startRebase(state, git.remote.tracking.get(name)) : startMerge(state, git.remote.tracking.get(name), 'origin/' + name, { only, source: `branch '${name}' of ${git.extra?.url ?? PROJECT_URL}` });
  },

  push(state, args) {
    const { git } = state;
    const force = args.find(arg => ['-f', '--force', '--force-with-lease'].includes(arg));
    const flags = ['-u', '--set-upstream', '--tags', '--delete', '-d', ...(force ? [force] : [])];
    const rest = args.filter(arg => !flags.includes(arg));
    if (!git.remote) return fail('NO_REMOTE');
    if (rest.length > 2 || rest.some(arg => arg.startsWith('-')) || (rest.length && rest[0] !== 'origin')) {
      return fail('INVALID_ARGUMENT', rest[0]);
    }
    if (args.includes('--tags') || git.extra?.tags.has(rest[1])) return pushTags(git, args.includes('--tags') ? [...(git.extra?.tags.keys() ?? [])] : [rest[1]]);
    if (args.includes('--delete') || args.includes('-d')) {
      if (!git.remote.branches.has(rest[1])) return fail('REVISION_NOT_FOUND', rest[1]);
      if (git.remote.protected.includes(rest[1])) return fail('PROTECTED_BRANCH', rest[1]);
      if (git.remote.pulls.some(pull => [pull.source, pull.target].includes(rest[1]))) return fail('REFUSED', rest[1]);
      git.remote.branches.delete(rest[1]);
      git.remote.tracking.delete(rest[1]);
      return ok({ stdout: ` - [deleted]  ${rest[1]}\n`, data: { branch: rest[1] } });
    }
    const name = rest[1] === 'HEAD' ? git.head.branch : rest[1] ?? git.head.branch;
    if (!name) return fail('BRANCH_EXPECTED');
    const id = git.branches.get(name);
    if (!id) return fail('REVISION_NOT_FOUND', name);
    const current = git.remote.branches.get(name);
    if (current && !ancestorsOf(git, id).has(current)) {
      if (!force) return fail('NON_FAST_FORWARD', name);
      // --force-with-lease は、自分が知らない変更が先頭にあるときは断る。
      if (force === '--force-with-lease' && git.remote.tracking.get(name) !== current) return fail('STALE_INFO', name);
    }
    if (git.remote.protected.includes(name) && current !== id) return fail('PROTECTED_BRANCH', name);
    git.remote.branches.set(name, id);
    git.remote.tracking.set(name, id);
    return ok({ stdout: current === id ? 'Everything up-to-date\n' : `${name} -> origin/${name}\n`, data: { branch: name, id } });
  },

  reset(state, args) {
    const { git } = state;
    const mode = ['--soft', '--mixed', '--hard', '--merge'].find(item => args.includes(item));
    const divide = args.indexOf('--');
    const words = (divide < 0 ? args : args.slice(0, divide)).filter(arg => arg !== mode);
    let paths = divide < 0 ? [] : args.slice(divide + 1);
    if (words.some(word => word.startsWith('-'))) return fail('INVALID_ARGUMENT', words.find(word => word.startsWith('-')));
    let id = words.length ? findCommit(git, words[0]) : headId(git);
    const loose = words.length > 0 && !id && divide < 0;
    if (loose && resolvePath(state, words[0]).node) { paths = words; id = headId(git); } else if (words.length > 1) paths = words.slice(1);
    if (!id && words.length && !paths.length) return fail('REVISION_NOT_FOUND', words[0]);
    const target = treeOf(git, id);
    if (paths.length) {
      if (mode) return fail('INVALID_ARGUMENT', mode);
      const selected = selectPaths(state, paths, [...new Set([...target.keys(), ...git.index.keys(), ...git.conflicts])]);
      if (selected.code !== 'OK') return loose && selected.code === 'NOT_FOUND' ? ok({ data: { paths: [] } }) : selected;
      for (const path of selected.paths) { git.conflicts.delete(path); if (target.has(path)) git.index.set(path, target.get(path)); else git.index.delete(path); }
      return ok({ data: { paths: selected.paths } });
    }
    if (mode === '--soft' && (git.merge || git.conflicts.size)) return fail('MERGE_IN_PROGRESS');
    if (id !== headId(git)) remember(git);
    if (!id && mode === '--soft') return ok();
    if (mode === '--hard') { const forced = forceTree(state, target); if (forced.code !== 'OK') return forced; }
    else if (mode === '--merge') { const undone = undoIndex(state); if (undone.code !== 'OK') return undone; const moved = applyTree(state, headTree(git), target); if (moved.code !== 'OK') return moved; }
    else if (mode !== '--soft') { git.index = new Map(target); git.conflicts = new Set(); }
    if (id !== headId(git)) moveHead(git, id, `reset: moving to ${words[0]}`);
    if (mode !== '--soft') { git.merge = null; concludePick(git); }
    return ok({ stdout: mode === '--hard' && id ? `HEAD is now at ${short(id)} ${subject(git.commits.get(id))}\n` : '', data: { id } });
  },

  revert: pickCommand('revert'),
  'cherry-pick': pickCommand('cherry-pick'),

  rebase(state, args) {
    const { git } = state;
    if (args.length === 1 && SEQUENCE.includes(args[0])) return resumePicks(state, 'rebase', args[0]);
    const at = args.indexOf('--onto');
    const names = args.filter((_, n) => at < 0 || (n !== at && n !== at + 1));
    if (names.length > 2 || names.some(name => name.startsWith('-'))) return fail('INVALID_ARGUMENT', names.find(name => name.startsWith('-')) ?? names[2]);
    const upstream = names[0] ?? 'origin/' + git.head.branch;
    const onto = at < 0 ? upstream : args[at + 1] ?? '';
    const ids = [upstream, onto].map(name => findCommit(git, name));
    if (ids.includes(null)) return fail('REVISION_NOT_FOUND', ids[0] ? onto : upstream);
    if (names[1]) { const switched = checkout(state, names[1], {}); if (switched.code !== 'OK') return switched; }
    return startRebase(state, ...ids);
  },

  stash,

  tag(state, args) {
    const { git } = state;
    const tags = git.extra?.tags ?? new Map();
    if (!args.length || args[0] === '-l' || args[0] === '--list' || args[0] === '-n') {
      const names = [...tags.keys()].filter(name => !args[1] || matchGlob([...args[1]].map(char => ({ char, quoted: false })), name)).sort();
      return ok({ stdout: names.map(name => args[0] === '-n' ? `${name.padEnd(16)}${tags.get(name).message ?? subject(git.commits.get(tags.get(name).id))}\n` : name + '\n').join(''), data: { tags: names } });
    }
    if (args[0] === '-d') {
      if (!tags.has(args[1])) return fail('REVISION_NOT_FOUND', args[1] ?? '');
      tags.delete(args[1]);
      return ok({ stdout: `Deleted tag '${args[1]}'\n` });
    }
    const at = args.indexOf('-m');
    const message = at < 0 ? null : args[at + 1];
    const annotated = args.includes('-a') || at >= 0;
    const names = args.filter((arg, n) => arg !== '-a' && (at < 0 || (n !== at && n !== at + 1)));
    if (!names.length || names.length > 2 || !isBranchName(names[0]) || (annotated && !message?.trim())) return fail('INVALID_ARGUMENT', annotated && !message ? '-m' : names[0]);
    if (tags.has(names[0])) return fail('ALREADY_EXISTS', names[0]);
    const id = findCommit(git, names[1] ?? 'HEAD');
    if (!id) return names[1] ? fail('REVISION_NOT_FOUND', names[1]) : fail('NO_COMMITS');
    extraOf(git).tags.set(names[0], { id, message });
    return ok({ data: { tag: names[0], id } });
  },

  show(state, args) {
    const { git } = state;
    const kind = args.find(arg => ['--stat', '--name-only', '--name-status'].includes(arg));
    const [name = 'HEAD', ...more] = args.filter(arg => arg !== kind);
    if (more.length || name.startsWith('-')) return fail('INVALID_ARGUMENT', more[0] ?? name);
    const colon = name.indexOf(':');
    if (colon > 0) {
      const id = findCommit(git, name.slice(0, colon));
      if (!id) return fail('REVISION_NOT_FOUND', name);
      const text = treeOf(git, id).get((git.root === '/' ? '' : git.root) + '/' + name.slice(colon + 1));
      return text === undefined ? fail('NOT_FOUND', name) : ok({ stdout: text });
    }
    const id = findCommit(git, name);
    if (!id) return name === 'HEAD' ? fail('NO_COMMITS') : fail('REVISION_NOT_FOUND', name);
    const { author, message, parents, tree } = git.commits.get(id);
    const before = treeOf(git, parents[0]);
    const tag = git.extra?.tags.get(name);
    return ok({ stdout: (tag?.message ? `tag ${name}\n\n${tag.message}\n\n` : '') + `commit ${id}${decorate(git, id)}\nAuthor: ${author}\n\n${message.split('\n').map(line => '    ' + line + '\n').join('')}\n` + (parents.length > 1 ? '' : renderDiff(git, changedPaths(before, tree), before, tree, kind)), data: { id } });
  },

  // どの行を、どのコミットが最後に変えたか。
  blame(state, args) {
    const { git } = state;
    const words = args.filter(arg => arg !== '--');
    if (!words.length || words.length > 2 || words.some(word => word.startsWith('-'))) return fail('INVALID_ARGUMENT', words.find(word => word.startsWith('-')) ?? 'blame');
    const start = findCommit(git, words.length === 2 ? words[0] : 'HEAD');
    if (!start) return words.length === 2 ? fail('REVISION_NOT_FOUND', words[0]) : fail('NO_COMMITS');
    const selected = selectPaths(state, [words.at(-1)], [...treeOf(git, start).keys()]);
    if (selected.code !== 'OK') return selected;
    const [path] = selected.paths;
    if (selected.paths.length !== 1 || !treeOf(git, start).has(path)) return fail('NOT_FOUND', words.at(-1));
    const lines = toLines(treeOf(git, start).get(path));
    const owners = Array(lines.length).fill(null);
    // コミット → まだ持ち主の決まらない行 [表示の行, そのコミットでの行]
    const open = new Map([[start, lines.map((_, n) => [n, n])]]);
    for (const { id, parents, tree } of historyOf(git, [start])) {
      let rest = open.get(id) ?? [];
      for (const parent of parents) {
        if (!rest.length || !treeOf(git, parent).has(path)) continue;
        const back = new Map(matchLines(toLines(treeOf(git, parent).get(path)), toLines(tree.get(path))).map(([from, to]) => [to, from]));
        open.set(parent, [...(open.get(parent) ?? []), ...rest.filter(([, at]) => back.has(at)).map(([shown, at]) => [shown, back.get(at)])]);
        rest = rest.filter(([, at]) => !back.has(at));
      }
      for (const [shown] of rest) owners[shown] = id;
    }
    const width = Math.max(0, ...owners.map(id => git.commits.get(id).author.length));
    return ok({ stdout: lines.map((line, n) => `${short(owners[n])} (${git.commits.get(owners[n]).author.padEnd(width)} ${String(n + 1).padStart(String(lines.length).length)}) ${line.replace(/\n$/, '')}\n`).join(''), data: { lines: owners.map((id, n) => ({ line: n + 1, id, author: git.commits.get(id).author })) } });
  },

  reflog(state, args) {
    if (args.length && args[0] !== 'show') return fail('INVALID_ARGUMENT', args[0]);
    const list = reflogOf(state.git);
    return ok({ stdout: list.map(({ id, action }, n) => `${short(id)} HEAD@{${n}}: ${action}\n`).join(''), data: { entries: list } });
  },

  rm(state, args) {
    const { git } = state;
    const [cached, force, recursive, quiet] = ['--cached', '-f', '-r', '-q'].map(flag => args.includes(flag));
    const inputs = args.filter(arg => !['--cached', '-f', '-r', '-q', '--'].includes(arg));
    if (!inputs.length || inputs[0].startsWith('-')) return fail('INVALID_ARGUMENT', inputs[0] ?? 'rm');
    if (!recursive) { const directory = inputs.find(input => resolvePath(state, input).node?.type === 'directory'); if (directory) return fail('IS_DIRECTORY', directory); }
    const selected = selectPaths(state, inputs, [...new Set([...git.index.keys(), ...git.conflicts])]);
    if (selected.code !== 'OK') return selected;
    if (!selected.paths.length) return fail('NOT_FOUND', inputs[0]);
    const [head, work] = [headTree(git), workTree(state)];
    for (const path of force ? [] : selected.paths) {
      if (git.conflicts.has(path)) continue;
      const entry = git.index.get(path);
      const edited = work.has(path) && work.get(path) !== entry;
      const staged = head.get(path) !== entry;
      if (cached ? edited && staged : edited || staged) return fail('LOCAL_CHANGES', path);
    }
    for (const path of selected.paths) { git.index.delete(path); git.conflicts.delete(path); if (!cached) setWorkFile(state, path, undefined); }
    return ok({ stdout: quiet ? '' : selected.paths.map(path => `rm '${relative(git, path)}'\n`).join(''), data: { paths: selected.paths } });
  },

  mv(state, args) {
    const { git } = state;
    if (args.length !== 2 || args.some(arg => arg.startsWith('-'))) return fail('INVALID_ARGUMENT', args[0]);
    const source = resolvePath(state, args[0]);
    if (source.code !== 'OK' || !source.node) return fail('NOT_FOUND', args[0]);
    const moved = [...git.index.keys()].filter(path => isWithin(source.path, path));
    if (!moved.length) return fail('NOT_TRACKED', args[0]);
    if (moved.some(path => git.conflicts.has(path))) return fail('UNMERGED_PATHS', args[0]);
    const occupied = resolvePath(state, args[1]);
    if (occupied.node?.type === 'file') return fail('ALREADY_EXISTS', args[1]);
    const done = movePath(state, args[0], args[1]);
    if (done.code !== 'OK') return done;
    for (const path of moved) { git.index.set(done.path + path.slice(source.path.length), git.index.get(path)); git.index.delete(path); }
    return ok();
  },

  clean(state, args) {
    const { git } = state;
    const flags = args.join('').replaceAll('-', '');
    if (args.some(arg => !/^-[nfdx]+$/.test(arg))) return fail('INVALID_ARGUMENT', args[0]);
    if (!/[nf]/.test(flags)) return fail('FORCE_REQUIRED', 'clean');
    const ignored = ignoredPaths(state);
    const inTracked = path => { const dir = parentOf(path); return dir === git.root || [...git.index.keys()].some(item => isWithin(dir, item)); };
    const paths = [...workTree(state).keys()].filter(path => !git.index.has(path) && !git.conflicts.has(path) && isWithin(state.cwd, path) && (flags.includes('x') || !ignored.has(path)) && (flags.includes('d') || inTracked(path))).sort();
    const dry = flags.includes('n');
    if (!dry) paths.forEach(path => setWorkFile(state, path, undefined));
    return ok({ stdout: paths.map(path => `${dry ? 'Would remove' : 'Removing'} ${relative(git, path)}\n`).join(''), data: { paths } });
  },

  'ls-files': state => ok({ stdout: [...state.git.index.keys()].sort().map(path => relative(state.git, path) + '\n').join('') }),

  'rev-parse'(state, args) {
    const { git } = state;
    if (args[0] === '--show-toplevel') return ok({ stdout: git.root + '\n' });
    if (args[0] === '--abbrev-ref' && args[1] === 'HEAD') return ok({ stdout: (git.head.branch ?? 'HEAD') + '\n' });
    const name = args.at(-1) ?? '';
    const id = findCommit(git, name);
    return id ? ok({ stdout: (args[0] === '--short' ? short(id) : id) + '\n', data: { id } }) : fail('REVISION_NOT_FOUND', name);
  },

  remote(state, args, { remotes = {} } = {}) {
    const { git } = state;
    const url = git.extra?.url ?? PROJECT_URL;
    if (!args.length || args[0] === '-v') return ok({ stdout: !git.remote ? '' : args.length ? `origin\t${url} (fetch)\norigin\t${url} (push)\n` : 'origin\n' });
    if (args[0] !== 'add' || args.length !== 3) return fail('INVALID_ARGUMENT', args[0]);
    if (args[1] !== 'origin') return fail('INVALID_ARGUMENT', args[1]);
    if (git.remote) return fail('ALREADY_EXISTS', 'origin');
    if (!Object.hasOwn(remotes, args[2])) return fail('REMOTE_NOT_FOUND', args[2]);
    attachRemote(git, remotes[args[2]], args[2]);
    return ok();
  },
};

// 模擬リモートの中身をつなぐ。手元の記録は fetch するまで変わらない。
function attachRemote(git, definition, url) {
  const source = buildGit({ root: git.root, ...definition });
  for (const [id, commit] of source.commits) git.commits.set(id, commit);
  git.remote = { branches: source.remote?.branches ?? new Map(source.branches), tracking: new Map(), pulls: [], protected: definition.protected ?? [] };
  const extra = extraOf(git);
  extra.url = url;
  extra.remoteTags = source.extra?.remoteTags ?? new Map();
}

// 教材では commits の key でコミットを指す。files はその時点の全ファイル（root からの相対パスも使える）。
export function buildGit(definition) {
  const git = {
    root: definition.root, commits: new Map(), branches: new Map(), head: { branch: definition.head ?? 'main' },
    index: new Map(), merge: null, conflicts: new Set(), commitNumber: 0, remote: null,
  };
  const ids = new Map();
  const absolute = path => path.startsWith('/') ? path : `${definition.root === '/' ? '' : definition.root}/${path}`;
  for (const { key, parents = [], author, message, files } of definition.commits ?? []) {
    ids.set(key, createCommit(git, {
      parents: parents.map(parent => ids.get(parent)), author, message, tree: new Map(Object.entries(files).map(([path, text]) => [absolute(path), text])),
    }));
  }
  const refs = object => new Map(Object.entries(object ?? {}).map(([name, key]) => {
    if (!ids.has(key)) throw new Error('unknown commit key: ' + key);
    return [name, ids.get(key)];
  }));
  git.branches = refs(definition.branches);
  git.index = new Map(git.commits.get(git.branches.get(git.head.branch))?.tree);
  if (definition.remote) {
    git.remote = {
      branches: refs(definition.remote), tracking: refs(definition.tracking ?? definition.remote), pulls: [],
      protected: definition.protected ?? [],
    };
  }
  if (definition.tags) { const tags = new Map([...refs(definition.tags)].map(([name, id]) => [name, { id, message: null }])); Object.assign(extraOf(git), { tags, remoteTags: new Map(tags) }); }
  return git;
}

// init と clone。1つの環境で扱うリポジトリは1つだけ。
function createRepository(state, name, args, { remotes = {} } = {}) {
  const words = name === 'init' ? args.filter((arg, n) => arg !== '-q' && arg !== '-b' && args[n - 1] !== '-b') : args;
  const branch = name === 'init' && args.includes('-b') ? args[args.indexOf('-b') + 1] : 'main';
  if (words.some(word => word.startsWith('-')) || words.length > (name === 'init' ? 1 : 2) || !isBranchName(branch)) return fail('INVALID_ARGUMENT', words[0] ?? name);
  if (name === 'clone' && !Object.hasOwn(remotes, words[0] ?? '')) return fail('REMOTE_NOT_FOUND', words[0] ?? '');
  if (state.git) return fail(name === 'init' && resolvePath(state, words[0] ?? '.').path === state.git.root ? 'ALREADY_INITIALIZED' : 'ONE_REPOSITORY', state.git.root);
  const target = name === 'init' ? words[0] ?? '.' : words[1] ?? words[0].replace(/\/$/, '').split('/').at(-1).replace(/\.git$/, '');
  let found = resolvePath(state, target);
  if (found.code !== 'OK') return found;
  if (found.node?.type === 'file') return fail('NOT_DIRECTORY', target);
  if (!found.node) { const made = makeDirectory(state, target, { parents: true }); if (made.code !== 'OK') return made; found = { ...found, path: made.path, node: state.nodes.get(made.path) }; } else if (name === 'clone' && childrenOf(state, found.path).length) return fail('ALREADY_EXISTS', target);
  if (!allows(found.node, 'w', state)) return fail('PERMISSION_DENIED', target);
  state.git = { ...buildGit({ root: found.path }), head: { branch } };
  const { git } = state;
  extraOf(git).root = found.path;
  if (name === 'init') return ok({ stdout: `Initialized empty Git repository in ${found.path}/.git/\n`, data: { root: found.path } });
  const definition = remotes[words[0]];
  attachRemote(git, definition, words[0]);
  git.extra.url = words[0];
  fetchRemote(git);
  const main = definition.head ?? 'main';
  if (!git.remote.tracking.has(main)) return ok({ stdout: 'warning: You appear to have cloned an empty repository.\n', data: { root: git.root } });
  const placed = forceTree(state, treeOf(git, git.remote.tracking.get(main)));
  git.branches.set(main, git.remote.tracking.get(main));
  git.head = { branch: main };
  return placed.code === 'OK' ? ok({ stdout: `Cloning into '${target}'...\ndone.\n`, data: { root: git.root } }) : placed;
}

// 同僚の操作。教材の git.events を、対応する操作が成功した直後に1度だけ、リモートへ反映する。
//   { id, after: 'commit' | 'push' | 'fetch' | …, branch, count, actions: [{ commit: { branch, from, author, message, files } } | { pull } | { merge: 番号 } | { tag }] }
// files の null は削除。乱数や時刻を使わないので、同じ操作をすれば必ず同じ結果になる。
export function runEvents(state, name, { events = [] } = {}) {
  const { git } = state;
  for (const event of events) {
    if (!git?.remote || event.after !== name || git.extra?.fired.includes(event.id) || (event.branch && git.head.branch !== event.branch) || (event.needs && !git.extra?.fired.includes(event.needs)) || (event.count ?? 0) > git.commitNumber) continue;
    extraOf(git).fired.push(event.id);
    for (const action of event.actions) teamAction(state, action);
  }
}
export function teamAction(state, action) {
  const { git } = state;
  const absolute = path => path.startsWith('/') ? path : `${git.root === '/' ? '' : git.root}/${path}`;
  if (action.commit) {
    const { branch, from, author, message, files } = action.commit;
    const parent = git.remote.branches.get(branch) ?? git.remote.branches.get(from);
    const tree = new Map(treeOf(git, parent));
    for (const [path, text] of Object.entries(files)) { if (text === null) tree.delete(absolute(path)); else tree.set(absolute(path), text); }
    git.remote.branches.set(branch, createCommit(git, { parents: [parent].filter(Boolean), author, message, tree }));
  } else if (action.pull) openPull(state, action.pull);
  else if (action.merge) { const pull = findPull(git, action.merge); if (pull) { pull.reviews.push({ reviewer: 'npc:reviewer', head: git.remote.branches.get(pull.source), verdict: 'approved', comments: [] }); mergePull(state, action.merge); } }
  else if (action.tag) extraOf(git).remoteTags.set(action.tag.name, { id: git.remote.branches.get(action.tag.branch), message: null });
}

const NOTES = { init: '新しく始める', clone: '複製する', status: '今の状態', add: '次のコミットに入れる', commit: '記録する', log: '履歴', show: 'コミットの中身', blame: '行ごとに、最後に変えた人とコミット', diff: '違い', branch: '枝の一覧・作成・削除・改名', switch: '枝を移る', checkout: '枝を移る・戻す', merge: '統合する', rebase: '枝の根元を付け替える',
  'cherry-pick': '選んだコミットだけ取り込む', revert: 'コミットを打ち消すコミットを作る', reset: '枝の先頭や索引を戻す', restore: 'ファイルを戻す', stash: '作業を一時しまう', tag: '版に名前を付ける', fetch: 'リモートの変更を受け取る', pull: '受け取って統合する', push: 'リモートへ送る', remote: 'リモートの設定', reflog: '先頭が動いた記録', rm: '管理から外して消す', mv: '名前を変える', clean: '管理外のファイルを消す', 'ls-files': '管理中のファイル', 'rev-parse': 'コミットの番号を調べる' };
export const GIT_COMMANDS = NOTES;

// setting は教材の { remotes, events }。
export function runGit(state, args, setting = {}) {
  const [name, ...rest] = args;
  if (name === 'help' || name === '--help') return ok({ stdout: Object.entries(NOTES).map(([command, note]) => `${command.padEnd(12)}${note}\n`).join('') });
  if (name === 'init' || name === 'clone') return createRepository(state, name, rest, setting);
  if (!Object.hasOwn(subcommands, name ?? '')) return fail('UNSUPPORTED_COMMAND', 'git ' + (name ?? ''));
  if (!state.git || !isWithin(state.git.root, state.cwd)) return fail('NOT_IN_REPOSITORY');
  const result = subcommands[name](state, rest, setting);
  if (result.code === 'OK' && !result.exitCode) runEvents(state, name, setting);
  return result;
}

// 以下は模擬 PR。ターミナルではなく、模擬リモートの画面から使う操作。

const findPull = (git, number) => git.remote?.pulls.find(pull => pull.number === number);

// author は同僚が出した PR のときだけ付ける。
export function openPull(state, { title, body = '', source, target, author }) {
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
  const pull = { number: git.remote.pulls.length + 1, title, body, source, target, status: 'open', reviews: [], ...(author && { author }) };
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

// PR の差分。元のブランチと分かれたところからの変更だけを返す。
export function pullDiff(state, number) {
  const { git } = state;
  const pull = git?.remote && findPull(git, number);
  if (!pull) return fail('NOT_FOUND', String(number));
  const [from, to] = [pull.source, pull.target].map(name => git.remote.branches.get(name));
  const [before, after] = [baseTree(git, to, from), treeOf(git, from)];
  const files = changedPaths(before, after).map(path => ({ path, name: relative(git, path), change: compare(before.get(path), after.get(path)), diff: unifiedDiff(relative(git, path), before.get(path), after.get(path)) }));
  return ok({ data: { number, head: from, files, conflicts: [...mergeTrees(git, to, from, { ours: pull.target, theirs: pull.source }).conflicts.keys()] } });
}

// 利用者が、同僚の PR をレビューする。コメントがなければ承認、あれば修正の依頼になる。
export function submitReview(state, number, comments) {
  const { git } = state;
  const pull = git?.remote && findPull(git, number);
  if (!pull) return fail('NOT_FOUND', String(number));
  if (pull.status !== 'open' || (pull.author ?? state.user) === state.user) return fail('REFUSED', String(number));
  const tree = treeOf(git, git.remote.branches.get(pull.source));
  const valid = Array.isArray(comments) && comments.length <= 50 && comments.every(item => typeof item?.comment === 'string' && item.comment.trim() && item.comment.length <= 2000
    && (item.path === undefined || tree.has(item.path)) && (item.line === undefined || (item.path && Number.isInteger(item.line) && item.line >= 1 && item.line <= toLines(tree.get(item.path)).length)));
  if (!valid) return fail('INVALID_ARGUMENT', 'comments');
  return reviewPull(state, number, comments.map(({ comment, path, line }, i) => ({ id: `comment-${i + 1}`, comment, ...(path && { path }), ...(line && { line }) })), state.user);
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
