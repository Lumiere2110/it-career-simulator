import { isIPv4, normalizeHost } from './network.mjs';
import { createCommit, isBranchName } from './git.mjs';
import { isWithin, parentOf, utf8Length } from './fs.mjs';

export { utf8Length };

// 3 は、仮想 Linux か、Git の stash・タグ・履歴の書き換えを使った保存データ。使わなければ 2 のまま書き、どちらも読める。
export const SCHEMA_VERSION = 2;
export const SYSTEM_SCHEMA_VERSION = 3;
export const LIMITS = { saveBytes: 1024 * 1024, entries: 512, textBytes: 64 * 1024, observations: 128 };

export const userOf = scenario => scenario.user ?? 'trainee';

const sorted = map => [...map].sort(([a], [b]) => (a < b ? -1 : 1));

// 同じ内容のファイルは texts に1度だけ書く。コミットが増えても保存データが膨らみにくい。
export function serialize({ scenario, revision, state }, network) {
  const texts = [];
  const numbers = new Map();
  const ref = text => {
    if (!numbers.has(text)) { numbers.set(text, texts.length); texts.push(text); }
    return numbers.get(text);
  };
  const tree = map => sorted(map).map(([path, text]) => [path, ref(text)]);
  const { git } = state;
  const body = {
    cwd: state.cwd,
    nodes: sorted(state.nodes).map(([path, node]) => ({
      path, type: node.type, mode: node.mode, ...(node.type === 'file' && { text: ref(node.text) }),
      ...(state.system && { uid: node.uid, gid: node.gid, mtime: node.mtime, ...(node.size !== undefined && { size: node.size }), ...(node.target !== undefined && { target: node.target }) }),
    })),
    git: git && {
      head: git.head, commitNumber: git.commitNumber, branches: sorted(git.branches), index: tree(git.index),
      merge: git.merge, conflicts: [...git.conflicts].sort(),
      commits: [...git.commits.values()].map(commit => ({ ...commit, tree: tree(commit.tree) })),
      remote: git.remote && {
        branches: sorted(git.remote.branches), tracking: sorted(git.remote.tracking), pulls: git.remote.pulls,
      },
      ...(git.extra && { extra: {
        ...git.extra, tags: sorted(git.extra.tags), remoteTags: sorted(git.extra.remoteTags),
        stash: git.extra.stash.map(item => ({ ...item, index: tree(item.index), work: tree(item.work), untracked: tree(item.untracked) })),
      } }),
    },
    network: { provider: network.id, state: state.network },
    observations: state.observations,
    ...(state.system && { system: state.system }),
  };
  return JSON.stringify({
    schemaVersion: state.system || git?.extra ? SYSTEM_SCHEMA_VERSION : SCHEMA_VERSION, scenarioId: scenario.id, scenarioVersion: scenario.version, revision,
    state: { ...body, texts },
  });
}

// 上限を超えていれば、その理由。超えていなければ null。
export function overLimit(state, json) {
  if (state.nodes.size > LIMITS.entries) return `ファイルとディレクトリは合わせて ${LIMITS.entries} 個までです。使わないものを消してください`;
  if (state.observations.length > LIMITS.observations) return '通信の記録が多すぎます';
  for (const [path, node] of state.nodes) {
    if (node.type === 'file' && utf8Length(node.text) > LIMITS.textBytes) return `${path} が大きすぎます。1つのファイルは ${LIMITS.textBytes / 1024} KiB までです`;
  }
  return utf8Length(json) <= LIMITS.saveBytes ? null : '環境全体の大きさが上限を超えます。使わないファイルを消してください';
}
export const withinLimits = (state, json) => overLimit(state, json) === null;

// JSON.parse は重複キーを黙って後勝ちにするため、構文が正しいと分かった後に別途調べる。
function hasDuplicateKeys(json) {
  const scopes = [];
  for (const [token, colon] of json.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?|[{}]/g)) {
    if (token === '{') scopes.push(new Set());
    else if (token === '}') scopes.pop();
    else if (colon) {
      const key = JSON.parse(token.slice(0, -colon.length));
      if (scopes.at(-1).has(key)) return true;
      scopes.at(-1).add(key);
    }
  }
  return false;
}

