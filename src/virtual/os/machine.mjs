// 仮想のプロセス、サービス、ログ、時計。ホストのプロセスには触れない。
//
// プログラムの中身は動かさず、教材の scenario.system.programs に書いた振る舞いを使う。
//   { title, needs: [規則 + message], port, log, cpu, memory, ignoresTerm,
//     faults: [{ unless: 規則, cpu, memoryPerMinute, logPerMinute, crashAfter, text }],
//     http: { '/health': { body, needs: [規則], failBody } } }
// 設定は起動したときに読む。直しても、再起動するまで動きは変わらない（実物と同じ）。
//
// 規則: { kind: 'config', file, key, equals | oneOf | matches } 設定ファイルの「key=value」
//       { kind: 'env', name, equals | matches }   { kind: 'file', path, access: 'r' | 'w' | 'x' }
//       { kind: 'unit', unit }                     { kind: 'listening', port | file, key }
import { allows, diskUsage, resolvePath, sizeOf, writeFile } from '../fs.mjs';
import { identityOf, readUsers } from './accounts.mjs';
import { toCivil } from './time.mjs';

export const LIMIT = { journal: 300, processes: 64, events: 400, advance: 86_400 };
const UNIT_DIRECTORIES = ['/etc/systemd/system', '/lib/systemd/system'];
const MB = 1024 * 1024;

export function record(state, kind, target) {
  const { system } = state;
  system.eventNumber += 1;
  const known = system.events.find(item => item.kind === kind && item.target === target && item.user === system.who.name);
  if (known) { known.last = system.eventNumber; known.count += 1; return; }
  system.events.push({ kind, target, user: system.who.name, first: system.eventNumber, last: system.eventNumber, count: 1 });
}

export function log(state, unit, text, { pid = 1, priority = 6 } = {}) {
  const { system } = state;
  system.journal.push({ t: system.clock, unit, pid, priority, text });
  if (system.journal.length > LIMIT.journal) system.journal.splice(0, system.journal.length - LIMIT.journal);
}

export function parseUnit(text) {
  const sections = {};
  let section = null;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || /^[#;]/.test(line)) continue;
    const head = /^\[(\w+)\]$/.exec(line);
    if (head) { section = sections[head[1]] ??= {}; continue; }
    const pair = /^([A-Za-z]+)\s*=\s*(.*)$/.exec(line);
    if (pair && section) (section[pair[1]] ??= []).push(pair[2]);
  }
  return { section: (name, key) => sections[name]?.[key] ?? [], one: (name, key) => sections[name]?.[key]?.at(-1) };
}

export const unitName = name => /\.\w+$/.test(name) ? name : name + '.service';
export function unitFile(state, name) {
  for (const directory of UNIT_DIRECTORIES) { const node = state.nodes.get(`${directory}/${name}`); if (node?.type === 'file') return { path: `${directory}/${name}`, text: node.text }; }
  return null;
}
export const unitNames = state => [...new Set([...state.nodes.keys()].filter(path => UNIT_DIRECTORIES.some(directory => path.startsWith(directory + '/')) && path.endsWith('.service'))
  .map(path => path.slice(path.lastIndexOf('/') + 1)))].sort();
// 読み込み済みの定義。ファイルを直しても、daemon-reload までは古い定義のまま。
export function loadUnit(state, name) {
  const known = state.system.units[name];
  if (known) return known;
  const file = unitFile(state, name);
  return file ? (state.system.units[name] = { text: file.text, active: 'inactive', enabled: false, pid: null, since: null, result: null }) : null;
}
export const needsReload = (state, name) => { const file = unitFile(state, name); return Boolean(state.system.units[name]) && state.system.units[name].text !== file?.text; };

export const configValue = (text, key) => {
  let value;
  for (const line of text.split('\n')) { const pair = /^\s*([\w.-]+)\s*[=:]\s*(.*?)\s*$/.exec(line); if (pair && pair[1] === key) value = pair[2].replace(/^"(.*)"$/, '$1'); }
  return value;
};

// その利用者の立場で action を行う。
export function asUser(state, who, action) {
  const kept = [state.system.who, state.cwd, state.system.umask, state.user];
  state.system.who = who;
  state.user = who.name;
  try { return action(); } finally { [state.system.who, state.cwd, state.system.umask, state.user] = kept; }
}

