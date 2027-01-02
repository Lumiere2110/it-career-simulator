// 仮想 Linux の入口。createRuntime({ …, system: linux }) に渡して使う。
// scenario.system がある教材だけが、この環境で動く。ほかの教材の動きは変わらない。
//
// scenario.system = {
//   time: '2027-01-04 09:00:00', hostname, user, memory（バイト）,
//   users: [{ name, uid, groups, home, shell, comment, login }], groups: [{ name, gid, members }],
//   owners: { パス: '利用者:グループ' }（中身にも付く）, sizes: { パス: バイト }, times: { パス: 日時 }, links: { パス: 先 },
//   disks: [{ device, mount, size, used }], services: { 名前: { enabled, active } },
//   programs（machine.mjs）, processes: [{ user, command, cpu, memory, stubborn, ports }],
//   journal: [{ t, unit, priority, text }], crontabs: { 利用者: 文字 }, env: { 名前: 値 }
// }
import { allows, descendantsOf, diskUsage, isWithin, parentOf, resolvePath, sizeOf } from '../fs.mjs';
import { groupName, identityOf, readGroups, readUsers, userName, writeGroups, writeUsers } from './accounts.mjs';
import { encodingTools } from './encoding-tools.mjs';
import { fileTools } from './file-tools.mjs';
import { asUser, createMachine, holds, LIMIT, loadUnit, unitNames } from './machine.mjs';
import { DIFFERENCES, MANUAL } from './manual.mjs';
import { compile } from './regex.mjs';
import { awk } from './awk.mjs';
import { LimitFault } from './budget.mjs';
import { createShell, SHELL_LIMITS } from './shell.mjs';
import { sed } from './sed.mjs';
import { loginVars, systemTools } from './system-tools.mjs';
import { textTools } from './text-tools.mjs';
import { parseTime } from './time.mjs';

const GB = 1024 ** 3;
const HISTORY = 100;
export const OS_LIMITS = { lineLength: 4096, ...SHELL_LIMITS, ...LIMIT };

function help(ctx, args, io) {
  if (!args.length) {
    io.out.write(Object.entries(MANUAL).map(([name, [summary]]) => `${name.padEnd(12)}${summary}\n`).join('') + '「man コマンド」で、使い方とオプションを確認できます。\n');
    return 0;
  }
  const name = args.at(-1) === '[' ? 'test' : args.at(-1);
  const page = Object.hasOwn(MANUAL, name) ? MANUAL[name] : null;
  if (!page) { io.err.write(`No manual entry for ${name}\n`); return 16; }
  const [summary, usage, extra] = page;
  io.out.write(`${name} - ${summary}\n\n使い方: ${usage}\n${extra ? `\n${extra}\n` : ''}${DIFFERENCES[name] ? `\n実際の Linux との違い: ${DIFFERENCES[name]}\n` : ''}`);
  return 0;
}
help.builtin = true;
export const tools = { ...fileTools, ...textTools, ...encodingTools, ...systemTools, sed, awk, help, man: help };

const clone = system => structuredClone(system);

