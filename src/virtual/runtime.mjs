// 仮想ワークスペースの入口。UI と進行管理はこのファイルの createRuntime だけを使う。
import { commands } from './commands.mjs';
import { assertCondition, unmetConditions } from './conditions.mjs';
import { ok, fail, parentOf, readFile, removePath, resolvePath, writeFile } from './fs.mjs';
import { buildGit, mergePull, openPull, pullDiff, reviewPull, runEvents, runGit, submitReview } from './git.mjs';
import { hasGlob, parseLine, splitV1, wordText } from './lexer.mjs';
import { basicNetwork } from './network.mjs';
import { matchGlob } from './pattern.mjs';
import { LIMITS, deserialize, serialize, userOf, overLimit, utf8Length } from './save.mjs';

const HISTORY = 200;
const V1_COMMANDS = ['pwd', 'cd', 'cat', 'git', 'resolve', 'tcp-check'];
const V1_GIT = ['status', 'add', 'commit'];
const V1_FIELDS = ['cwd', 'path', 'text', 'entries', 'commitNumber', 'host', 'outcome', 'address', 'port'];

const cloneState = state => ({
  ...state,
  nodes: new Map(state.nodes),
  observations: [...state.observations],
  network: structuredClone(state.network),
  ...(state.system && { system: structuredClone(state.system) }),
  git: state.git && {
    ...state.git, commits: new Map(state.git.commits), branches: new Map(state.git.branches),
    index: new Map(state.git.index), conflicts: new Set(state.git.conflicts),
    remote: state.git.remote && {
      ...state.git.remote, branches: new Map(state.git.remote.branches), tracking: new Map(state.git.remote.tracking),
      pulls: structuredClone(state.git.remote.pulls),
    },
    ...(state.git.extra && { extra: {
      ...state.git.extra, stash: [...state.git.extra.stash], tags: new Map(state.git.extra.tags), remoteTags: new Map(state.git.extra.remoteTags),
      reflog: [...state.git.extra.reflog], picking: state.git.extra.picking && { ...state.git.extra.picking }, fired: [...state.git.extra.fired],
    } }),
  },
});

function buildNodes(scenario) {
  const nodes = new Map([['/', { type: 'directory', mode: 0o755 }]]);
  const addDirectory = path => {
    if (nodes.has(path)) return;
    addDirectory(parentOf(path));
    nodes.set(path, { type: 'directory', mode: 0o755 });
  };
  for (const path of [scenario.cwd ?? '/', ...(scenario.directories ?? [])]) addDirectory(path);
  for (const [path, text] of Object.entries(scenario.files ?? {})) {
    addDirectory(parentOf(path));
    nodes.set(path, { type: 'file', mode: 0o644, text });
  }
  // 仮想 Linux では、標準のディレクトリと所有者を作ったあとに system が付ける。
  for (const [path, mode] of Object.entries(scenario.system ? {} : scenario.modes ?? {})) {
    nodes.set(path, { ...nodes.get(path), mode: parseInt(mode, 8) });
  }
  return nodes;
}

function buildState(scenario, network, system) {
  const git = scenario.git ? buildGit(scenario.git) : null;
  const files = { ...Object.fromEntries(git?.index ?? []), ...scenario.files };
  const directories = [...(scenario.directories ?? []), ...(git ? [git.root] : [])];
  const state = {
    user: userOf(scenario), cwd: scenario.cwd, git,
    nodes: buildNodes({ ...scenario, files, directories }),
    network: network.create(scenario.network ?? {}), observations: [],
  };
  if (scenario.system) system.create(state, scenario, servicesFor(scenario, network));
  return state;
}

// 一致するパスがなければ、実シェルと同じく書いたままの文字を渡す。
function expandGlob(state, word) {
  const text = wordText(word);
  const segments = [[]];
  for (const cell of word) {
    if (cell.char === '/') segments.push([]);
    else segments.at(-1).push(cell);
  }
  let paths = text.startsWith('/') ? ['/'] : [''];
  for (const segment of segments.filter(item => item.length)) {
    const next = [];
    for (const base of paths) {
      const prefix = base === '' || base.endsWith('/') ? base : base + '/';
      if (!hasGlob(segment)) {
        if (resolvePath(state, prefix + wordText(segment)).node) next.push(prefix + wordText(segment));
        continue;
      }
      const directory = resolvePath(state, base || '.');
      if (directory.node?.type !== 'directory' || !(directory.node.mode & 0o400)) continue;
      const root = directory.path === '/' ? '/' : directory.path + '/';
      for (const path of state.nodes.keys()) {
        const name = path.slice(root.length);
        if (!path.startsWith(root) || name === '' || name.includes('/')) continue;
        if (name.startsWith('.') && segment[0].char !== '.') continue;
        if (matchGlob(segment, name)) next.push(prefix + name);
      }
    }
    paths = next;
  }
  return paths.length ? paths.sort() : [text];
}