const readable = (state, path) => { const found = resolvePath(state, path); return found.code === 'OK' && found.node?.type === 'file' && allows(found.node, 'r', state) ? found.node.text : null; };
const fits = (rule, value) => value !== undefined && (rule.equals === undefined || value === rule.equals) && (!rule.oneOf || rule.oneOf.includes(value))
  && (rule.matches === undefined || new RegExp(rule.matches).test(value));

export function holds(state, rule, env = {}) {
  const { system } = state;
  if (rule.kind === 'config') { const text = readable(state, rule.file); return text !== null && fits(rule, configValue(text, rule.key)); }
  if (rule.kind === 'env') return fits(rule, env[rule.name]);
  if (rule.kind === 'file') { const found = resolvePath(state, rule.path); return found.code === 'OK' && found.node !== null && [...(rule.access ?? 'r')].every(bit => allows(found.node, bit, state)); }
  if (rule.kind === 'unit') return system.units[rule.unit]?.active === 'active';
  if (rule.kind === 'listening') {
    const port = rule.port ?? Number(configValue(readable(state, rule.file) ?? '', rule.key));
    return system.processes.some(item => item.ports.includes(port));
  }
  throw new Error('unknown rule: ' + rule.kind);
}

const portOf = (state, port, env) => {
  if (port === undefined) return null;
  if (typeof port === 'number') return port;
  const value = port.env ? env[port.env] ?? port.default : configValue(readable(state, port.file) ?? '', port.key) ?? port.default;
  return Number(value);
};

export function memoryUsed(system) { return system.processes.reduce((sum, item) => sum + item.memory, 0); }

// 起動時の検査。問題があれば、そのプログラムが出すはずのメッセージを返す。
export function inspectProgram(state, program, env) {
  const missing = (program.needs ?? []).find(rule => !holds(state, rule, env));
  if (missing) return { problem: missing.message ?? '起動に必要な条件を満たしていません' };
  const port = portOf(state, program.port, env);
  if (port !== null) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) return { problem: `invalid port: ${port}` };
    if (port < 1024 && state.system.who.uid !== 0) return { problem: `bind: 0.0.0.0:${port}: Permission denied` };
    if (state.system.processes.some(item => item.ports.includes(port))) return { problem: `bind: 0.0.0.0:${port}: Address already in use` };
  }
  return { port };
}

const spaceMessage = { NO_SPACE: 'No space left on device', PERMISSION_DENIED: 'Permission denied', NOT_FOUND: 'No such file or directory' };