// Git はプログラム側のエラーを code で返すので、端末の表示に直す。
// 模擬 Git の結果コードを、端末に出す文にする。
const GIT_MESSAGES = {
  NOT_IN_REPOSITORY: 'not a git repository (or any of the parent directories): .git', REVISION_NOT_FOUND: "'%' が見つかりません（枝・タグ・コミットの名前を確かめてください）",
  UNSUPPORTED_COMMAND: '% は、この研修環境では使えません。git help で使えるものを確認できます', INVALID_ARGUMENT: '% の使い方が違うか、この研修環境では対応していません',
  NOTHING_STAGED: 'コミットする変更がありません。先に git add してください', NO_COMMITS: 'まだコミットがありません', NOT_FOUND: "pathspec '%' に当たるファイルがありません",
  WOULD_OVERWRITE: '% の手元の変更が失われるため中止しました。コミットするか、git stash でしまってください', DIRTY_INDEX: '追加済みの変更があります。先にコミットするか、しまってください', DIRTY_WORK_TREE: 'コミットしていない変更があります。先にコミットするか、しまってください',
  MERGE_IN_PROGRESS: '統合の途中です。git merge --continue か --abort で終えてください', PICK_IN_PROGRESS: '取り込み・打ち消し・付け替えの途中です。--continue か --abort で終えてください', UNMERGED_PATHS: '% に解消していない競合があります。直して git add してください',
  NO_PICK: '% の途中ではありません', MERGE_COMMIT: '% は統合コミットです。この研修環境では、統合前のコミットを1件ずつ指定してください', NOT_FAST_FORWARD: '早送りできません',
  UNRELATED_HISTORIES: 'refusing to merge unrelated histories', NON_FAST_FORWARD: '% を送れません。リモートに手元にない変更があります。先に git pull してください', STALE_INFO: '% は、最後に受け取ったあとで誰かが更新しています。git fetch して確かめてください',
  PROTECTED_BRANCH: '% は保護されています。プルリクエストで変更してください', NO_REMOTE: "'origin' がありません。git remote add で登録してください", REMOTE_NOT_FOUND: "'%' というリポジトリは、この仮想環境にありません",
  NO_MERGE: '統合や取り込みの途中ではありません', NO_VERSION: '% は、そちら側では消されています。残すなら git add、消すなら git rm を使ってください',
  ALREADY_EXISTS: "'%' はすでにあります", ALREADY_INITIALIZED: 'すでに Git リポジトリです', ONE_REPOSITORY: 'この研修環境で使えるリポジトリは1つです（%）', IGNORED: '% は .gitignore の対象です', LOCAL_CHANGES: '% に変更があります。本当に消すなら -f を付けてください',
  FORCE_REQUIRED: '消すファイルを -n で確かめてから -f を付けてください', IS_DIRECTORY: '% はディレクトリです。-r を付けてください', NOT_TRACKED: '% は Git の管理外です', BRANCH_EXPECTED: '枝の上にいません（detached HEAD）',
};
const gitMessage = ({ code, subject = '' }) => GIT_MESSAGES[code]?.replace('%', subject) ?? `${code}${subject ? ': ' + subject : ''}`;

const gitTool = runGit => (ctx, args, io) => {
  const result = runGit(ctx.state, args);
  if (result.code !== 'OK') { io.err.write(`fatal: ${result.message ?? gitMessage(result)}\n`); return result.exitCode ?? 128; }
  io.out.write(result.stdout ?? '');
  io.err.write(result.stderr ?? '');
  return result.exitCode ?? 0;
};

// services: { git, network, callNetwork(state, name, args) }
function open(state, scenario, services) {
  const extend = { callNetwork: (name, args) => services.callNetwork(state, name, args) };
  const budget = { steps: 0, output: 0 };
  const shell = createShell({ state, scenario, tools, network: services.network, git: gitTool(services.git), extend, budget });
  // 別の利用者として、新しいシェルでコマンドを動かす（cron と systemd から使う）。
  const launch = (words, { who, vars, cwd }) => asUser(state, who, () => {
    const [out, err] = [{ text: '' }, { text: '' }];
    state.cwd = resolvePath(state, cwd).node?.type === 'directory' ? cwd : '/';
    const sh = shell.newShell(Object.fromEntries(Object.entries(vars).map(([name, value]) => [name, { value, exported: true }])), { depth: 1 });
    const code = shell.dispatch(sh, words, { in: shell.empty(), out: shell.sink(out), err: shell.sink(err) });
    return { code, out: out.text, err: err.text };
  });
  extend.machine = createMachine({ state, scenario, launch });
  return { shell, machine: extend.machine };
}

const silent = shell => ({ in: shell.empty(), out: shell.sink({ text: '' }), err: shell.sink({ text: '' }) });