function runLine(session, state, line, network) {
  const parsed = parseLine(line);
  if (parsed.error !== undefined) return fail('INVALID_INPUT', parsed.error);
  let stdin = null;
  let result;
  for (const command of parsed.commands) {
    const [name, ...args] = command.words.flatMap(word => hasGlob(word) ? expandGlob(state, word) : [wordText(word)]);
    if (command.input) {
      const input = readFile(state, wordText(command.input));
      if (input.code !== 'OK') return input;
      stdin = input.node.text;
    }
    // 実シェルと同じく、出力先はコマンドより先に空にする（cat a > a は a を空にする）。
    if (command.output && !command.append) {
      const opened = writeFile(state, wordText(command.output), '');
      if (opened.code !== 'OK') return opened;
    }
    if (name === 'git') result = runGit(state, args, gitSetting(session.scenario));
    else if (Object.hasOwn(commands, name)) {
      result = commands[name]({ state, stdin, network, history: session.history }, args);
    } else if (Object.hasOwn(network.commands, name)) {
      result = callNetwork(network, session.scenario.network)(state, name, args);
    } else return fail('UNSUPPORTED_COMMAND', name);
    if (result.code !== 'OK') return { ...result, subject: result.subject ?? name };
    let stdout = result.stdout ?? '';
    if (stdout.length > LIMITS.saveBytes) return fail('LIMIT_EXCEEDED', name);
    if (command.output) {
      const written = writeFile(state, wordText(command.output), stdout, { append: command.append });
      if (written.code !== 'OK') return written;
      stdout = '';
    }
    stdin = stdout;
  }
  return ok({ data: { ...result.data, stdout: stdin, exitCode: result.exitCode ?? 0 } });
}

// ネットワークのコマンドを、注入されたシミュレーターで動かす。
function callNetwork(network, definition) {
  return (state, name, args) => {
    const result = network.execute({ name, args, state: state.network, definition: definition ?? {} });
    if (result.code === 'OK') {
      state.network = result.state ?? state.network;
      for (const item of result.observations ?? []) {
        const key = JSON.stringify(item);
        if (!state.observations.some(known => JSON.stringify(known) === key)) state.observations.push(item);
      }
    }
    return result;
  };
}

function runV1(session, state, line, network) {
  const words = splitV1(line);
  if (!words) return fail('INVALID_INPUT');
  const [name, sub] = words;
  if (!V1_COMMANDS.includes(name) || (name === 'git' && !V1_GIT.includes(sub))) return fail('UNSUPPORTED_COMMAND');
  const arity = { pwd: 1, cd: 2, cat: 2, resolve: 2, 'tcp-check': 3, git: { status: 2, add: 3, commit: 4 }[sub] };
  if (words.length !== arity[name]) return fail('INVALID_ARGUMENT');
  if (name === 'git' && sub === 'add') {
    const found = resolvePath(state, words[2]);
    if (found.code !== 'OK') return found;
    if (found.node?.type === 'directory') return fail('IS_DIRECTORY');
  }
  const result = runLine(session, state, words.join(' '), network);
  if (result.code !== 'OK') return result;
  const data = Object.fromEntries(Object.entries(result.data).filter(([key]) => V1_FIELDS.includes(key)));
  return ok({ data });
}

// 教材が用意する、つなげるリモートと、同僚の操作。
const gitSetting = scenario => ({ remotes: scenario.remotes, events: scenario.git?.events ?? scenario.gitEvents });
// 画面からの操作の後にも、同僚の操作を起こす。
function withEvents(state, scenario, name, result) {
  if (result.code === 'OK') runEvents(state, name, gitSetting(scenario));
  return result;
}
const servicesFor = (scenario, network) => ({ git: (state, args) => runGit(state, args, gitSetting(scenario)), network, callNetwork: callNetwork(network, scenario.network) });