export function createMachine({ state, scenario, launch }) {
  const { system } = state;
  const programs = scenario.system.programs ?? {};
  const time = () => { const t = toCivil(system.clock); return `${t.year}-${[t.month, t.day].map(n => String(n).padStart(2, '0')).join('-')} ${[t.hour, t.minute, t.second].map(n => String(n).padStart(2, '0')).join(':')}`; };

  function addProcess(item) {
    const pid = system.nextPid;
    system.nextPid += 1;
    const proc = { pid, ppid: 1, user: system.who.name, command: '', program: null, unit: null, ports: [], cpu: 0, memory: 4 * MB, started: system.clock, grows: 0, logs: 0, crashAt: null, ...item };
    system.processes.push(proc);
    return proc;
  }

  // who の立場で、プログラムを動かし始める。
  function startProgram(path, command, { who, env, unit }) {
    const program = programs[path];
    return asUser(state, who, () => {
      const pid = system.nextPid;
      const refuse = text => { system.nextPid += 1; log(state, unit, text, { pid, priority: 3 }); return null; };
      const { problem, port } = inspectProgram(state, program, env);
      if (problem) return refuse(problem);
      if (program.log) {
        const written = writeFile(state, program.log, `${time()} INFO started\n`, { append: true });
        if (written.code !== 'OK') return refuse(`${program.log}: ${spaceMessage[written.code] ?? written.code}`);
      }
      const faults = (program.faults ?? []).filter(fault => !holds(state, fault.unless, env));
      const sum = key => faults.reduce((total, fault) => total + (fault[key] ?? 0), 0);
      const crash = faults.find(fault => fault.crashAfter !== undefined);
      const proc = addProcess({
        command, program: path, unit, ports: port === null ? [] : [port], cpu: Math.max(program.cpu ?? 1, ...faults.map(fault => fault.cpu ?? 0)), memory: program.memory ?? 32 * MB,
        grows: sum('memoryPerMinute'), logs: sum('logPerMinute'), crashAt: crash ? system.clock + crash.crashAfter : null,
      });
      faults.filter(fault => fault.text).forEach(fault => log(state, unit, fault.text, { pid: proc.pid, priority: 4 }));
      if (system.processes.length > LIMIT.processes) throw new Error('too many processes');
      return proc;
    });
  }

  const finish = (name, active, result) => Object.assign(system.units[name], { active, result, pid: null, since: system.clock });
  const failUnit = (name, text, result) => { log(state, name, text, { priority: 4 }); log(state, name, `${name}: Failed with result '${result}'.`, { priority: 4 }); finish(name, 'failed', result); return false; };

  function startUnit(name, depth = 0) {
    const unit = loadUnit(state, name);
    if (!unit) return false;
    if (unit.active === 'active') return true;
    const definition = parseUnit(unit.text);
    const title = `${name} - ${definition.one('Unit', 'Description') ?? name}`;
    for (const needed of definition.section('Unit', 'Requires').flatMap(line => line.split(/\s+/)).filter(Boolean)) {
      if (depth > 8 || !startUnit(unitName(needed), depth + 1)) { log(state, name, `Dependency failed for ${title}.`, { priority: 3 }); finish(name, 'inactive', 'dependency'); return false; }
    }
    log(state, name, `Starting ${title}...`);
    const userName = definition.one('Service', 'User') ?? 'root';
    const who = identityOf(state, userName);
    const command = (definition.one('Service', 'ExecStart') ?? '').trim();
    const failed = (reason, result = 'exit-code') => { failUnit(name, `${name}: Main process exited, code=exited, status=${reason}`, result); log(state, name, `Failed to start ${title}.`, { priority: 3 }); return false; };
    if (!command.startsWith('/')) { log(state, name, `${name}: ExecStart が絶対パスではないので、読み込めません`, { priority: 3 }); return failed('203/EXEC'); }
    if (!who) return failed('217/USER');
    const env = { PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin', HOME: readUsers(state).find(user => user.name === userName).home, USER: userName };
    for (const line of definition.section('Service', 'Environment')) for (const [, key, value] of line.matchAll(/"?([A-Za-z_]\w*)=([^\s"]*)"?/g)) env[key] = value;
    for (const source of definition.section('Service', 'EnvironmentFile')) {
      const node = resolvePath(state, source.replace(/^-/, '')).node;
      if (node?.type !== 'file') {
        if (source.startsWith('-')) continue;
        log(state, name, `${name}: Failed to load environment files: No such file or directory`, { priority: 3 });
        return failed('resources', 'resources');
      }
      for (const line of node.text.split('\n')) { const pair = /^([A-Za-z_]\w*)=(.*)$/.exec(line.trim()); if (pair) env[pair[1]] = pair[2].replace(/^"(.*)"$/, '$1'); }
    }
    const directory = definition.one('Service', 'WorkingDirectory');
    const words = command.split(/\s+/);
    const ready = asUser(state, who, () => {
      if (directory) { const found = resolvePath(state, directory); if (found.node?.type !== 'directory' || !allows(found.node, 'x', state)) return '200/CHDIR'; state.cwd = found.path; }
      const file = resolvePath(state, words[0]);
      if (file.code !== 'OK' || file.node?.type !== 'file') return '203/EXEC';
      if (!allows(file.node, 'x', state)) { log(state, name, `${name}: Failed to execute ${words[0]}: Permission denied`, { priority: 3 }); return '203/EXEC'; }
      return file;
    });
    if (typeof ready === 'string') return failed(ready);
    if (programs[ready.path]) {
      const proc = startProgram(ready.path, command, { who, env, unit: name });
      if (!proc) return failed('1/FAILURE');
      finish(name, 'active', null);
      unit.pid = proc.pid;
      log(state, name, `Started ${title}.`);
      return true;
    }
    // 登録のないファイルはスクリプトとして最後まで動かす（Type=oneshot と同じ扱い）。
    const done = launch(words, { who, vars: env, cwd: directory ?? '/' });
    for (const line of (done.out + done.err).split('\n').filter(Boolean).slice(-20)) log(state, name, line, { pid: system.nextPid });
    system.nextPid += 1;
    if (done.code !== 0) return failed(`${done.code}/FAILURE`);
    finish(name, 'inactive', null);
    log(state, name, `Finished ${title}.`);
    return true;
  }

  const removeProcess = pid => { system.processes = system.processes.filter(item => item.pid !== pid); };
  function stopUnit(name) {
    const unit = system.units[name];
    if (unit?.active !== 'active') { if (unit?.active === 'failed') finish(name, 'inactive', null); return; }
    const title = `${name} - ${parseUnit(unit.text).one('Unit', 'Description') ?? name}`;
    log(state, name, `Stopping ${title}...`);
    for (const other of Object.keys(system.units)) {
      if (system.units[other].active === 'active' && parseUnit(system.units[other].text).section('Unit', 'Requires').some(line => line.split(/\s+/).map(unitName).includes(name))) stopUnit(other);
    }
    const proc = system.processes.find(item => item.pid === unit.pid);
    if (programs[proc?.program]?.ignoresTerm) log(state, name, `${name}: State 'stop-sigterm' timed out. Killing.`, { priority: 4 });
    removeProcess(unit.pid);
    finish(name, 'inactive', null);
    log(state, name, `Stopped ${title}.`);
  }

  // プロセスが終わった。サービスなら、Restart= に従って状態を変える。
  function endProcess(proc, { clean, reason }) {
    removeProcess(proc.pid);
    const { unit: name } = proc;
    if (!name || system.units[name]?.pid !== proc.pid) return;
    const policy = parseUnit(system.units[name].text).one('Service', 'Restart') ?? 'no';
    if (clean) { finish(name, 'inactive', null); log(state, name, `${name}: Deactivated successfully.`); } else failUnit(name, `${name}: Main process exited, ${reason}`, reason.startsWith('code=killed') ? 'signal' : 'exit-code');
    if (policy === 'always' || (policy === 'on-failure' && !clean)) { log(state, name, `${name}: Scheduled restart job.`); startUnit(name); }
  }
  function signal(proc, name) {
    if (name === 'HUP' && proc.program) return true;
    if (name !== 'KILL' && programs[proc.program]?.ignoresTerm) return true;
    if (name !== 'KILL' && proc.stubborn) return true;
    endProcess(proc, name === 'KILL' ? { clean: false, reason: 'code=killed, status=9/KILL' } : { clean: true });
    return true;
  }

  function relieveMemory() {
    while (memoryUsed(system) > system.memory) {
      const [largest] = system.processes.filter(item => item.pid !== 1).sort((a, b) => b.memory - a.memory);
      if (!largest) return;
      log(state, 'kernel', `Out of memory: Killed process ${largest.pid} (${largest.command.split(' ')[0].split('/').at(-1)}) total-vm:${Math.round(largest.memory / 1024)}kB`, { pid: 0, priority: 2 });
      endProcess(largest, { clean: false, reason: 'code=killed, status=9/KILL' });
      if (system.processes.length && memoryUsed(system) > system.memory && system.processes.every(item => item.pid === 1)) return;
    }
  }

  const fields = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]];
  const inField = (source, value, [low, high]) => source.split(',').some(part => {
    const [, range, step] = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part);
    const [from, to] = range === '*' ? [low, high] : range.includes('-') ? range.split('-').map(Number) : [Number(range), step ? high : Number(range)];
    return value >= from && value <= to && (value - from) % Number(step ?? 1) === 0;
  });
  function cron() {
    const t = toCivil(system.clock);
    for (const [name, text] of Object.entries(system.crontabs)) {
      const env = {};
      for (const entry of readCrontab(text).entries) {
        if (entry.name) { env[entry.name] = entry.value; continue; }
        const [minute, hour, day, month, weekday] = entry.fields;
        const dayHit = inField(day, t.day, fields[2]);
        const weekHit = inField(weekday, t.weekday, fields[4]) || (t.weekday === 0 && inField(weekday, 7, fields[4]));
        // 日と曜日の両方を指定したときは、どちらかに当たれば動く（実物の cron と同じ）。
        const date = day !== '*' && weekday !== '*' ? dayHit || weekHit : dayHit && weekHit;
        if (!inField(minute, t.minute, fields[0]) || !inField(hour, t.hour, fields[1]) || !inField(month, t.month, fields[3]) || !date) continue;
        const who = identityOf(state, name);
        if (!who) continue;
        log(state, 'cron', `(${name}) CMD (${entry.command})`, { pid: system.nextPid });
        const home = readUsers(state).find(user => user.name === name).home;
        const done = launch(['/bin/sh', '-c', entry.command.replace(/(?<!\\)%[^]*$/, '').replaceAll('\\%', '%')], { who, vars: { PATH: '/usr/bin:/bin', HOME: home, LOGNAME: name, SHELL: '/bin/sh', ...env }, cwd: home });
        system.nextPid += 1;
        if (done.code !== 0) log(state, 'cron', `(${name}) 終了コード ${done.code}: ${(done.err || done.out).split('\n')[0]}`, { priority: 4 });
      }
    }
  }

  function growLog(proc, bytes) {
    const path = programs[proc.program]?.log;
    const node = path && state.nodes.get(path);
    if (!node) return;
    const disk = system.disks.filter(item => path.startsWith(item.mount)).sort((a, b) => b.mount.length - a.mount.length)[0];
    const free = disk.size - diskUsage(state, disk);
    const added = Math.min(bytes, Math.max(0, free));
    if (added > 0) state.nodes.set(path, { ...node, size: sizeOf(node) + added, mtime: system.clock });
    if (added < bytes) { log(state, proc.unit ?? 'kernel', `write ${path}: No space left on device`, { pid: proc.pid, priority: 3 }); proc.logs = 0; }
  }

  // 時間を進める。1分ごとに、メモリとログの増加、異常終了、定期実行を反映する。
  function advance(seconds) {
    const end = system.clock + seconds;
    while (system.clock < end) {
      const next = Math.min(end, (Math.floor(system.clock / 60) + 1) * 60);
      const part = (next - system.clock) / 60;
      system.clock = next;
      for (const proc of [...system.processes]) {
        proc.memory += Math.round(proc.grows * part);
        if (proc.logs) growLog(proc, Math.round(proc.logs * part));
        if (proc.crashAt !== null && system.clock >= proc.crashAt) endProcess(proc, { clean: false, reason: 'code=exited, status=1/FAILURE' });
      }
      relieveMemory();
      if (next % 60 === 0) cron();
    }
  }

  function request(port, path) {
    const proc = system.processes.find(item => item.ports.includes(port));
    if (!proc) return null;
    const pages = programs[proc.program]?.http;
    const page = pages?.[path];
    if (!page) return { status: pages ? 404 : 200, body: pages ? 'not found\n' : '' };
    const who = identityOf(state, proc.user) ?? system.who;
    const broken = asUser(state, who, () => (page.needs ?? []).find(rule => !holds(state, rule)));
    return broken ? { status: 503, body: (broken.message ?? page.failBody ?? 'unavailable') + '\n' } : { status: 200, body: page.body ?? 'ok\n' };
  }

  return { startUnit, stopUnit, startProgram, addProcess, signal, advance, request, relieveMemory };
}