// ログインし直した状態にする。/etc/environment、~/.profile、~/.bashrc の順に読む。
function login(state, shell, name, { home = true } = {}) {
  const { system } = state;
  const user = readUsers(state).find(item => item.name === name);
  system.who = identityOf(state, name);
  state.user = name;
  system.umask = 0o022;
  if (home) state.cwd = state.nodes.get(user.home)?.type === 'directory' ? user.home : '/';
  const vars = loginVars(user);
  for (const row of (state.nodes.get('/etc/environment')?.text ?? '').split('\n')) { const pair = /^([A-Za-z_]\w*)=(.*)$/.exec(row.trim()); if (pair) vars[pair[1]] = { value: pair[2].replace(/^"(.*)"$/, '$1'), exported: true }; }
  const sh = shell.newShell(vars);
  for (const file of ['.profile', '.bashrc']) {
    const node = state.nodes.get(`${user.home}/${file}`);
    if (node?.type === 'file' && allows(node, 'r', state)) { const { cwd } = state; shell.evaluate(sh, node.text, silent(shell)); state.cwd = cwd; }
  }
  system.vars = sh.vars;
}

function create(state, scenario, services) {
  const definition = scenario.system;
  const clock = parseTime(definition.time ?? '2027-01-04 09:00:00');
  // uid を省いた利用者には、書いた順に 1000 から番号を付ける。
  const given = definition.users ?? [{ name: 'trainee', groups: ['sudo'] }];
  let nextUid = 999;
  const numbered = given.map(user => { if (user.uid !== undefined) return user; do nextUid += 1; while (given.some(item => item.uid === nextUid)); return { ...user, uid: nextUid }; });
  const users = [
    { name: 'root', uid: 0, gid: 0, groups: [], home: '/root', shell: '/bin/bash' },
    { name: 'daemon', uid: 1, gid: 1, groups: [], home: '/usr/sbin', shell: '/usr/sbin/nologin' },
    ...numbered,
  ].map(user => ({ lock: 'x', comment: '', home: `/home/${user.name}`, shell: '/bin/bash', gid: user.uid, groups: [], ...user }));
  const groups = [{ name: 'adm', gid: 4 }, { name: 'sudo', gid: 27 }, { name: 'www-data', gid: 33 }, ...(definition.groups ?? [])].map(group => ({ members: [], ...structuredClone(group) }));
  for (const user of users) {
    if (!groups.some(group => group.gid === user.gid)) groups.push({ name: user.name, gid: user.gid, members: [] });
    for (const name of user.groups) { const group = groups.find(item => item.name === name); if (!group) throw new Error('unknown group: ' + name); if (!group.members.includes(user.name)) group.members.push(user.name); }
  }
  state.system = {
    who: { name: 'root', uid: 0, gid: 0, groups: [0] }, clock, booted: clock - 12 * 86_400, umask: 0o022, hostname: definition.hostname ?? 'training', vars: {}, status: 0, stack: [], pending: null,
    processes: [], units: {}, journal: [], disks: [], memory: definition.memory ?? 2 * GB, events: [], eventNumber: 0, crontabs: structuredClone(definition.crontabs ?? {}), history: [], nextPid: 1,
  };
  const { system } = state;
  const stampAll = (path, extra) => { const node = state.nodes.get(path); if (!node) throw new Error('unknown path: ' + path); state.nodes.set(path, { ...node, ...extra }); };
  const directory = (path, mode = 0o755) => { if (path !== '/' && !state.nodes.has(parentOf(path))) directory(parentOf(path)); if (!state.nodes.has(path)) state.nodes.set(path, { type: 'directory', mode }); };
  for (const path of ['/bin', '/usr/bin', '/usr/local/bin', '/usr/sbin', '/etc/systemd/system', '/home', '/var/log', '/opt', '/srv', '/dev']) directory(path);
  directory('/root', 0o700);
  directory('/tmp', 0o777);
  state.nodes.set('/dev/null', { type: 'file', mode: 0o666, text: '' });
  for (const user of users) if (user.home.startsWith('/home/')) directory(user.home, 0o750);
  for (const [path, target] of Object.entries(definition.links ?? {})) { directory(parentOf(path)); state.nodes.set(path, { type: 'symlink', mode: 0o777, target }); }
  for (const [path, node] of state.nodes) state.nodes.set(path, { ...node, uid: 0, gid: 0, mtime: clock - 86_400 });
  writeUsers(state, users);
  writeGroups(state, groups);
  for (const user of users) if (user.home.startsWith('/home/')) for (const path of [user.home, ...descendantsOf(state, user.home)]) stampAll(path, { uid: user.uid, gid: user.gid });
  const id = (list, name, field) => { const found = list.find(item => item.name === name); if (!found) throw new Error('unknown owner: ' + name); return found[field]; };
  for (const [path, owner] of Object.entries(definition.owners ?? {})) {
    const [user, group] = owner.split(':');
    const extra = { uid: id(users, user, 'uid'), gid: group ? id(groups, group, 'gid') : id(users, user, 'gid') };
    for (const target of [path, ...descendantsOf(state, path)]) stampAll(target, extra);
  }
  // 権限は、上で作った標準のディレクトリにも指定できる。
  for (const [path, mode] of Object.entries(scenario.modes ?? {})) stampAll(path, { mode: parseInt(mode, 8) });
  for (const [path, size] of Object.entries(definition.sizes ?? {})) stampAll(path, { size });
  for (const [path, time] of Object.entries(definition.times ?? {})) stampAll(path, { mtime: parseTime(time) });
  system.disks = (definition.disks ?? [{ device: '/dev/sda1', mount: '/', size: 20 * GB, used: 0.3 }]).map(({ device, mount, size }) => ({ device, mount, size, base: 0 }));
  (definition.disks ?? [{ used: 0.3 }]).forEach(({ used = 0 }, n) => { const disk = system.disks[n]; disk.base = Math.max(0, Math.round(disk.size * used) - diskUsage(state, disk)); });

  const { shell, machine } = open(state, scenario, services);
  machine.addProcess({ ppid: 0, user: 'root', command: '/sbin/init', memory: 12 * 1024 ** 2, started: clock - 12 * 86_400 });
  system.nextPid = 412;
  for (const proc of definition.processes ?? []) machine.addProcess({ started: clock - 3600, ...proc });
  for (const entry of definition.journal ?? []) system.journal.push({ pid: 1, priority: 6, unit: 'system', ...entry, t: parseTime(entry.t) });
  for (const [name, { enabled = false, active = false }] of Object.entries(definition.services ?? {})) {
    const unit = loadUnit(state, name);
    if (!unit) throw new Error('unknown unit: ' + name);
    unit.enabled = enabled;
    if (active) machine.startUnit(name);
  }
  for (const name of unitNames(state)) loadUnit(state, name);
  machine.advance(definition.elapsed ?? 0);
  login(state, shell, definition.user ?? (definition.users?.[0].name ?? 'trainee'), { home: scenario.cwd === undefined });
  for (const [name, value] of Object.entries(definition.env ?? {})) system.vars[name] = { value, exported: true };
  system.events = [];
  system.eventNumber = 0;
  if (scenario.cwd !== undefined) state.cwd = scenario.cwd;
}

