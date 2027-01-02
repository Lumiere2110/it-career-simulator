// 利用者、プロセス、サービス、ログ、時刻のコマンド。
import { descendantsOf, resolvePath, stamp, writeFile } from '../fs.mjs';
import { groupName, identityOf, readGroups, readUsers, writeGroups, writeUsers } from './accounts.mjs';
import { human } from './file-tools.mjs';
import { asUser, inspectProgram, loadUnit, log, memoryUsed, needsReload, parseUnit, readCrontab, record, unitFile, unitName, unitNames } from './machine.mjs';
import { complain, inputs, options, takeInput, usage } from './options.mjs';
import { compile } from './regex.mjs';
import { messageOf } from './shell.mjs';
import { formatTime, parseTime } from './time.mjs';

const NAME = /^[a-z_][a-z0-9_-]{0,31}$/;
const builtin = tool => Object.assign(tool, { builtin: true });
const isRoot = ctx => ctx.system.who.uid === 0;
const line = (io, text) => { io.out.write(text + '\n'); return 0; };
const table = (rows, right = []) => {
  const width = rows[0].map((_, n) => Math.max(...rows.map(row => String(row[n]).length)));
  return rows.map(row => row.map((cell, n) => n === row.length - 1 ? cell : right.includes(n) ? String(cell).padStart(width[n]) : String(cell).padEnd(width[n])).join(' ').trimEnd() + '\n').join('');
};

// 利用者とグループ -------------------------------------------------------

const whoami = (ctx, args, io) => line(io, ctx.system.who.name);

function id(ctx, args, io) {
  const { opts, rest, bad } = options(args, 'ugGn', { user: 'u', group: 'g', groups: 'G', name: 'n' });
  if (bad) return usage(io, 'id', bad, 1);
  const who = rest.length ? identityOf(ctx.state, rest[0]) : ctx.system.who;
  if (!who) return complain(io, 'id', `'${rest[0]}': no such user`);
  const named = gid => groupName(ctx.state, gid);
  if (opts.u) return line(io, opts.n ? who.name : who.uid);
  if (opts.g) return line(io, opts.n ? named(who.gid) : who.gid);
  if (opts.G) return line(io, who.groups.map(gid => opts.n ? named(gid) : gid).join(' '));
  return line(io, `uid=${who.uid}(${who.name}) gid=${who.gid}(${named(who.gid)}) groups=${who.groups.map(gid => `${gid}(${named(gid)})`).join(',')}`);
}
function groups(ctx, args, io) {
  const who = args.length ? identityOf(ctx.state, args[0]) : ctx.system.who;
  if (!who) return complain(io, 'groups', `'${args[0]}': no such user`);
  return line(io, (args.length ? `${args[0]} : ` : '') + who.groups.map(gid => groupName(ctx.state, gid)).join(' '));
}
function getent({ state }, [database, key], io) {
  const path = { passwd: '/etc/passwd', group: '/etc/group' }[database];
  if (!path) return complain(io, 'getent', `Unknown database: ${database ?? ''}`);
  const found = (state.nodes.get(path)?.text ?? '').split('\n').filter(row => row && (key === undefined || row.split(':')[0] === key || row.split(':')[2] === key));
  found.forEach(row => io.out.write(row + '\n'));
  return found.length ? 0 : 2;
}

const denied = (io, name) => complain(io, name, 'Permission denied.（管理者の権限が必要です。sudo を付けてください）');
const nextId = (taken, from) => { let n = from; while (taken.includes(n)) n += 1; return n; };

function useradd(ctx, args, io) {
  const { state } = ctx;
  const { opts, rest, bad } = options(args, 'mMrs:g:G:c:d:u:U', { 'create-home': 'm', system: 'r', shell: 's', gid: 'g', groups: 'G', comment: 'c', 'home-dir': 'd', uid: 'u' });
  if (bad || rest.length !== 1) return usage(io, 'useradd', bad ?? '利用者の名前を1つ指定してください');
  if (!isRoot(ctx)) return denied(io, 'useradd');
  const [name] = rest;
  const users = readUsers(state);
  const list = readGroups(state);
  if (!NAME.test(name)) return complain(io, 'useradd', `invalid user name '${name}'`, 3);
  if (users.some(user => user.name === name)) return complain(io, 'useradd', `user '${name}' already exists`, 9);
  const extra = (opts.G ?? '').split(',').filter(Boolean);
  const unknown = [...extra, ...(opts.g ? [opts.g] : [])].find(item => !list.some(group => group.name === item || String(group.gid) === item));
  if (unknown) return complain(io, 'useradd', `group '${unknown}' does not exist`, 6);
  if (!opts.g && list.some(group => group.name === name)) return complain(io, 'useradd', `group ${name} exists - if you want to add this user to that group, use -g.`, 9);
  const base = opts.r ? 900 : 1000;
  const uid = opts.u === undefined ? nextId(users.map(user => user.uid), base) : Number(opts.u);
  if (!Number.isInteger(uid) || users.some(user => user.uid === uid)) return complain(io, 'useradd', `UID ${opts.u} is not unique`, 4);
  let gid = list.find(group => group.name === opts.g || String(group.gid) === opts.g)?.gid;
  if (gid === undefined) { gid = nextId(list.map(group => group.gid), uid); list.push({ name, gid, members: [] }); }
  list.filter(group => extra.includes(group.name)).forEach(group => group.members.push(name));
  const home = opts.d ?? `/home/${name}`;
  writeUsers(state, [...users, { name, lock: 'x', uid, gid, comment: opts.c ?? '', home, shell: opts.s ?? '/bin/bash' }]);
  writeGroups(state, list);
  if (opts.m && !state.nodes.has(home)) state.nodes.set(home, { type: 'directory', mode: 0o750, ...stamp(state), uid, gid });
  record(state, 'useradd', name);
  return 0;
}