const need = condition => { if (!condition) throw new Error('INVALID_SAVE'); };
const isCount = value => Number.isSafeInteger(value) && value >= 0;
const isText = value => typeof value === 'string' && value.isWellFormed();
const isPath = value => typeof value === 'string'
  && (value === '/' || /^(\/[^/\p{Cc}]+)+$/u.test(value)) && !/\/\.{1,2}(\/|$)/.test(value);

function shape(value, keys) {
  need(value !== null && typeof value === 'object' && !Array.isArray(value));
  need(Object.keys(value).sort().join() === [...keys].sort().join());
}

function readMap(list, checkKey, readValue) {
  need(Array.isArray(list));
  const map = new Map();
  for (const pair of list) {
    need(Array.isArray(pair) && pair.length === 2 && checkKey(pair[0]) && !map.has(pair[0]));
    map.set(pair[0], readValue(pair[1]));
  }
  return map;
}

function readGit(raw, scenario, readText) {
  const extended = Object.hasOwn(raw ?? {}, 'extra');
  const root = scenario.git?.root ?? raw.extra?.root;
  need(isPath(root) && (Boolean(scenario.git) || extended));
  shape(raw, ['head', 'commitNumber', 'branches', 'index', 'merge', 'conflicts', 'commits', 'remote', ...(extended ? ['extra'] : [])]);
  need(isCount(raw.commitNumber) && Array.isArray(raw.commits) && Array.isArray(raw.conflicts));
  const isTracked = path => isPath(path) && path !== root && isWithin(root, path);
  const readTree = list => readMap(list, isTracked, readText);
  const commits = new Map();
  for (const item of raw.commits) {
    shape(item, ['id', 'parents', 'author', 'message', 'tree']);
    need(/^[0-9a-f]{16}$/.test(item.id) && !commits.has(item.id) && isText(item.author) && isText(item.message));
    // 親は必ず先に保存される。循環した履歴はここで拒否される。
    need(Array.isArray(item.parents) && item.parents.length <= 2 && item.parents.every(id => commits.has(id)));
    commits.set(item.id, { ...item, tree: readTree(item.tree) });
  }
  const readId = id => { need(commits.has(id)); return id; };
  const readBranches = list => readMap(list, isBranchName, readId);
  const branches = readBranches(raw.branches);
  if (Object.hasOwn(raw.head ?? {}, 'branch')) { shape(raw.head, ['branch']); need(isBranchName(raw.head.branch)); }
  else { shape(raw.head, ['detached']); readId(raw.head.detached); }
  if (raw.merge) { shape(raw.merge, ['id', 'label']); readId(raw.merge.id); need(isText(raw.merge.label)); }
  else need(raw.merge === null && (extended || raw.conflicts.length === 0));
  need(raw.conflicts.every(isTracked) && new Set(raw.conflicts).size === raw.conflicts.length);

  need(extended && !scenario.git?.remote ? raw.remote === null || Object.hasOwn(scenario.remotes ?? {}, raw.extra.url ?? '') : (raw.remote === null) === !scenario.git.remote);
  let remote = null;
  if (raw.remote) {
    shape(raw.remote, ['branches', 'tracking', 'pulls']);
    remote = {
      branches: readBranches(raw.remote.branches), tracking: readBranches(raw.remote.tracking),
      pulls: raw.remote.pulls, protected: (scenario.git?.remote ? scenario.git : scenario.remotes[raw.extra.url]).protected ?? [],
    };
    need(Array.isArray(remote.pulls));
    remote.pulls.forEach((pull, i) => {
      shape(pull, ['number', 'title', 'body', 'source', 'target', 'status', 'reviews', ...(Object.hasOwn(pull, 'author') ? ['author'] : [])]);
      need(pull.author === undefined || isText(pull.author));
      need(pull.number === i + 1 && isText(pull.title) && isText(pull.body) && ['open', 'merged'].includes(pull.status));
      need(remote.branches.has(pull.source) && remote.branches.has(pull.target) && Array.isArray(pull.reviews));
      for (const review of pull.reviews) {
        shape(review, ['reviewer', 'head', 'verdict', 'comments']);
        readId(review.head);
        need(isText(review.reviewer) && Array.isArray(review.comments));
        need(review.verdict === (review.comments.length ? 'changes_requested' : 'approved'));
        for (const comment of review.comments) {
          shape(comment, ['id', 'comment', ...['path', 'line'].filter(key => Object.hasOwn(comment, key))]);
          need((comment.path === undefined || isPath(comment.path)) && (comment.line === undefined || Number.isInteger(comment.line)));
          need(isText(comment.id) && isText(comment.comment));
        }
      }
    });
  }
  return {
    root, commits, branches, head: raw.head, index: readTree(raw.index), merge: raw.merge,
    conflicts: new Set(raw.conflicts), commitNumber: raw.commitNumber, remote,
    ...(extended && { extra: readExtra(raw.extra, scenario, { readId, readTree }) }),
  };
}