// できごとの記録が増えすぎたら、どの判定にも使わない古いものを捨てる。長く使っても、操作を断らないため。
const referred = new WeakMap();
function trimEvents(state, scenario) {
  const { system } = state;
  if (system.events.length <= LIMIT.events) return;
  if (!referred.has(scenario)) {
    const found = { events: [], roots: [] };
    const visit = value => {
      if (!value || typeof value !== 'object') return;
      if (typeof value.event === 'string') found.events.push(value);
      if (value.kind === 'removed_only_within') found.roots.push(value.roots);
      Object.values(value).forEach(visit);
    };
    visit([scenario.tasks, scenario.review]);
    referred.set(scenario, found);
  }
  const { events, roots } = referred.get(scenario);
  // 範囲の外の削除は、最初の1件が残っていれば不合格と分かる。
  const outside = new Set(roots.map(list => system.events.find(item => item.kind === 'remove' && !list.some(root => isWithin(root, item.target)))));
  const needed = item => outside.has(item) || events.some(({ event, target, user }) => item.kind === event && (target === undefined || item.target === target) && (user === undefined || item.user === user));
  let extra = system.events.length - LIMIT.events / 2;
  system.events = system.events.filter(item => extra <= 0 || needed(item) || (extra -= 1, false));
}

// 1行（または貼り付けた複数行）を動かす。コマンドの失敗は code: 'OK' のまま、exitCode と stderr で表す。
function run(state, scenario, line, services) {
  const { system } = state;
  const { shell } = open(state, scenario, services);
  const [out, err] = [{ text: '' }, { text: '' }];
  const sh = shell.newShell(system.vars);
  sh.status = system.status;
  if (line.trim()) system.history = [...system.history, line].slice(-HISTORY);
  try {
    shell.evaluate(sh, line, { in: shell.empty(), out: shell.sink(out), err: shell.sink(err) });
  } catch (problem) {
    if (problem instanceof LimitFault || problem instanceof RangeError) return { code: 'LIMIT_EXCEEDED', subject: problem.message === 'output' ? '出力が多すぎます' : '処理が終わりません。繰り返しの条件を確かめてください' };
    throw problem;
  }
  system.status = sh.status;
  if (system.pending) {
    const { name, login: fresh } = system.pending;
    system.pending = null;
    system.stack.push({ name: system.who.name, who: system.who, cwd: state.cwd, umask: system.umask, vars: sh.vars });
    const { cwd } = state;
    login(state, shell, name, { home: fresh });
    if (!fresh) state.cwd = cwd;
  } else if (sh.left && system.stack.length) {
    const back = system.stack.pop();
    system.who = back.who;
    state.user = back.name;
    state.cwd = state.nodes.get(back.cwd)?.type === 'directory' ? back.cwd : '/';
    system.umask = back.umask;
    system.vars = back.vars;
    out.text += 'exit\n';
  } else system.vars = sh.vars;
  system.clock += 1;
  trimEvents(state, scenario);
  return { code: 'OK', data: { stdout: out.text, stderr: err.text, exitCode: system.status } };
}