function usermod(ctx, args, io) {
  const { state } = ctx;
  const { opts, rest, bad } = options(args, 'aG:g:s:d:c:LU', { append: 'a', groups: 'G', gid: 'g', shell: 's', home: 'd', lock: 'L', unlock: 'U' });
  if (bad || rest.length !== 1) return usage(io, 'usermod', bad ?? '利用者の名前を1つ指定してください');
  if (!isRoot(ctx)) return denied(io, 'usermod');
  const users = readUsers(state);
  const list = readGroups(state);
  const user = users.find(item => item.name === rest[0]);
  if (!user) return complain(io, 'usermod', `user '${rest[0]}' does not exist`, 6);
  if (opts.G !== undefined) {
    const wanted = opts.G.split(',').filter(Boolean);
    const unknown = wanted.find(name => !list.some(group => group.name === name));
    if (unknown) return complain(io, 'usermod', `group '${unknown}' does not exist`, 6);
    for (const group of list) {
      const inside = group.members.includes(user.name);
      if (wanted.includes(group.name) && !inside) group.members.push(user.name);
      // -a がないと、書かなかったグループからは外れる（実物と同じ）。
      else if (!wanted.includes(group.name) && inside && !opts.a) group.members = group.members.filter(name => name !== user.name);
    }
  }
  if (opts.g) { const group = list.find(item => item.name === opts.g); if (!group) return complain(io, 'usermod', `group '${opts.g}' does not exist`, 6); user.gid = group.gid; }
  if (opts.s) user.shell = opts.s;
  if (opts.d) user.home = opts.d;
  if (opts.c !== undefined) user.comment = opts.c;
  if (opts.L) user.lock = '!';
  if (opts.U) user.lock = 'x';
  writeUsers(state, users);
  writeGroups(state, list);
  record(state, 'usermod', user.name);
  return 0;
}

function userdel(ctx, args, io) {
  const { state, system } = ctx;
  const { opts, rest, bad } = options(args, 'rf', { remove: 'r', force: 'f' });
  if (bad || rest.length !== 1) return usage(io, 'userdel', bad ?? '利用者の名前を1つ指定してください');
  if (!isRoot(ctx)) return denied(io, 'userdel');
  const users = readUsers(state);
  const user = users.find(item => item.name === rest[0]);
  if (!user) return complain(io, 'userdel', `user '${rest[0]}' does not exist`, 6);
  const running = system.processes.find(item => item.user === user.name);
  if (running && !opts.f) return complain(io, 'userdel', `user ${user.name} is currently used by process ${running.pid}`, 8);
  writeUsers(state, users.filter(item => item !== user));
  writeGroups(state, readGroups(state).filter(group => group.name !== user.name || group.members.some(name => name !== user.name)).map(group => ({ ...group, members: group.members.filter(name => name !== user.name) })));
  if (opts.r && state.nodes.has(user.home) && user.home !== '/') [user.home, ...descendantsOf(state, user.home)].forEach(path => state.nodes.delete(path));
  delete system.crontabs[user.name];
  record(state, 'userdel', user.name);
  return 0;
}

function groupadd(ctx, args, io) {
  const { opts, rest, bad } = options(args, 'g:r', { gid: 'g', system: 'r' });
  if (bad || rest.length !== 1) return usage(io, 'groupadd', bad ?? 'グループの名前を1つ指定してください');
  if (!isRoot(ctx)) return denied(io, 'groupadd');
  const list = readGroups(ctx.state);
  if (!NAME.test(rest[0])) return complain(io, 'groupadd', `'${rest[0]}' is not a valid group name`, 3);
  if (list.some(group => group.name === rest[0])) return complain(io, 'groupadd', `group '${rest[0]}' already exists`, 9);
  const gid = opts.g === undefined ? nextId(list.map(group => group.gid), opts.r ? 900 : 1000) : Number(opts.g);
  if (!Number.isInteger(gid) || list.some(group => group.gid === gid)) return complain(io, 'groupadd', `GID '${opts.g}' already exists`, 4);
  writeGroups(ctx.state, [...list, { name: rest[0], gid, members: [] }]);
  record(ctx.state, 'groupadd', rest[0]);
  return 0;
}
function groupdel(ctx, [name, ...more], io) {
  if (!name || more.length) return usage(io, 'groupdel', 'グループの名前を1つ指定してください');
  if (!isRoot(ctx)) return denied(io, 'groupdel');
  const list = readGroups(ctx.state);
  const group = list.find(item => item.name === name);
  if (!group) return complain(io, 'groupdel', `group '${name}' does not exist`, 6);
  const main = readUsers(ctx.state).find(user => user.gid === group.gid);
  if (main) return complain(io, 'groupdel', `cannot remove the primary group of user '${main.name}'`, 8);
  writeGroups(ctx.state, list.filter(item => item !== group));
  record(ctx.state, 'groupdel', name);
  return 0;
}
function gpasswd(ctx, [flag, user, group], io) {
  if (!['-a', '-d'].includes(flag) || !user || !group) return usage(io, 'gpasswd', '「gpasswd -a 利用者 グループ」（入れる）か「-d」（外す）の形で指定してください');
  if (!isRoot(ctx)) return denied(io, 'gpasswd');
  const list = readGroups(ctx.state);
  const found = list.find(item => item.name === group);
  if (!found) return complain(io, 'gpasswd', `group '${group}' does not exist in /etc/group`, 3);
  if (!readUsers(ctx.state).some(item => item.name === user)) return complain(io, 'gpasswd', `user '${user}' does not exist`, 3);
  if (flag === '-d' && !found.members.includes(user)) return complain(io, 'gpasswd', `user '${user}' is not a member of '${group}'`, 3);
  found.members = flag === '-a' ? [...new Set([...found.members, user])] : found.members.filter(name => name !== user);
  writeGroups(ctx.state, list);
  record(ctx.state, 'usermod', user);
  return line(io, flag === '-a' ? `Adding user ${user} to group ${group}` : `Removing user ${user} from group ${group}`);
}