// system: 仮想 Linux（os/kernel.mjs の linux）。scenario.system のある教材にだけ必要。
// profile: 'training' は全機能。'v1' は共通インターフェース v1 の文法・コマンド・data だけに絞る。
export function createRuntime({ scenarios, network = basicNetwork, profile = 'training', system = null }) {
  // 仮想 Linux の条件は、判定のときに環境の複製でコマンドを動かすことがある。
  const extraChecks = scenario => {
    if (!scenario.system) return {};
    if (!system || profile === 'v1') throw new Error('scenario needs a system: ' + scenario.id);
    const checks = system.checksFor({ cloneState, scenario, services: servicesFor(scenario, network), initial: () => buildState(scenario, network, system), judge: (condition, state) => unmetConditions(condition, state, checks) });
    return checks;
  };
  const checksOf = new Map(scenarios.map(scenario => [scenario, extraChecks(scenario)]));
  for (const scenario of scenarios) {
    for (const condition of Object.values(scenario.tasks ?? {})) assertCondition(condition, checksOf.get(scenario));
    for (const rule of scenario.review?.rules ?? []) assertCondition(rule.condition, checksOf.get(scenario));
  }
  const sessions = new Map();
  let issued = 0;
  const findScenario = (id, version) => scenarios.find(item => item.id === id && item.version === version);
  const missing = () => ({ code: 'SESSION_NOT_FOUND', revision: null, data: null });
  const failed = (session, { code, subject }) => ({
    code, revision: session?.revision ?? null, data: null, ...(profile === 'training' && subject && { subject }),
  });

  function register(session) {
    const sessionId = 'session-' + (issued += 1);
    sessions.set(sessionId, { ...session, history: [] });
    return { code: 'OK', revision: session.revision, data: { sessionId } };
  }

  // すべての更新はここを通る。複製に適用し、成功して上限内のときだけ差し替える。
  function update(sessionId, expectedRevision, apply) {
    const session = sessions.get(sessionId);
    if (!session) return missing();
    if (expectedRevision !== session.revision) return failed(session, fail('REVISION_CONFLICT'));
    const state = cloneState(session.state);
    const result = apply(state, session);
    if (result.code !== 'OK') return failed(session, result);
    if (serialize({ ...session, state }, network) !== serialize(session, network)) {
      const next = { ...session, state, revision: session.revision + 1 };
      const reason = overLimit(state, serialize(next, network)) ?? (state.system && !system.withinLimits(state) ? 'プロセスが多すぎます' : null);
      // 簡易ターミナルの結果の形は変えない。
      if (reason) return failed(session, fail('LIMIT_EXCEEDED', state.system && reason));
      sessions.set(sessionId, next);
    }
    return { code: 'OK', revision: sessions.get(sessionId).revision, data: result.data ?? null };
  }

  const checkPath = path => typeof path === 'string' && !/[\p{Cc}\\]/u.test(path);
  const api = {
    createSession(scenarioId, scenarioVersion) {
      const scenario = findScenario(scenarioId, scenarioVersion);
      return scenario ? register({ scenario, revision: 0, state: buildState(scenario, network, system) })
        : failed(null, fail('SCENARIO_MISMATCH'));
    },
    execute(sessionId, expectedRevision, line) {
      return update(sessionId, expectedRevision, (state, session) => {
        const limit = profile === 'v1' ? 256 : state.system ? system.limits.lineLength : 1024;
        if (typeof line !== 'string' || line.length > limit || utf8Length(line) > limit || !line.isWellFormed()) {
          return fail('INVALID_INPUT');
        }
        if (line.trim()) session.history = [...session.history, line].slice(-HISTORY);
        if (state.system) return system.run(state, session.scenario, line, servicesFor(session.scenario, network));
        return (profile === 'v1' ? runV1 : runLine)(session, state, line, network);
      });
    },
    snapshot(sessionId) {
      const session = sessions.get(sessionId);
      return session ? { code: 'OK', revision: session.revision, data: serialize(session, network) } : missing();
    },
    restore(json) {
      const { code, session } = deserialize(json, findScenario, network, system);
      return session ? register(session) : failed(null, { code });
    },
    evaluate(sessionId, taskId) {
      const session = sessions.get(sessionId);
      if (!session) return missing();
      const tasks = session.scenario.tasks ?? {};
      if (!Object.hasOwn(tasks, taskId)) return failed(session, fail('TASK_NOT_FOUND'));
      const unmetConditionIds = unmetConditions(tasks[taskId], session.state, checksOf.get(session.scenario));
      const status = unmetConditionIds.length ? 'pending' : 'passed';
      return { code: 'OK', revision: session.revision, data: { taskId, revision: session.revision, status, unmetConditionIds } };
    },
    closeSession: sessionId => sessions.delete(sessionId) ? { code: 'OK', revision: null, data: null } : missing(),
  };
  if (profile === 'v1') return api;

  return {
    ...api,
    // 画面の表示用。返す値を書き換えても、セッションの状態は変わらない。
    inspect(sessionId) {
      const session = sessions.get(sessionId);
      if (!session) return missing();
      const { cwd, nodes, git, observations } = session.state;
      return {
        code: 'OK', revision: session.revision,
        data: structuredClone({
          cwd, history: session.history, observations,
          nodes: [...nodes].map(([path, node]) => ({ path, type: node.type, mode: node.mode, ...(session.state.system && system.describeNode(session.state, node)) })),
          ...(session.state.system && { system: system.describe(session.state) }),
          git: git && {
            root: git.root, head: git.head, branches: Object.fromEntries(git.branches), merging: git.merge !== null,
            conflicts: [...git.conflicts],
            ...(git.extra && { tags: Object.fromEntries([...git.extra.tags].map(([name, { id }]) => [name, id])), stash: git.extra.stash.map(({ message }) => message), picking: git.extra.picking?.kind ?? null }),
            remote: git.remote && { branches: Object.fromEntries(git.remote.branches), pulls: git.remote.pulls },
          },
        }),
      };
    },
    readFile(sessionId, path) {
      const session = sessions.get(sessionId);
      if (!session) return missing();
      const found = checkPath(path) ? readFile(session.state, path) : fail('INVALID_ARGUMENT');
      return found.code === 'OK'
        ? { code: 'OK', revision: session.revision, data: { path: found.path, text: found.node.text } }
        : failed(session, found);
    },
    pullDiff(sessionId, number) {
      const session = sessions.get(sessionId);
      if (!session) return missing();
      const found = pullDiff(session.state, number);
      return found.code === 'OK' ? { code: 'OK', revision: session.revision, data: found.data } : failed(session, found);
    },
    writeFile: (sessionId, expectedRevision, path, text) => update(sessionId, expectedRevision, state => {
      if (!checkPath(path) || typeof text !== 'string' || !text.isWellFormed()) return fail('INVALID_ARGUMENT');
      const written = writeFile(state, path, text);
      return written.code === 'OK' ? ok({ data: { path: written.path } }) : written;
    }),
    removeFile: (sessionId, expectedRevision, path) => update(sessionId, expectedRevision, state => {
      const removed = checkPath(path) ? removePath(state, path) : fail('INVALID_ARGUMENT');
      return removed.code === 'OK' ? ok({ data: { path: removed.removed[0] } }) : removed;
    }),
    openPull: (sessionId, expectedRevision, { title, body, source, target } = {}) => update(sessionId, expectedRevision, (state, { scenario }) =>
      withEvents(state, scenario, 'open-pull', openPull(state, { title, body, source, target }))),
    // 同僚の PR へのレビュー。コメントが空なら承認。修正を頼むと、シナリオの request-changes のできごとで同僚が直す。
    submitReview: (sessionId, expectedRevision, number, comments) => update(sessionId, expectedRevision, (state, { scenario }) =>
      withEvents(state, scenario, comments?.length ? 'request-changes' : 'approve', submitReview(state, number, comments))),
    // NPC は、シナリオの規則のうち PR の内容が満たさないものを指摘する。
    requestReview: (sessionId, expectedRevision, number) => update(sessionId, expectedRevision, (state, { scenario }) => {
      if (!state.git?.remote) return fail('NO_REMOTE');
      const findings = (scenario.review?.rules ?? [])
        .filter(({ condition }) => unmetConditions(condition, state, checksOf.get(scenario)).length)
        .map(({ condition, comment }) => ({ id: condition.id, comment }));
      return withEvents(state, scenario, 'review', reviewPull(state, number, findings, scenario.review?.reviewer ?? 'npc:reviewer'));
    }),
    mergePull: (sessionId, expectedRevision, number) => update(sessionId, expectedRevision, (state, { scenario }) =>
      withEvents(state, scenario, 'merge-pull', state.git?.remote ? mergePull(state, number) : fail('NO_REMOTE'))),
  };
}