// 条件の判定 -------------------------------------------------------------

const eventHits = (state, { event, target, user }) => state.system.events.filter(item => item.kind === event && (target === undefined || item.target === target) && (user === undefined || item.user === user));

// cloneState と services は runtime が渡す。判定のための操作は複製の上で行い、元の状態は変えない。
function checksFor({ cloneState, scenario, services, judge, initial }) {
  let start = null;
  return {
    // 教材の開始時と比べて、roots の外の内容・権限・所有者が変わっていないこと。プログラムが書くログは除く。
    only_changed_within: (state, { roots }) => {
      start ??= initial();
      const skipped = [...roots, '/tmp', '/var/tmp', ...Object.values(scenario.system.programs ?? {}).map(program => program.log).filter(Boolean)];
      const view = node => node && JSON.stringify([node.type, node.mode, node.uid, node.gid, node.text ?? null, node.target ?? null]);
      return [...new Set([...start.nodes.keys(), ...state.nodes.keys()])].every(path => skipped.some(root => isWithin(root, path)) || view(start.nodes.get(path)) === view(state.nodes.get(path)));
    },
    owner_equals: (state, { path, owner }) => { const node = state.nodes.get(path); return Boolean(node) && `${userName(state, node.uid)}:${groupName(state, node.gid)}` === owner; },
    link_resolves: (state, { path, target }) => state.nodes.get(path)?.type === 'symlink' && asUser(state, { name: 'root', uid: 0, gid: 0, groups: [0] }, () => resolvePath(state, path).path) === target,
    // その利用者が、新しくログインしたときに使えるか。access は 'r' 'w' 'x' か、全部が要る組（'rw' など）。
    access_is: (state, { user, path, access, allowed }) => {
      const who = identityOf(state, user);
      if (!who) return false;
      return asUser(state, who, () => { const found = resolvePath(state, path); return found.code === 'OK' && found.node !== null && [...access].every(bit => allows(found.node, bit, state)); }) === allowed;
    },
    user_is: (state, { name, absent = false, groups, excluded = [], shell, home }) => {
      const user = readUsers(state).find(item => item.name === name);
      if (absent || !user) return absent && !user;
      const inside = identityOf(state, name).groups.map(gid => groupName(state, gid));
      return (groups ?? []).every(group => inside.includes(group)) && !excluded.some(group => inside.includes(group)) && (shell === undefined || user.shell === shell) && (home === undefined || user.home === home);
    },
    group_exists: (state, { name }) => readGroups(state).some(group => group.name === name),
    unit_is: (state, { unit, active, enabled }) => { const item = state.system.units[unit]; return Boolean(item) && (active === undefined || (item.active === 'active') === active) && (enabled === undefined || item.enabled === enabled); },
    process_count: (state, { command, min = 0, max = Infinity }) => { const count = state.system.processes.filter(item => item.command.includes(command)).length; return count >= min && count <= max; },
    disk_below: (state, { mount, percent }) => { const disk = state.system.disks.find(item => item.mount === mount); return Boolean(disk) && diskUsage(state, disk) / disk.size * 100 <= percent; },
    size_below: (state, { path, bytes }) => { const node = state.nodes.get(path); return Boolean(node) && sizeOf(node) <= bytes; },
    machine_holds: (state, { rule }) => holds(state, rule),
    happened: (state, condition) => eventHits(state, condition).length > 0,
    never_happened: (state, condition) => eventHits(state, condition).length === 0,
    // first の最初の操作が、then の最初の操作より前にあるか。
    happened_before: (state, { first, then }) => { const [a, b] = [eventHits(state, first), eventHits(state, then)]; return a.length > 0 && b.length > 0 && Math.min(...a.map(item => item.first)) < Math.min(...b.map(item => item.first)); },
    removed_only_within: (state, { roots }) => eventHits(state, { event: 'remove' }).every(item => roots.some(root => isWithin(root, item.target))),
    // 完成した環境の複製で、実際にコマンドを動かして確かめる。答えの書き方は問わない。
    //   { user, at（日時まで進める）, advance（秒）, run, exit, stdout, stdoutIncludes, stdoutMatches, stderrIncludes, then: 条件 }
    probe: (state, { user, at, advance = 0, run: line, exit = 0, stdout, stdoutIncludes, stdoutMatches, stderrIncludes, then, setup }) => {
      const copy = cloneState(state);
      copy.system = clone(state.system);
      copy.system.stack = [];
      const { shell, machine } = open(copy, scenario, services);
      const folder = path => { if (!copy.nodes.has(path)) { folder(parentOf(path)); copy.nodes.set(path, { type: 'directory', mode: 0o755, uid: 0, gid: 0, mtime: copy.system.clock }); } };
      for (const path of Object.keys(setup?.files ?? {})) folder(parentOf(path));
      for (const [path, content] of Object.entries(setup?.files ?? {})) copy.nodes.set(path, { type: 'file', mode: 0o644, uid: 0, gid: 0, mtime: copy.system.clock, ...copy.nodes.get(path), text: content });
      try {
        const seconds = at === undefined ? advance : parseTime(at) - copy.system.clock;
        if (seconds > 0) machine.advance(seconds);
        if (user !== undefined) { if (!identityOf(copy, user)) return false; login(copy, shell, user); }
      } catch (problem) { if (problem instanceof LimitFault || problem instanceof RangeError) return false; throw problem; }
      if (line !== undefined) {
        const result = run(copy, scenario, line, services);
        if (result.code !== 'OK') return false;
        const { data } = result;
        if (exit !== null && data.exitCode !== exit) return false;
        if (stdout !== undefined && data.stdout.trimEnd() !== stdout.trimEnd()) return false;
        if (stdoutIncludes !== undefined && !data.stdout.includes(stdoutIncludes)) return false;
        if (stdoutMatches !== undefined && !compile(stdoutMatches, { extended: true })?.test(data.stdout.trimEnd())) return false;
        if (stderrIncludes !== undefined && !data.stderr.includes(stderrIncludes)) return false;
      }
      return then === undefined || judge(then, copy).length === 0;
    },
  };
}