function readExtra(raw, scenario, { readId, readTree }) {
  shape(raw, ['stash', 'tags', 'remoteTags', 'reflog', 'picking', 'original', 'fired', 'root', 'url']);
  const maybeId = id => id === null || Boolean(readId(id));
  const readTags = list => readMap(list, isBranchName, tag => { shape(tag, ['id', 'message']); readId(tag.id); need(tag.message === null || isText(tag.message)); return tag; });
  need(Array.isArray(raw.stash) && Array.isArray(raw.reflog) && Array.isArray(raw.fired) && raw.fired.every(isText) && maybeId(raw.original));
  need((raw.root === null) === Boolean(scenario.git) && (raw.url === null || isText(raw.url)));
  for (const item of raw.reflog) { shape(item, ['id', 'action']); readId(item.id); need(isText(item.action)); }
  if (raw.picking !== null) {
    shape(raw.picking, ['kind', 'id', 'message', 'author', 'todo', 'onto', 'branch', 'original']);
    const { kind, id, message, author, todo, onto, branch, original } = raw.picking;
    need(['cherry-pick', 'revert', 'rebase'].includes(kind) && maybeId(id) && isText(message) && isText(author) && Array.isArray(todo) && todo.every(readId) && maybeId(onto) && maybeId(original) && (branch === null || isBranchName(branch)));
  }
  return {
    ...raw, tags: readTags(raw.tags), remoteTags: readTags(raw.remoteTags),
    stash: raw.stash.map(item => { shape(item, ['base', 'index', 'work', 'untracked', 'message']); readId(item.base); need(isText(item.message)); return { ...item, index: readTree(item.index), work: readTree(item.work), untracked: readTree(item.untracked) }; }),
  };
}

function checkObservation(item, seen) {
  shape(item, ['kind', 'target', 'port', 'outcome']);
  const { kind, target, port, outcome } = item;
  need(typeof target === 'string');
  const isName = normalizeHost(target) === target;
  if (kind === 'resolve') need(isName && port === null && ['resolved', 'unknown_host'].includes(outcome));
  else if (kind === 'tcp-check') {
    need(isCount(port) && port >= 1 && port <= 65535);
    need(outcome === 'unknown_host' ? isName : isIPv4(target) && ['open', 'refused', 'unreachable'].includes(outcome));
  } else need(isText(kind) && isText(outcome) && (port === null || isCount(port)));
  const key = JSON.stringify([kind, target, port, outcome]);
  need(!seen.has(key));
  seen.add(key);
}

function readState(raw, scenario, network, system) {
  shape(raw, ['cwd', 'nodes', 'git', 'network', 'observations', 'texts', ...(system ? ['system'] : [])]);
  need(Array.isArray(raw.texts) && raw.texts.every(isText) && Array.isArray(raw.nodes));
  const readText = number => { need(isCount(number) && number < raw.texts.length); return raw.texts[number]; };
  const nodes = new Map();
  for (const item of raw.nodes) {
    const isFile = item?.type === 'file';
    const isLink = Boolean(system) && item?.type === 'symlink';
    const extra = system ? ['uid', 'gid', 'mtime', ...(isFile && item.size !== undefined ? ['size'] : []), ...(isLink ? ['target'] : [])] : [];
    shape(item, [...(isFile ? ['path', 'type', 'mode', 'text'] : ['path', 'type', 'mode']), ...extra]);
    need(isPath(item.path) && !nodes.has(item.path) && isCount(item.mode) && item.mode <= 0o777);
    need(isFile || isLink || item.type === 'directory');
    need(extra.every(key => key === 'target' ? isText(item.target) && item.target !== '' : isCount(item[key])));
    nodes.set(item.path, {
      type: item.type, mode: item.mode, ...(isFile && { text: readText(item.text) }), ...Object.fromEntries(extra.map(key => [key, item[key]])),
    });
  }
  for (const path of ['/', raw.cwd, ...[...nodes.keys()].map(parentOf)]) need(nodes.get(path)?.type === 'directory');
  need(raw.git !== null || !scenario.git);
  shape(raw.network, ['provider', 'state']);
  need(raw.network.provider === network.id && network.validate(raw.network.state, scenario.network));
  need(Array.isArray(raw.observations));
  const seen = new Set();
  raw.observations.forEach(item => checkObservation(item, seen));
  system?.validate(raw.system, scenario);
  return {
    ...(system && { system: raw.system }),
    user: system ? raw.system.who.name : userOf(scenario), cwd: raw.cwd, nodes, git: raw.git === null ? null : readGit(raw.git, scenario, readText),
    network: raw.network.state, observations: raw.observations,
  };
}