// ログインした直後の環境変数。
export const loginVars = user => Object.fromEntries(Object.entries({ HOME: user.home, USER: user.name, LOGNAME: user.name, SHELL: user.shell, LANG: 'C.UTF-8',
  PATH: user.uid === 0 ? '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin' : '/usr/local/bin:/usr/bin:/bin' }).map(([name, value]) => [name, { value, exported: true }]));

function enter(ctx, io, name, { login, command }) {
  const { state, system } = ctx;
  const user = readUsers(state).find(item => item.name === name);
  if (!user) return complain(io, 'su', `user ${name} does not exist or the user entry does not contain all the required fields`);
  if (/nologin|false$/.test(user.shell)) return complain(io, 'su', `This account is currently not available.`);
  const who = identityOf(state, name);
  if (command === undefined) { system.pending = { name, login }; return 0; }
  return asUser(state, who, () => { const vars = { ...(login ? {} : ctx.sh.vars), ...loginVars(user) }; if (login) state.cwd = state.nodes.has(user.home) ? user.home : '/'; return ctx.script(command, { vars }, io); });
}
function su(ctx, args, io) {
  let login = false;
  let command;
  let name;
  for (let i = 0; i < args.length; i += 1) {
    if (['-', '-l', '--login'].includes(args[i])) login = true;
    else if (args[i] === '-c') command = args[i += 1];
    else if (args[i].startsWith('-') || name) return usage(io, 'su', `invalid option ${args[i]}`);
    else name = args[i];
  }
  if (!isRoot(ctx)) return complain(io, 'su', 'Authentication failure（この環境ではパスワードを使いません。sudo su - を使ってください）');
  return enter(ctx, io, name ?? 'root', { login, command });
}
function sudo(ctx, args, io) {
  const { state, system } = ctx;
  let name = 'root';
  let login = false;
  const rest = [...args];
  while (rest[0]?.startsWith('-')) {
    const flag = rest.shift();
    if (flag === '-u') name = rest.shift();
    else if (flag === '-i') login = true;
    else if (flag === '-l') { const can = isRoot(ctx) || ctx.system.who.groups.some(gid => groupName(state, gid) === 'sudo'); return line(io, can ? `User ${system.who.name} may run the following commands:\n    (ALL : ALL) ALL` : `Sorry, user ${system.who.name} may not run sudo.`); }
    else if (flag !== '-n') return usage(io, 'sudo', `invalid option ${flag}`, 1);
  }
  const user = readUsers(state).find(item => item.name === name);
  if (!user) return complain(io, 'sudo', `unknown user ${name}`);
  if (!isRoot(ctx) && !system.who.groups.some(gid => groupName(state, gid) === 'sudo')) {
    log(state, 'sudo', `${system.who.name} : user NOT in sudoers ; COMMAND=${rest.join(' ')}`, { priority: 1 });
    return complain(io, system.who.name, 'is not in the sudoers file.（sudo グループに入っていないので使えません）');
  }
  const vars = {};
  while (/^[A-Za-z_]\w*=/.test(rest[0] ?? '')) { const [, key, value] = /^([^=]+)=([^]*)$/.exec(rest.shift()); vars[key] = { value, exported: true }; }
  log(state, 'sudo', `${system.who.name} : USER=${name} ; COMMAND=${rest.join(' ') || '/bin/bash'}`);
  if (!rest.length) return login ? asUser(state, identityOf(state, name), () => enter(ctx, io, name, { login })) : usage(io, 'sudo', '動かすコマンドを指定してください', 1);
  return asUser(state, identityOf(state, name), () => ctx.invoke(rest, io, { ...loginVars(user), ...vars, PATH: { value: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', exported: true } }));
}

// 環境 ------------------------------------------------------------------

function env(ctx, args, io) {
  const vars = ctx.sh.vars;
  const next = Object.fromEntries(Object.entries(vars).filter(([, item]) => item.exported));
  const rest = [...args];
  if (rest[0] === '-i') { rest.shift(); Object.keys(next).forEach(key => delete next[key]); }
  while (rest[0] === '-u') { rest.shift(); delete next[rest.shift()]; }
  while (/^[A-Za-z_]\w*=/.test(rest[0] ?? '')) { const [, key, value] = /^([^=]+)=([^]*)$/.exec(rest.shift()); next[key] = { value, exported: true }; }
  if (rest.length) return ctx.invoke(rest, io, next);
  Object.entries({ ...next, PWD: { value: ctx.state.cwd } }).sort(([a], [b]) => (a < b ? -1 : 1)).forEach(([key, { value }]) => io.out.write(`${key}=${value}\n`));
  return 0;
}
function printenv(ctx, args, io) {
  if (!args.length) return env(ctx, [], io);
  let code = 0;
  for (const name of args) { const item = name === 'PWD' ? { value: ctx.state.cwd, exported: true } : ctx.sh.vars[name]; if (item?.exported) io.out.write(item.value + '\n'); else code = 1; }
  return code;
}
function which(ctx, args, io) {
  let code = args.length ? 0 : 1;
  for (const name of args) { const found = ctx.lookup(name); if (found && !name.includes('/')) io.out.write(found.path + '\n'); else if (found?.file && resolvePath(ctx.state, name).node) io.out.write(name + '\n'); else code = 1; }
  return code;
}
const type = builtin((ctx, args, io) => {
  let code = 0;
  for (const name of args) {
    const found = ctx.lookup(name);
    if (ctx.sh.functions[name]) io.out.write(`${name} is a function\n`);
    else if (ctx.isBuiltin(name)) io.out.write(`${name} is a shell builtin\n`);
    else if (found) io.out.write(`${name} is ${found.path}\n`);
    else code = complain(io, ctx.sh.name, `type: ${name}: not found`);
  }
  return code;
});
const command = builtin((ctx, args, io) => {
  if (args[0] !== '-v') return args.length ? ctx.invoke(args, io) : 0;
  const found = ctx.isBuiltin(args[1]) ? { path: args[1] } : ctx.lookup(args[1] ?? '');
  return found ? line(io, found.path) : 1;
});
const umask = builtin((ctx, [mode], io) => {
  if (mode === undefined) return line(io, ctx.system.umask.toString(8).padStart(4, '0'));
  if (!/^0?[0-7]{1,3}$/.test(mode)) return complain(io, 'umask', `${mode}: octal number out of range`);
  ctx.system.umask = parseInt(mode, 8);
  return 0;
});
const history = builtin((ctx, [count], io) => {
  const list = ctx.system.history.map((text, n) => `${String(n + 1).padStart(5)}  ${text}\n`);
  io.out.write((/^\d+$/.test(count ?? '') ? (Number(count) ? list.slice(-Number(count)) : []) : list).join(''));
  return 0;
});
function bash(ctx, args, io) {
  let flags = '';
  const rest = [...args];
  while (/^-[neuxl]+$/.test(rest[0] ?? '')) flags += rest.shift().slice(1);
  if (rest[0] === '-c') { const [, source, name = 'bash', ...more] = rest; return source === undefined ? usage(io, 'bash', '-c: option requires an argument') : ctx.script(source, { name, args: more, flags: flags.replace(/[nl]/g, '') }, io); }
  const check = flags.includes('n');
  let text;
  let name = 'bash';
  if (rest.length) {
    const read = inputs(ctx, io, 'bash', [rest[0]]);
    if (read.code) return 127;
    ({ text } = read.files[0]);
    [name] = rest;
  } else text = takeInput(io);
  if (!rest.length && text === '') return complain(io, 'bash', '対話用のシェルは重ねて開けません。スクリプトのファイル名か -c を指定してください');
  // -n は構文だけを調べる。関数の中に包めば、実行されずに構文だけが読まれる。
  if (check) return ctx.script(`check_only() {\n${text.trim() ? text : ':'}\n}`, { name }, io);
  return ctx.script(text, { name, args: rest.slice(1), flags: flags.replace(/[nl]/g, '') }, io);
}

// 時刻と全体の様子 ------------------------------------------------------

function date(ctx, args, io) {
  const { opts, rest, bad } = options(args, 'ud:I', { date: 'd', utc: 'u' });
  if (bad) return usage(io, 'date', bad, 1);
  let at = ctx.system.clock;
  if (opts.d !== undefined) {
    const [, count, unit, ago] = /^([-+]?\d+) ?(day|hour|minute|week)s?( ago)?$/.exec(opts.d) ?? (opts.d === 'yesterday' ? [0, '-1', 'day'] : opts.d === 'tomorrow' ? [0, '1', 'day'] : []);
    at = count !== undefined ? at + Number(count) * (ago ? -1 : 1) * { day: 86_400, hour: 3600, minute: 60, week: 604_800 }[unit] : /^@\d+$/.test(opts.d) ? Number(opts.d.slice(1)) : parseTime(opts.d);
    if (at === null) return complain(io, 'date', `invalid date '${opts.d}'`);
  }
  const format = opts.I ? '%F' : rest[0]?.startsWith('+') ? rest[0].slice(1) : '%a %b %e %H:%M:%S UTC %Y';
  return line(io, formatTime(at, format));
}
function sleep(ctx, [value], io) {
  const [, count, unit] = /^(\d+(?:\.\d+)?)([smhd]?)$/.exec(value ?? '') ?? [];
  if (!count) return complain(io, 'sleep', `invalid time interval '${value ?? ''}'`);
  const seconds = Math.ceil(Number(count) * { '': 1, s: 1, m: 60, h: 3600, d: 86_400 }[unit]);
  if (seconds > 86_400) return complain(io, 'sleep', '一度に進められるのは1日（1d）までです');
  ctx.machine.advance(seconds);
  return 0;
}
const load = system => (system.processes.reduce((sum, item) => sum + item.cpu, 0) / 100).toFixed(2);
const uptime = (ctx, args, io) => line(io, ` ${formatTime(ctx.system.clock, '%T')} up ${Math.floor((ctx.system.clock - ctx.system.booted) / 86_400)} days,  1 user,  load average: ${Array(3).fill(load(ctx.system)).join(', ')}`);
function free(ctx, args, io) {
  const { opts, bad } = options(args, 'hmk', { human: 'h', mebi: 'm' });
  if (bad) return usage(io, 'free', bad, 1);
  const { memory } = ctx.system;
  const used = memoryUsed(ctx.system);
  const size = bytes => opts.h ? human(bytes) + 'i' : Math.floor(bytes / (opts.m ? 1024 ** 2 : 1024));
  io.out.write(table([['', 'total', 'used', 'free', 'available'], ['Mem:', size(memory), size(used), size(memory - used), `${size(memory - used)}`], ['Swap:', size(0), size(0), size(0), '']], [1, 2, 3, 4]));
  return 0;
}
const uname = (ctx, args, io) => line(io, args.includes('-a') ? `Linux ${ctx.system.hostname} 6.1.0-training x86_64 GNU/Linux` : args.includes('-n') ? ctx.system.hostname : args.includes('-r') ? '6.1.0-training' : 'Linux');

// プロセス ---------------------------------------------------------------

const percent = (ctx, item) => (item.memory / ctx.system.memory * 100).toFixed(1);
function ps(ctx, args, io) {
  const { state, system } = ctx;
  const flags = args.filter(arg => !arg.includes('=')).join('').replaceAll('-', '');
  const sortBy = args.find(arg => arg.startsWith('--sort='))?.slice(7);
  if (!/^[auxef]*$/.test(flags)) {
    const at = args.indexOf('-p');
    const pid = Number(args[at + 1]);
    if (at < 0) return usage(io, 'ps', `unsupported option: ${args.join(' ')}（ps、ps aux、ps -ef、ps -p 番号 を使えます）`, 1);
    const found = system.processes.filter(item => item.pid === pid);
    io.out.write(table([['PID', 'TTY', 'CMD'], ...found.map(item => [item.pid, '?', item.command])], [0]));
    return found.length ? 0 : 1;
  }
  const all = flags.includes('a') || flags.includes('e') || flags.includes('x');
  let list = system.processes.filter(item => all || item.user === system.who.name);
  if (sortBy) {
    const key = { cpu: 'cpu', pcpu: 'cpu', '%cpu': 'cpu', mem: 'memory', pmem: 'memory', '%mem': 'memory', rss: 'memory', pid: 'pid' }[sortBy.replace(/^[-+]/, '')];
    if (!key) return usage(io, 'ps', `unknown sort key: ${sortBy}`, 1);
    list = [...list].sort((a, b) => (a[key] - b[key]) * (sortBy.startsWith('-') ? -1 : 1) || a.pid - b.pid);
  }

  io.out.write(flags.includes('e') || flags.includes('f')
    ? table([['UID', 'PID', 'PPID', 'C', 'STIME', 'TTY', 'CMD'], ...list.map(item => [item.user, item.pid, item.ppid, item.cpu, formatTime(item.started, '%R'), '?', item.command])], [1, 2, 3])
    : flags.includes('u') ? table([['USER', 'PID', '%CPU', '%MEM', 'RSS', 'START', 'COMMAND'], ...list.map(item => [item.user, item.pid, item.cpu.toFixed(1), percent(ctx, item), Math.round(item.memory / 1024), formatTime(item.started, '%R'), item.command])], [1, 2, 3, 4])
      : table([['PID', 'TTY', 'CMD'], ...list.map(item => [item.pid, '?', item.command])], [0]));
  return 0;
}
function top(ctx, args, io) {
  const { system } = ctx;
  if (!args.every(arg => /^-(b|n ?1|n|1|o.*|%CPU|%MEM)$/.test(arg) || /^(1|%CPU|%MEM)$/.test(arg))) return usage(io, 'top', 'この環境では、その時点の様子を1回だけ表示します（top -b -n 1、-o %MEM）', 1);
  const key = args.join(' ').includes('%MEM') ? 'memory' : 'cpu';
  const list = [...system.processes].sort((a, b) => b[key] - a[key] || a.pid - b.pid);
  io.out.write(`top - ${formatTime(system.clock, '%T')} load average: ${load(system)}\nTasks: ${list.length} total\nMiB Mem : ${(system.memory / 1024 ** 2).toFixed(1)} total, ${((system.memory - memoryUsed(system)) / 1024 ** 2).toFixed(1)} free, ${(memoryUsed(system) / 1024 ** 2).toFixed(1)} used\n\n`);
  io.out.write(table([['PID', 'USER', 'RES', '%CPU', '%MEM', 'COMMAND'], ...list.map(item => [item.pid, item.user, human(item.memory), item.cpu.toFixed(1), percent(ctx, item), item.command.split(' ')[0].split('/').at(-1)])], [0, 2, 3, 4]));
  return 0;
}
const SIGNALS = { 1: 'HUP', 2: 'INT', 9: 'KILL', 15: 'TERM' };
const signalOf = text => { const name = SIGNALS[text] ?? text.replace(/^SIG/, ''); return Object.values(SIGNALS).includes(name) ? name : null; };
function send(ctx, io, name, targets, signal) {
  let code = 0;
  for (const proc of targets) {
    if (!isRoot(ctx) && proc.user !== ctx.system.who.name) { code = complain(io, name, `(${proc.pid}) - Operation not permitted`); continue; }
    if (proc.pid === 1) { code = complain(io, name, '(1) - Operation not permitted'); continue; }
    record(ctx.state, 'kill-' + signal, proc.unit ?? proc.command.split(' ')[0]);
    ctx.machine.signal(proc, signal);
  }
  return code;
}
const kill = builtin((ctx, args, io) => {
  let signal = 'TERM';
  const rest = [...args];
  if (rest[0] === '-l') return line(io, Object.entries(SIGNALS).map(([n, name]) => `${n}) SIG${name}`).join('  '));
  if (rest[0] === '-s') { rest.shift(); signal = signalOf(rest.shift() ?? ''); } else if (/^-[A-Z0-9]/.test(rest[0] ?? '')) signal = signalOf(rest.shift().slice(1));
  if (!signal) return complain(io, 'kill', 'invalid signal specification');
  if (!rest.length) return usage(io, 'kill', 'プロセスの番号を指定してください');
  let code = 0;
  for (const text of rest) {
    const found = ctx.system.processes.find(item => String(item.pid) === text);
    if (!/^\d+$/.test(text)) code = complain(io, 'kill', `${text}: arguments must be process or job IDs`);
    else if (!found) code = complain(io, 'kill', `(${text}) - No such proc`);
    else code = send(ctx, io, 'kill', [found], signal) || code;
  }
  return code;
});
const matching = (ctx, opts, pattern) => { const regex = compile(pattern, { extended: true }); return regex && ctx.system.processes.filter(item => (!opts.u || item.user === opts.u) && regex.test(opts.f ? item.command : item.command.split(' ')[0].split('/').at(-1))); };
function pgrep(ctx, args, io) {
  const { opts, rest, bad } = options(args, 'flau:', { full: 'f' });
  if (bad || (rest.length !== 1 && !opts.u)) return usage(io, 'pgrep', bad ?? '探す名前を1つ指定してください');
  const list = matching(ctx, opts, rest[0] ?? '');
  if (!list) return complain(io, 'pgrep', '正規表現を読めません', 2);
  list.forEach(item => io.out.write(opts.a ? `${item.pid} ${item.command}\n` : opts.l ? `${item.pid} ${item.command.split(' ')[0].split('/').at(-1)}\n` : `${item.pid}\n`));
  return list.length ? 0 : 1;
}
function pkill(ctx, args, io) {
  const signal = /^-([A-Z]{3,}|\d+)$/.test(args[0] ?? '') ? signalOf(args[0].slice(1)) : 'TERM';
  const { opts, rest, bad } = options(/^-([A-Z]{3,}|\d+)$/.test(args[0] ?? '') ? args.slice(1) : args, 'fu:', { full: 'f' });
  if (bad || !signal || (rest.length !== 1 && !opts.u)) return usage(io, 'pkill', bad ?? '終える名前を1つ指定してください');
  const list = matching(ctx, opts, rest[0] ?? '');
  if (!list) return complain(io, 'pkill', '正規表現を読めません', 2);
  return list.length ? send(ctx, io, 'pkill', list, signal) : 1;
}
function ss(ctx, args, io) {
  if (!args.every(arg => /^-[ltnpa]+$/.test(arg))) return usage(io, 'ss', '待ち受けているポートの一覧（ss -ltnp）だけを表示できます', 1);
  const shown = args.join('').includes('p');
  const rows = ctx.system.processes.flatMap(item => item.ports.map(port => [port, item])).sort(([a], [b]) => a - b);
  io.out.write(table([['State', 'Local Address:Port', shown ? 'Process' : ''], ...rows.map(([port, item]) => ['LISTEN', `0.0.0.0:${port}`, shown && (isRoot(ctx) || item.user === ctx.system.who.name) ? `users:(("${item.command.split(' ')[0].split('/').at(-1)}",pid=${item.pid}))` : ''])]));
  return 0;
}
function curl(ctx, args, io) {
  const { opts, rest, bad } = options(args, 'sSfIiLo:w:X:m:', { silent: 's', fail: 'f', head: 'I', output: 'o', 'write-out': 'w', 'max-time': 'm', 'show-error': 'S' });
  if (bad || rest.length !== 1) return usage(io, 'curl', bad ?? 'URL を1つ指定してください');
  const [, host, port, path] = /^(?:http:\/\/)?([^/:]+)(?::(\d+))?(\/[^?#]*)?$/.exec(rest[0]) ?? [];
  const quiet = opts.s && !opts.S;
  if (!host) return quiet ? 3 : complain(io, 'curl', '(3) URL rejected', 3);
  if (!['localhost', '127.0.0.1', ctx.system.hostname].includes(host)) return quiet ? 6 : complain(io, 'curl', `(6) Could not resolve host: ${host}（このコンピューターの中だけに接続できます）`, 6);
  const answer = ctx.machine.request(Number(port ?? 80), path ?? '/');
  if (!answer) return quiet ? 7 : complain(io, 'curl', `(7) Failed to connect to ${host} port ${port ?? 80}: Connection refused`, 7);
  const failed = opts.f && answer.status >= 400;
  const head = `HTTP/1.1 ${answer.status} ${{ 200: 'OK', 404: 'Not Found', 503: 'Service Unavailable' }[answer.status]}\n\n`;
  const body = failed ? '' : (opts.I || opts.i ? head : '') + (opts.I ? '' : answer.body);
  if (opts.o === undefined) io.out.write(body);
  else if (opts.o !== '/dev/null') { const saved = writeFile(ctx.state, opts.o, body); if (saved.code !== 'OK') return complain(io, 'curl', `(23) ${messageOf(saved.code)}`, 23); }
  if (opts.w) io.out.write(opts.w.replaceAll('%{http_code}', answer.status).replaceAll('\\n', '\n'));
  return failed ? (quiet ? 22 : complain(io, 'curl', `(22) The requested URL returned error: ${answer.status}`, 22)) : 0;
}

// サービスとログ ---------------------------------------------------------

const canReadJournal = ctx => isRoot(ctx) || ctx.system.who.groups.some(gid => ['adm', 'systemd-journal', 'sudo'].includes(groupName(ctx.state, gid)));
const journalLine = (ctx, item) => `${formatTime(item.t, '%b %d %H:%M:%S')} ${ctx.system.hostname} ${item.unit === 'kernel' ? 'kernel' : `${item.pid === 1 ? 'systemd' : item.unit.replace(/\.service$/, '')}[${item.pid}]`}: ${item.text}\n`;
const PRIORITIES = ['emerg', 'alert', 'crit', 'err', 'warning', 'notice', 'info', 'debug'];
function journalctl(ctx, args, io) {
  const { opts, values, rest, bad } = options(args, 'u:n:p:S:U:rbkxef', { unit: 'u', lines: 'n', priority: 'p', since: 'S', until: 'U', reverse: 'r', dmesg: 'k', 'no-pager': 'x' });
  if (bad || rest.length) return usage(io, 'journalctl', bad ?? `unexpected argument ${rest[0]}`, 1);
  if (opts.f) return complain(io, 'journalctl', '-f（追い続ける表示）はこの環境にありません');
  if (!canReadJournal(ctx)) return complain(io, 'journalctl', 'No journal files were opened due to insufficient permissions.（sudo を付けるか、adm グループに入る必要があります）');
  const priority = opts.p === undefined ? 7 : /^[0-7]$/.test(opts.p) ? Number(opts.p) : PRIORITIES.indexOf(opts.p.replace(/^error$/, 'err'));
  const [since, until] = [opts.S, opts.U].map(text => text === undefined ? null : text === 'today' ? ctx.system.clock - ctx.system.clock % 86_400 : /^(\d+) (min|minutes|hours?|days?) ago$/.test(text) ? ctx.system.clock - Number(text.split(' ')[0]) * { m: 60, h: 3600, d: 86_400 }[text.split(' ')[1][0]] : parseTime(text));
  if (priority < 0 || (opts.S && since === null) || (opts.U && until === null)) return complain(io, 'journalctl', '優先度か日時の書き方を読めません');
  const units = values.u?.map(name => ['cron', 'sudo', 'kernel'].includes(name) ? name : unitName(name));
  let list = ctx.system.journal.filter(item => (!units || units.includes(item.unit)) && (!opts.k || item.unit === 'kernel') && item.priority <= priority && (since === null || item.t >= since) && (until === null || item.t <= until));
  if (opts.n !== undefined || opts.e) list = Number(opts.n ?? 1000) ? list.slice(-Number(opts.n ?? 1000)) : [];
  if (opts.r) list.reverse();
  io.out.write(list.length ? list.map(item => journalLine(ctx, item)).join('') : '-- No entries --\n');
  return 0;
}
function logger(ctx, args, io) {
  const { opts, rest, bad } = options(args, 't:p:', { tag: 't', priority: 'p' });
  if (bad) return usage(io, 'logger', bad, 1);
  log(ctx.state, opts.t ?? ctx.system.who.name, (rest.length ? rest.join(' ') : takeInput(io).trim()).slice(0, 500), { pid: 1000, priority: Math.max(0, PRIORITIES.indexOf((opts.p ?? 'user.info').split('.').at(-1))) });
  return 0;
}

const CHANGES = ['start', 'stop', 'restart', 'reload', 'try-restart', 'enable', 'disable', 'daemon-reload', 'reset-failed'];
function systemctl(ctx, args, io) {
  const { state, system, machine } = ctx;
  const now = args.includes('--now');
  const onlyFailed = args.includes('--failed') || args.includes('--state=failed');
  const quiet = args.includes('-q') || args.includes('--quiet');
  const [verb = 'list-units', ...names] = args.filter(arg => !arg.startsWith('-'));
  const known = ['status', 'is-active', 'is-enabled', 'is-failed', 'list-units', 'list-unit-files', 'cat', ...CHANGES];
  const odd = args.find(arg => arg.startsWith('-') && !['--now', '--failed', '--state=failed', '-q', '--quiet', '--no-pager', '--type=service', '-l', '-a', '--all'].includes(arg));
  if (odd || !known.includes(verb)) return usage(io, 'systemctl', odd ? `unrecognized option '${odd}'` : `Unknown command verb ${verb}.`, 1);
  if (CHANGES.includes(verb) && !isRoot(ctx)) return complain(io, 'systemctl', `Failed to ${verb}: Interactive authentication required.（sudo を付けてください）`);
  unitNames(state).forEach(name => loadUnit(state, name));
  if (verb === 'daemon-reload') {
    for (const name of Object.keys(system.units)) { const file = unitFile(state, name); if (file) system.units[name].text = file.text; else if (system.units[name].active !== 'active') delete system.units[name]; }
    record(state, 'daemon-reload', 'systemd');
    return 0;
  }
  const describe = name => parseUnit(system.units[name].text).one('Unit', 'Description') ?? name;
  if (verb === 'list-units' || verb === 'list-unit-files') {
    const list = Object.keys(system.units).sort().filter(name => !onlyFailed || system.units[name].active === 'failed');
    io.out.write(verb === 'list-units' ? table([['UNIT', 'LOAD', 'ACTIVE', 'DESCRIPTION'], ...list.map(name => [name, 'loaded', system.units[name].active, describe(name)])])
      : table([['UNIT FILE', 'STATE'], ...list.map(name => [name, system.units[name].enabled ? 'enabled' : 'disabled'])]));
    return 0;
  }
  if (!names.length) { if (verb === 'reset-failed') { Object.values(system.units).forEach(unit => { if (unit.active === 'failed') unit.active = 'inactive'; }); return 0; } return usage(io, 'systemctl', 'サービスの名前を指定してください', 1); }
  let code = 0;
  for (const input of names) {
    const name = unitName(input);
    const unit = loadUnit(state, name);
    if (!unit) {
      if (verb === 'is-active') { if (!quiet) io.out.write('inactive\n'); code = 3; } else code = complain(io, 'systemctl', `Unit ${name} could not be found.`, verb === 'status' ? 4 : 5);
      continue;
    }
    const warn = () => { if (needsReload(state, name)) io.err.write(`Warning: The unit file of ${name} changed on disk. Run 'systemctl daemon-reload' to reload units.\n`); };
    const start = () => { if (!machine.startUnit(name)) code = complain(io, 'systemctl', `Job for ${name} failed.\nSee "systemctl status ${name}" and "journalctl -u ${name}" for details.`); };
    if (verb === 'status') {
      warn();
      const proc = system.processes.find(item => item.pid === unit.pid);
      io.out.write(`● ${name} - ${describe(name)}\n     Loaded: loaded (${unitFile(state, name)?.path ?? '削除済み'}; ${unit.enabled ? 'enabled' : 'disabled'})\n     Active: ${unit.active === 'active' ? 'active (running)' : unit.active === 'failed' ? `failed (Result: ${unit.result})` : 'inactive (dead)'}${unit.since === null ? '' : ` since ${formatTime(unit.since, '%F %T')}`}\n`);
      if (proc) io.out.write(`   Main PID: ${proc.pid} (${proc.command.split(' ')[0].split('/').at(-1)})\n     Memory: ${human(proc.memory)}\n`);
      if (canReadJournal(ctx)) { const list = system.journal.filter(item => item.unit === name).slice(-10); if (list.length) io.out.write('\n' + list.map(item => journalLine(ctx, item)).join('')); }
      if (unit.active !== 'active') code = 3;
    } else if (verb === 'cat') io.out.write(`# ${unitFile(state, name)?.path ?? name}\n${unit.text}`);
    else if (verb === 'is-active') { if (!quiet) io.out.write(unit.active + '\n'); if (unit.active !== 'active') code = 3; }
    else if (verb === 'is-failed') { if (!quiet) io.out.write(unit.active + '\n'); if (unit.active !== 'failed') code = 1; }
    else if (verb === 'is-enabled') { if (!quiet) io.out.write(unit.enabled ? 'enabled\n' : 'disabled\n'); if (!unit.enabled) code = 1; }
    else {
      record(state, verb, name);
      if (now && (verb === 'enable' || verb === 'disable')) record(state, verb === 'enable' ? 'start' : 'stop', name); // --now は、起動・停止も行う
      if (verb === 'start') { warn(); start(); } else if (verb === 'stop') machine.stopUnit(name);
      else if (verb === 'restart' || (verb === 'try-restart' && unit.active === 'active')) { warn(); machine.stopUnit(name); start(); } else if (verb === 'reload') {
        // この環境のプログラムは、再読み込み（reload）では設定を読み直さない。
        code = complain(io, 'systemctl', `Failed to reload ${name}: Job type reload is not applicable for unit ${name}.（restart を使ってください）`);
      } else if (verb === 'reset-failed') { if (unit.active === 'failed') unit.active = 'inactive'; } else if (verb === 'enable') {
        if (!parseUnit(unit.text).one('Install', 'WantedBy')) { code = complain(io, 'systemctl', `The unit files have no installation config ([Install] の WantedBy= がありません)`); continue; }
        if (!unit.enabled) io.out.write(`Created symlink /etc/systemd/system/${parseUnit(unit.text).one('Install', 'WantedBy')}.wants/${name}.\n`);
        unit.enabled = true;
        if (now) start();
      } else if (verb === 'disable') { unit.enabled = false; if (now) machine.stopUnit(name); }
    }
  }
  return code;
}

function crontab(ctx, args, io) {
  const { state, system } = ctx;
  const { opts, rest, bad } = options(args, 'lreu:', {});
  if (bad || (opts.u && !isRoot(ctx))) return usage(io, 'crontab', bad ?? '-u は管理者だけが使えます', 1);
  const name = opts.u ?? system.who.name;
  if (!readUsers(state).some(user => user.name === name)) return complain(io, 'crontab', `user '${name}' unknown`);
  if (opts.e) return complain(io, 'crontab', '-e（エディターで開く）はこの環境にありません。ファイルに書いて「crontab ファイル名」で登録してください');
  if (opts.l) { if (system.crontabs[name] === undefined) return complain(io, 'crontab', `no crontab for ${name}`); io.out.write(system.crontabs[name]); return 0; }
  if (opts.r) { if (system.crontabs[name] === undefined) return complain(io, 'crontab', `no crontab for ${name}`); delete system.crontabs[name]; record(state, 'crontab-remove', name); return 0; }
  const read = inputs(ctx, io, 'crontab', rest.length ? [rest[0]] : []);
  if (read.code) return 1;
  const { text } = read.files[0];
  const { problems } = readCrontab(text);
  if (problems.length) return complain(io, 'crontab', `"${rest[0] ?? '-'}":${problems[0]}: bad minute/hour/day/command\nerrors in crontab file, can't install.`);
  if (text && !text.endsWith('\n')) return complain(io, 'crontab', "new crontab file is missing newline before EOF, can't install.");
  system.crontabs[name] = text;
  record(state, 'crontab', name);
  return 0;
}

// 教材のプログラムを、端末から直接動かしたとき。
function runProgram(ctx, args, io) {
  const { program, state } = ctx;
  const env = Object.fromEntries(Object.entries(ctx.sh.vars).filter(([, item]) => item.exported).map(([name, item]) => [name, item.value]));
  const { problem, port } = inspectProgram(state, program, env);
  const name = program.path.split('/').at(-1);
  if (problem) return complain(io, name, problem);
  return line(io, `${name}: 起動の確認に成功しました${port ? `（ポート ${port}）` : ''}。続けて動かすには、サービスとして systemctl で起動します`);
}
function runNetwork(ctx, [name, ...args], io) {
  const result = ctx.callNetwork(name, args);
  if (result.code !== 'OK') return complain(io, name, result.code, 2);
  io.out.write(result.stdout ?? '');
  return result.exitCode ?? 0;
}

const noEditor = name => (ctx, args, io) => complain(io, name, '端末の中で動くエディターはありません。画面のエディターか、echo・sed・cat <<EOF を使ってください');
const pager = (ctx, args, io) => ctx.tools.cat(ctx, args, io);

export const systemTools = {
  whoami, id, groups, getent, useradd, usermod, userdel, groupadd, groupdel, gpasswd, su, sudo, env, printenv, which, type, command, umask, history, bash, sh: bash, date, sleep, uptime, free, uname,
  hostname: (ctx, args, io) => line(io, ctx.system.hostname), ps, top, kill, pgrep, pkill, ss, curl, journalctl, logger, systemctl, crontab, runProgram: Object.assign(runProgram, { hidden: true }), runNetwork: Object.assign(runNetwork, { hidden: true }),
  true: builtin(() => 0), false: builtin(() => 1), ':': builtin(() => 0), clear: () => 0, less: pager, more: pager, vi: noEditor('vi'), vim: noEditor('vim'), nano: noEditor('nano'),
};