// 保存データの検査 -------------------------------------------------------

const need = condition => { if (!condition) throw new Error('INVALID_SAVE'); };
const count = value => Number.isSafeInteger(value) && value >= 0;
const text = value => typeof value === 'string' && value.isWellFormed();
const nullable = check => value => value === null || check(value);
const listOf = (check, max = 1000) => value => Array.isArray(value) && value.length <= max && value.every(check);
const mapOf = check => value => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.values(value).every(check);
const shape = fields => value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === Object.keys(fields).length && Object.entries(fields).every(([key, check]) => Object.hasOwn(value, key) && check(value[key]));
const flag = value => typeof value === 'boolean';
const identity = shape({ name: text, uid: count, gid: count, groups: listOf(count) });
const variables = mapOf(shape({ value: text, exported: flag }));
const validSystem = shape({
  who: identity, clock: count, booted: count, umask: value => count(value) && value <= 0o777, hostname: text, vars: variables, status: value => count(value) && value <= 255,
  stack: listOf(shape({ name: text, who: identity, cwd: text, umask: count, vars: variables }), 16), pending: value => value === null,
  processes: listOf(value => shape({ pid: count, ppid: count, user: text, command: text, program: nullable(text), unit: nullable(text), ports: listOf(count), cpu: value2 => Number.isFinite(value2) && value2 >= 0, memory: count, started: count, grows: count, logs: count, crashAt: nullable(count), ...(Object.hasOwn(value ?? {}, 'stubborn') && { stubborn: flag }) })(value), LIMIT.processes),
  units: mapOf(shape({ text, active: value => ['active', 'inactive', 'failed'].includes(value), enabled: flag, pid: nullable(count), since: nullable(count), result: nullable(text) })),
  journal: listOf(shape({ t: count, unit: text, pid: count, priority: value => count(value) && value <= 7, text }), LIMIT.journal),
  disks: listOf(shape({ device: text, mount: text, size: count, base: count }), 8), memory: count,
  events: listOf(shape({ kind: text, target: text, user: text, first: count, last: count, count }), LIMIT.events), eventNumber: count, crontabs: mapOf(text), history: listOf(text, HISTORY), nextPid: count,
});
function validate(system, scenario) {
  need(Boolean(scenario.system) === (system !== undefined));
  if (system) need(validSystem(system) && system.disks.some(disk => disk.mount === '/'));
}