// 共通インターフェース v1 の保存データを v2 の状態にする。
// v1 は最後のコミットの内容と回数だけを持つため、履歴は1件のコミットにまとめる。v2 から v1 には戻せない。
function readV1State(raw, scenario, network) {
  shape(raw, ['cwd', 'directories', 'files', 'git', 'observations']);
  need(Array.isArray(raw.directories) && Array.isArray(raw.files));
  const texts = [];
  const pairs = list => {
    need(Array.isArray(list));
    return list.map(item => { shape(item, ['path', 'text']); return [item.path, texts.push(item.text) - 1]; });
  };
  const nodes = [
    ...raw.directories.map(path => ({ path, type: 'directory', mode: 0o755 })),
    ...pairs(raw.files).map(([path, text]) => ({ path, type: 'file', mode: 0o644, text })),
  ];
  let git = null;
  if (raw.git) {
    shape(raw.git, ['head', 'index', 'commitNumber']);
    need(isCount(raw.git.commitNumber) && !scenario.git?.remote && (raw.git.commitNumber > 0 || raw.git.head.length === 0));
    git = {
      head: { branch: 'main' }, commitNumber: raw.git.commitNumber, branches: [], index: pairs(raw.git.index),
      merge: null, conflicts: [], commits: [], remote: null,
    };
  }
  const state = readState({
    cwd: raw.cwd, nodes, git, network: { provider: network.id, state: network.create(scenario.network ?? {}) },
    observations: raw.observations, texts,
  }, scenario, network);
  if (git?.commitNumber) {
    const tree = new Map(raw.git.head.map(item => [item.path, item.text]));
    need([...tree].every(([path, value]) => isPath(path) && path !== scenario.git.root && isWithin(scenario.git.root, path) && isText(value)));
    need(tree.size === raw.git.head.length);
    const id = createCommit(state.git, { parents: [], author: state.user, message: '以前の保存データから引き継ぎ', tree });
    state.git.branches.set('main', id);
  }
  return state;
}

export function deserialize(json, findScenario, network, system) {
  if (typeof json !== 'string' || json.length > LIMITS.saveBytes || utf8Length(json) > LIMITS.saveBytes) {
    return { code: 'INVALID_SAVE' };
  }
  try {
    const raw = JSON.parse(json);
    need(raw !== null && typeof raw === 'object' && Number.isInteger(raw.schemaVersion));
    if (![1, SCHEMA_VERSION, SYSTEM_SCHEMA_VERSION].includes(raw.schemaVersion)) return { code: 'UNSUPPORTED_SAVE_VERSION' };
    need(!hasDuplicateKeys(json));
    shape(raw, ['schemaVersion', 'scenarioId', 'scenarioVersion', 'revision', 'state']);
    need(typeof raw.scenarioId === 'string' && isCount(raw.scenarioVersion) && isCount(raw.revision));
    const scenario = findScenario(raw.scenarioId, raw.scenarioVersion);
    if (!scenario) return { code: 'SCENARIO_MISMATCH' };
    need(raw.schemaVersion === SYSTEM_SCHEMA_VERSION ? Boolean(scenario.system || raw.state?.git?.extra) : !scenario.system && !raw.state?.git?.extra);
    const state = (raw.schemaVersion === 1 ? readV1State : readState)(raw.state, scenario, network, scenario.system && system);
    const session = { scenario, revision: raw.revision, state };
    need(withinLimits(state, serialize(session, network)));
    return { code: 'OK', session };
  } catch {
    return { code: 'INVALID_SAVE' };
  }
}