// crontab の1行ずつ。読めない行は problems に入る。
export function readCrontab(text) {
  const entries = [];
  const problems = [];
  const names = { '@hourly': '0 * * * *', '@daily': '0 0 * * *', '@weekly': '0 0 * * 0', '@monthly': '0 0 1 * *' };
  text.split('\n').forEach((raw, n) => {
    let line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const pair = /^([A-Za-z_]\w*)\s*=\s*(.*)$/.exec(line);
    if (pair) { entries.push({ name: pair[1], value: pair[2].replace(/^"(.*)"$/, '$1') }); return; }
    for (const [name, value] of Object.entries(names)) if (line.startsWith(name + ' ')) line = value + line.slice(name.length);
    const parts = line.split(/\s+/);
    const limits = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]];
    const valid = (source, [low, high]) => source.split(',').every(part => { const found = /^(\*|(\d+)(?:-(\d+))?)(?:\/([1-9]\d*))?$/.exec(part); return found && (found[1] === '*' || (Number(found[2]) >= low && Number(found[3] ?? found[2]) <= high && Number(found[3] ?? found[2]) >= Number(found[2]))); });
    if (parts.length < 6 || !limits.every((limit, at) => valid(parts[at], limit))) { problems.push(n + 1); return; }
    entries.push({ fields: parts.slice(0, 5), command: line.replace(/^(\S+\s+){5}/, '') });
  });
  return { entries, problems };
}