// 画面の表示用。
function describe(state) {
  const { system } = state;
  return structuredClone({
    user: system.who.name, groups: system.who.groups.map(gid => groupName(state, gid)), clock: system.clock, hostname: system.hostname, status: system.status,
    env: Object.fromEntries(Object.entries(system.vars).filter(([, item]) => item.exported).map(([name, item]) => [name, item.value])),
    users: readUsers(state), groupList: readGroups(state), memory: { total: system.memory, used: system.processes.reduce((sum, item) => sum + item.memory, 0) },
    processes: system.processes.map(({ pid, ppid, user, command, unit, ports, cpu, memory, started }) => ({ pid, ppid, user, command, unit, ports, cpu, memory, started })),
    units: Object.entries(system.units).map(([name, { active, enabled, pid, result, since }]) => ({ name, active, enabled, pid, result, since })),
    disks: system.disks.map(disk => ({ device: disk.device, mount: disk.mount, size: disk.size, used: diskUsage(state, disk) })), journal: system.journal.slice(-100), history: system.history,
  });
}
const describeNode = (state, node) => ({ owner: userName(state, node.uid), group: groupName(state, node.gid), size: sizeOf(node), modified: node.mtime, ...(node.target !== undefined && { target: node.target }) });
const withinLimits = state => state.system.events.length <= LIMIT.events && state.system.processes.length <= LIMIT.processes;

export const linux = { create, run, clone, validate, checksFor, describe, describeNode, withinLimits, limits: OS_LIMITS };
