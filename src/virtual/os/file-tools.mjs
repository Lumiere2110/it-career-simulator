// ファイルを扱うコマンド。
import {
  allows, baseOf, childrenOf, copyPath, descendantsOf, diskUsage, formatMode, isWithin, join, makeDirectory, movePath, parentOf, parseMode, removePath,
  resolveExisting, resolvePath, sizeOf, stamp, utf8Length, writeFile,
} from '../fs.mjs';
import { groupName, readGroups, readUsers, userName } from './accounts.mjs';
import { gunzip, gzip, packTar, unpackTar } from './archive.mjs';
import { describeText } from './encoding-tools.mjs';
import { record } from './machine.mjs';
import { complain, inputs, options, splitLines, usage } from './options.mjs';
import { compileGlob } from './regex.mjs';
import { messageOf } from './shell.mjs';
import { formatTime, parseTime, stampOf } from './time.mjs';

const human = bytes => { let [value, unit] = [bytes, 0]; while (value >= 1024 && unit < 4) { value /= 1024; unit += 1; } return unit === 0 ? String(Math.ceil(value)) : (value < 10 ? (Math.ceil(value * 10) / 10).toFixed(1) : Math.ceil(value)) + 'KMGT'[unit - 1]; };
const quoted = (verb, path, found) => `cannot ${verb} '${path}': ${messageOf(found.code)}`;
const lookup = (state, path, follow = true) => { const found = resolvePath(state, path, { follow }); return found.code === 'OK' && !found.node ? { code: 'NOT_FOUND' } : found; };
const owns = (ctx, node) => ctx.system.who.uid === 0 || node.uid === ctx.system.who.uid;

function ls(ctx, args, io) {
  const { state } = ctx;
  const { opts, rest, bad } = options(args, 'laAhRdtrS1Fis', { all: 'a', 'human-readable': 'h', recursive: 'R', directory: 'd', reverse: 'r' });
  if (bad) return usage(io, 'ls', bad);
  let code = 0;
  const details = (name, path, node) => {
    const link = node.type === 'symlink' ? ` -> ${node.target}` : '';
    return [formatMode(node), node.type === 'directory' ? String(2 + childrenOf(state, path).filter(item => state.nodes.get(join(path, item)).type === 'directory').length) : '1',
      userName(state, node.uid), groupName(state, node.gid), opts.h ? human(sizeOf(node)) : String(sizeOf(node)), stampOf(node.mtime), name + link];
  };
  const order = list => {
    list.sort((a, b) => opts.t ? b.node.mtime - a.node.mtime || (a.name < b.name ? -1 : 1) : opts.S ? sizeOf(b.node) - sizeOf(a.node) || (a.name < b.name ? -1 : 1) : a.name < b.name ? -1 : 1);
    return opts.r ? list.reverse() : list;
  };
  const show = (list, total) => {
    const mark = item => item.name + (opts.F ? { directory: '/', symlink: '@' }[item.node.type] ?? (item.node.mode & 0o111 ? '*' : '') : '');
    if (!opts.l) { io.out.write(list.map(item => mark(item) + '\n').join('')); return; }
    if (total) io.out.write(`total ${opts.h ? human(list.reduce((sum, { node }) => sum + Math.ceil(sizeOf(node) / 4096) * 4096, 0)) : list.reduce((sum, { node }) => sum + Math.ceil(sizeOf(node) / 4096) * 4, 0)}\n`);
    const table = list.map(({ name, path, node }) => details(name, path, node));
    const width = n => Math.max(...table.map(row => row[n].length));
    io.out.write(table.map(row => row.map((cell, n) => [1, 4].includes(n) ? cell.padStart(width(n)) : [2, 3].includes(n) ? cell.padEnd(width(n)) : cell).join(' ') + '\n').join(''));
  };
  const files = [];
  const directories = [];
  for (const input of rest.length ? rest : ['.']) {
    const found = lookup(state, input, !opts.l || input.endsWith('/'));
    if (found.code !== 'OK') { code = complain(io, 'ls', quoted('access', input, found), 2); continue; }
    (found.node.type === 'directory' && !opts.d ? directories : files).push({ name: input, path: found.path, node: found.node });
  }
  if (files.length) show(order(files));
  let first = files.length === 0;
  const walk = ({ name, path, node }) => {
    if (!allows(node, 'r', state)) { code = complain(io, 'ls', `cannot open directory '${name}': Permission denied`, 2); return; }
    if (rest.length > 1 || opts.R) io.out.write(`${first ? '' : '\n'}${name}:\n`);
    first = false;
    const list = childrenOf(state, path).filter(item => opts.a || opts.A || !item.startsWith('.')).map(item => ({ name: item, path: join(path, item), node: state.nodes.get(join(path, item)) }));
    if (opts.a) list.push({ name: '.', path, node }, { name: '..', path: parentOf(path), node: state.nodes.get(parentOf(path)) });
    show(order(list), true);
    if (opts.R) for (const item of list) if (item.node.type === 'directory' && !['.', '..'].includes(item.name)) walk({ ...item, name: `${name.replace(/\/$/, '')}/${item.name}` });
  };
  order(directories).forEach(walk);
  return code;
}

const pwd = ({ state }, args, io) => { io.out.write(state.cwd + '\n'); return 0; };
pwd.builtin = true;

function cd(ctx, args, io) {
  const { state } = ctx;
  if (args.length > 1) return complain(io, 'cd', 'too many arguments');
  const target = args[0] === '-' ? ctx.get('OLDPWD') : args[0] ?? ctx.get('HOME');
  if (!target) return complain(io, 'cd', args[0] === '-' ? 'OLDPWD not set' : 'HOME not set');
  const found = resolveExisting(state, target, 'directory');
  if (found.code !== 'OK') return complain(io, 'cd', `${target}: ${messageOf(found.code)}`);
  if (!allows(found.node, 'x', state)) return complain(io, 'cd', `${target}: Permission denied`);
  ctx.set('OLDPWD', state.cwd);
  state.cwd = found.path;
  if (args[0] === '-') io.out.write(found.path + '\n');
  return 0;
}
cd.builtin = true;

function mkdir({ state }, args, io) {
  const { opts, rest, bad } = options(args, 'pm:v', { parents: 'p', mode: 'm', verbose: 'v' });
  if (bad || !rest.length) return usage(io, 'mkdir', bad ?? 'missing operand', 1);
  const mode = opts.m === undefined ? null : parseMode(opts.m.replace(/^0(?=\d{3}$)/, ''), 0o777);
  if (opts.m !== undefined && mode === null) return complain(io, 'mkdir', `invalid mode '${opts.m}'`);
  let code = 0;
  for (const input of rest) {
    const before = opts.v && new Set(state.nodes.keys());
    const done = makeDirectory(state, input, { parents: Boolean(opts.p) });
    if (opts.v && done.code === 'OK') input.split('/').forEach((_, n, parts) => { const shown = parts.slice(0, n + 1).join('/'); const { path } = resolvePath(state, shown || '/'); if (shown && !before.has(path)) { before.add(path); io.out.write(`mkdir: created directory '${shown}'\n`); } });
    if (done.code !== 'OK') code = complain(io, 'mkdir', `cannot create directory '${input}': ${messageOf(done.code)}`);
    else if (mode !== null) state.nodes.set(done.path, { ...state.nodes.get(done.path), mode });
  }
  return code;
}

function rmdir({ state }, args, io) {
  const { opts, rest, bad } = options(args, 'pv', { parents: 'p', verbose: 'v' });
  if (bad || !rest.length) return usage(io, 'rmdir', bad ?? 'missing operand', 1);
  let code = 0;
  for (const input of rest) {
    for (let target = input.replace(/(.)\/+$/, '$1'); target && target !== '/'; target = opts.p && target.includes('/') ? target.slice(0, target.lastIndexOf('/')) : '') {
      const found = lookup(state, target, false);
      if (opts.v) io.out.write(`rmdir: removing directory, '${target}'\n`);
      const problem = found.code !== 'OK' ? messageOf(found.code) : found.node.type !== 'directory' ? 'Not a directory' : childrenOf(state, found.path).length ? 'Directory not empty' : isWithin(found.path, state.cwd) ? 'Invalid argument' : null;
      const done = problem ? null : removePath(state, target, { recursive: true });
      if (problem || done.code !== 'OK') { code = complain(io, 'rmdir', `failed to remove '${target}': ${problem ?? messageOf(done.code)}`); break; }
    }
  }
  return code;
}

function touch(ctx, args, io) {
  const { state, system } = ctx;
  const { opts, rest, bad } = options(args, 'cd:mar:', { 'no-create': 'c', date: 'd', reference: 'r' });
  if (bad || !rest.length) return usage(io, 'touch', bad ?? 'missing file operand', 1);
  const reference = opts.r ? lookup(state, opts.r).node?.mtime : undefined;
  const mtime = opts.d !== undefined ? parseTime(opts.d) : reference ?? system.clock;
  if (mtime === null || (opts.r && reference === undefined)) return complain(io, 'touch', `invalid date '${opts.d ?? opts.r}'`);
  let code = 0;
  for (const input of rest) {
    let found = resolvePath(state, input);
    if (found.code === 'OK' && !found.node) { if (opts.c) continue; found = writeFile(state, input, ''); if (found.code === 'OK') found.node = state.nodes.get(found.path); }
    if (found.code === 'OK' && !owns(ctx, found.node) && !allows(found.node, 'w', state)) found = { code: 'PERMISSION_DENIED' };
    if (found.code !== 'OK') code = complain(io, 'touch', `cannot touch '${input}': ${messageOf(found.code)}`);
    else state.nodes.set(found.path, { ...found.node, mtime });
  }
  return code;
}

// 宛先がディレクトリのときの名前を返す。複数のコピー元には、ディレクトリの宛先が必要。
const needsDirectory = (state, io, name, rest) => {
  if (rest.length < 3) return true;
  const target = resolvePath(state, rest.at(-1));
  return target.node?.type === 'directory' || !complain(io, name, `target '${rest.at(-1)}': ${target.node ? 'Not a directory' : 'No such file or directory'}`);
};
const landing = (state, source, target) => { const found = resolvePath(state, target); return found.node?.type === 'directory' ? join(found.path, baseOf(source.replace(/(.)\/+$/, '$1'))) : found.path; };
const REASONS = { REFUSED: 'その場所へは移せません（自分の中、または今いる場所の上です）' };

function cp(ctx, args, io) {
  const { state } = ctx;
  const { opts, rest, bad } = options(args, 'rRapfnvit:', { recursive: 'r', archive: 'a', preserve: 'p', force: 'f', 'no-clobber': 'n', verbose: 'v' });
  if (bad || rest.length < 2) return usage(io, 'cp', bad ?? 'missing destination file operand', 1);
  if (!needsDirectory(state, io, 'cp', rest)) return 1;
  const target = rest.at(-1);
  let code = 0;
  for (const source of rest.slice(0, -1)) {
    const place = landing(state, source, target);
    if (opts.n && place && state.nodes.has(place)) continue;
    const found = lookup(state, source);
    if (found.code !== 'OK') { code = complain(io, 'cp', quoted('stat', source, found)); continue; }
    if (found.node.type === 'directory' && !(opts.r || opts.R || opts.a)) { code = complain(io, 'cp', `-r not specified; omitting directory '${source}'`); continue; }
    const preserve = Boolean(opts.a || opts.p);
    const done = copyPath(state, source, target, { recursive: true, preserve });
    if (done.code === 'SAME_FILE') code = complain(io, 'cp', `'${source}' and '${target}' are the same file`);
    else if (done.code !== 'OK') code = complain(io, 'cp', `cannot copy '${source}' to '${target}': ${REASONS[done.code] ?? messageOf(done.code)}`);
    else {
      // -p は root のときだけ所有者も引き継ぐ。それ以外の利用者では、自分のものになる。
      if (preserve && ctx.system.who.uid !== 0) for (const path of [done.path, ...descendantsOf(state, done.path)]) { const node = state.nodes.get(path); state.nodes.set(path, { ...node, uid: ctx.system.who.uid, gid: ctx.system.who.gid }); }
      if (opts.v) io.out.write(`'${source}' -> '${target}'\n`);
    }
  }
  return code;
}

function mv({ state }, args, io) {
  const { opts, rest, bad } = options(args, 'fnvi', { force: 'f', 'no-clobber': 'n', verbose: 'v' });
  if (bad || rest.length < 2) return usage(io, 'mv', bad ?? 'missing destination file operand', 1);
  if (!needsDirectory(state, io, 'mv', rest)) return 1;
  const target = rest.at(-1);
  let code = 0;
  for (const source of rest.slice(0, -1)) {
    const place = landing(state, source, target);
    if (opts.n && place && state.nodes.has(place)) continue;
    const empty = place && state.nodes.get(place)?.type === 'directory' && childrenOf(state, place).length === 0 && lookup(state, source, false).node?.type === 'directory' && place !== lookup(state, source, false).path;
    if (empty) state.nodes.delete(place);
    const done = movePath(state, source.replace(/(.)\/+$/, '$1'), empty ? place : target);
    if (done.code === 'NOT_FOUND') code = complain(io, 'mv', quoted('stat', source, done));
    else if (done.code === 'SAME_FILE') code = complain(io, 'mv', `'${source}' and '${target}' are the same file`);
    else if (done.code !== 'OK') code = complain(io, 'mv', `cannot move '${source}' to '${target}': ${done.code === 'ALREADY_EXISTS' ? 'Directory not empty' : REASONS[done.code] ?? messageOf(done.code)}`);
    else if (opts.v) io.out.write(`renamed '${source}' -> '${target}'\n`);
  }
  return code;
}

function rm(ctx, args, io) {
  const { state } = ctx;
  const { opts, rest, bad } = options(args, 'rRfvid', { recursive: 'r', force: 'f', verbose: 'v' });
  if (bad || (!rest.length && !opts.f)) return usage(io, 'rm', bad ?? 'missing operand', 1);
  let code = 0;
  for (const input of rest) {
    const recursive = Boolean(opts.r || opts.R);
    if (/(^|\/)\.\.?\/*$/.test(input)) { code = complain(io, 'rm', `refusing to remove '.' or '..' directory: skipping '${input}'`); continue; }
    const found = lookup(state, input, false);
    if (found.path === '/') { code = complain(io, 'rm', "it is dangerous to operate recursively on '/'"); continue; }
    const folders = new Set(opts.v && found.node?.type === 'directory' ? [found.path, ...descendantsOf(state, found.path)].filter(path => state.nodes.get(path).type === 'directory') : []);
    const done = removePath(state, input, { recursive, force: Boolean(opts.f) });
    if (done.code === 'REFUSED') code = complain(io, 'rm', `'${input}': 今いる場所を含むので消せません。cd で移動してから実行してください`);
    else if (done.code !== 'OK') code = complain(io, 'rm', `cannot remove '${input}': ${messageOf(done.code)}`);
    else {
      if (done.removed.length) record(state, 'remove', done.removed[0]);
      // 入力した書き方のまま知らせる。
      if (opts.v) done.removed.map(path => [folders.has(path) ? path + '/\uffff' : path, path]).sort(([a], [b]) => a < b ? -1 : 1).map(item => item[1]).forEach(path => io.out.write(`removed ${folders.has(path) ? 'directory ' : ''}'${path === found.path ? input : input.replace(/\/+$/, '') + path.slice(found.path.length)}'\n`));
    }
  }
  return code;
}

function ln({ state }, args, io) {
  const { opts, rest, bad } = options(args, 'sfnv', { symbolic: 's', force: 'f' });
  if (bad || rest.length !== 2) return usage(io, 'ln', bad ?? 'リンク先と、作るリンクの名前を指定してください', 1);
  if (!opts.s) return complain(io, 'ln', 'ハードリンクはこの環境にありません。-s を付けてください');
  const [target, name] = rest;
  const inside = resolvePath(state, name, { follow: !opts.n });
  const place = inside.node?.type === 'directory' ? `${name.replace(/\/$/, '')}/${baseOf(target)}` : name;
  const found = resolvePath(state, place, { follow: false });
  if (found.code !== 'OK') return complain(io, 'ln', `failed to create symbolic link '${place}': ${messageOf(found.code)}`);
  if (found.node) {
    if (!opts.f || found.node.type === 'directory') return complain(io, 'ln', `failed to create symbolic link '${place}': File exists`);
    const removed = removePath(state, place);
    if (removed.code !== 'OK') return complain(io, 'ln', `cannot remove '${place}': ${messageOf(removed.code)}`);
  }
  // 親に書けるかどうかは、空のファイルを作って確かめ、リンクに置き換える。
  const made = writeFile(state, found.path, '');
  if (made.code !== 'OK') return complain(io, 'ln', `failed to create symbolic link '${place}': ${messageOf(made.code)}`);
  state.nodes.set(found.path, { type: 'symlink', mode: 0o777, target, ...stamp(state) });
  return 0;
}

function readlink({ state }, args, io) {
  const { opts, rest, bad } = options(args, 'f', { canonicalize: 'f' });
  if (bad || rest.length !== 1) return usage(io, 'readlink', bad ?? 'missing operand', 1);
  const found = resolvePath(state, rest[0], { follow: Boolean(opts.f) });
  if (found.code !== 'OK' || (!opts.f && found.node?.type !== 'symlink')) return 1;
  io.out.write((opts.f ? found.path : found.node.target) + '\n');
  return 0;
}

// 1つのパスと、-R のときはその中身に action を行う。
const targets = (state, path, recursive) => [path, ...(recursive && state.nodes.get(path).type === 'directory' ? descendantsOf(state, path) : [])];

function chmod(ctx, args, io) {
  const { state } = ctx;
  const recursive = args.some(arg => arg === '-R' || arg === '--recursive');
  const [source, ...rest] = args.filter(arg => arg !== '-R' && arg !== '--recursive' && arg !== '-v');
  if (!rest.length) return usage(io, 'chmod', 'missing operand', 1);
  const text = source.replace(/^0(?=\d{3}$)/, '');
  let code = 0;
  for (const input of rest) {
    const found = lookup(state, input);
    if (found.code !== 'OK') { code = complain(io, 'chmod', quoted('access', input, found)); continue; }
    for (const path of targets(state, found.path, recursive)) {
      const node = state.nodes.get(path);
      if (node.type === 'symlink') continue;
      // X は、ディレクトリと、もともと誰かが実行できるファイルにだけ x を付ける。
      const mode = parseMode(text.replaceAll('X', node.type === 'directory' || node.mode & 0o111 ? 'x' : ''), node.mode);
      if (mode === null) return complain(io, 'chmod', `invalid mode: '${source}'`);
      if (!owns(ctx, node)) { code = complain(io, 'chmod', `changing permissions of '${input}': Operation not permitted`); continue; }
      state.nodes.set(path, { ...node, mode });
    }
  }
  return code;
}

const idOf = (text, list, field) => /^\d+$/.test(text) ? Number(text) : list.find(item => item.name === text)?.[field];
const ownership = (name, groupOnly) => (ctx, args, io) => {
  const { state, system } = ctx;
  const { opts, rest, bad } = options(args, 'Rhv', { recursive: 'R' });
  if (bad || rest.length < 2) return usage(io, name, bad ?? 'missing operand', 1);
  const [spec, ...paths] = rest;
  const [user, group] = groupOnly ? ['', spec] : spec.split(/[:.]/);
  const uid = user === '' ? undefined : idOf(user, readUsers(state), 'uid');
  if (user !== '' && uid === undefined) return complain(io, name, `invalid user: '${spec}'`);
  // 「利用者:」は、その利用者の主なグループにする。
  const gid = group === undefined ? undefined : group === '' ? readUsers(state).find(item => item.uid === uid)?.gid : idOf(group, readGroups(state), 'gid');
  if (group && gid === undefined) return complain(io, name, `invalid group: '${spec}'`);
  let code = 0;
  for (const input of paths) {
    const found = lookup(state, input);
    if (found.code !== 'OK') { code = complain(io, name, quoted('access', input, found)); continue; }
    for (const path of targets(state, found.path, opts.R)) {
      const node = state.nodes.get(path);
      const allowed = system.who.uid === 0 || ((uid === undefined || uid === node.uid) && node.uid === system.who.uid && (gid === undefined || system.who.groups.includes(gid)));
      if (!allowed) { code = complain(io, name, `changing ${groupOnly ? 'group' : 'ownership'} of '${input}': Operation not permitted`); continue; }
      state.nodes.set(path, { ...node, uid: uid ?? node.uid, gid: gid ?? node.gid });
    }
  }
  return code;
};

function find(ctx, args, io) {
  const { state, system } = ctx;
  const starts = [];
  let i = 0;
  while (i < args.length && !/^[-!(]/.test(args[i])) { starts.push(args[i]); i += 1; }
  let [maxDepth, minDepth, code, acts] = [Infinity, 0, 0, false];
  const batches = [];
  const need = name => { i += 1; if (args[i] === undefined) throw new Error(`missing argument to \`${name}'`); return args[i]; };
  const number = (text, name) => { const found = /^([-+]?)(\d+)$/.exec(text); if (!found) throw new Error(`invalid argument \`${text}' to \`${name}'`); const n = Number(found[2]); return value => found[1] === '+' ? value > n : found[1] === '-' ? value < n : value === n; };
  const primary = () => {
    const name = args[i];
    let test;
    if (name === '!' || name === '-not') { i += 1; const inner = primary(); return item => !inner(item); }
    if (name === '(') { i += 1; const inner = either(); if (args[i] !== ')') throw new Error("expected `)'"); i += 1; return inner; }
    if (name === '-name' || name === '-iname') { const fold = text => name === '-iname' ? text.toLowerCase() : text; const glob = compileGlob(fold(need(name))); test = item => glob.test(fold(baseOf(item.shown.replace(/(.)\/+$/, '$1')))); }
    else if (name === '-path') { const glob = compileGlob(need(name)); test = item => glob.test(item.shown); }
    else if (name === '-type') { const kind = { f: 'file', d: 'directory', l: 'symlink' }[need(name)]; if (!kind) throw new Error(`Unknown argument to -type: ${args[i]}`); test = item => item.node.type === kind; }
    else if (name === '-size') {
      const [, count, unit] = /^([-+]?\d+)([ckMG]?)$/.exec(need(name)) ?? [];
      if (!count) throw new Error(`invalid argument \`${args[i]}' to \`-size'`);
      const match = number(count, name);
      const scale = { c: 1, k: 1024, M: 1024 ** 2, G: 1024 ** 3, '': 512 }[unit];
      test = item => match(Math.ceil(sizeOf(item.node) / scale));
    } else if (name === '-mtime' || name === '-mmin') { const match = number(need(name), name); const scale = name === '-mmin' ? 60 : 86_400; test = item => match(Math.floor((system.clock - item.node.mtime) / scale)); }
    else if (name === '-newer') { const found = lookup(state, need(name)); if (!found.node) throw new Error(`'${args[i]}': No such file or directory`); test = item => item.node.mtime > found.node.mtime; }
    else if (name === '-user' || name === '-group') { const list = name === '-user' ? readUsers(state) : readGroups(state); const id = idOf(need(name), list, name === '-user' ? 'uid' : 'gid'); if (id === undefined) throw new Error(`'${args[i]}' is not the name of a known ${name.slice(1)}`); test = item => item.node[name === '-user' ? 'uid' : 'gid'] === id; }
    else if (name === '-perm') { const [, kind, digits] = /^([-/]?)0?([0-7]{3})$/.exec(need(name)) ?? []; if (!digits) throw new Error(`invalid mode \`${args[i]}'`); const bits = parseInt(digits, 8); test = item => kind === '-' ? (item.node.mode & bits) === bits : kind === '/' ? (item.node.mode & bits) !== 0 : item.node.mode === bits; }
    else if (name === '-empty') test = item => item.node.type === 'file' ? sizeOf(item.node) === 0 : item.node.type === 'directory' && childrenOf(state, item.path).length === 0;
    else if (name === '-maxdepth' || name === '-mindepth') { const n = Number(need(name)); if (!Number.isInteger(n) || n < 0) throw new Error(`Expected a positive decimal integer argument to ${name}`); if (name === '-maxdepth') maxDepth = n; else minDepth = n; test = () => true; }
    else if (name === '-print' || name === '-print0') { acts = true; test = item => { io.out.write(item.shown + (name === '-print' ? '\n' : '\0')); return true; }; }
    else if (name === '-delete') {
      acts = 'delete';
      test = item => {
        if (item.node.type === 'directory' && childrenOf(state, item.path).length) { code = complain(io, 'find', `cannot delete '${item.shown}': Directory not empty`); return false; }
        const done = removePath(state, item.path, { recursive: true });
        if (done.code !== 'OK') { code = complain(io, 'find', `cannot delete '${item.shown}': ${messageOf(done.code)}`); return false; }
        record(state, 'remove', item.path);
        return true;
      };
    } else if (name === '-exec') {
      acts ||= true;
      const end = args.findIndex((arg, n) => n > i && (arg === ';' || (arg === '+' && args[n - 1] === '{}')));
      if (end < 0) throw new Error("missing argument to `-exec'");
      const words = args.slice(i + 1, end);
      const batch = args[end] === '+' ? { words: words.slice(0, -1), items: [] } : null;
      if (batch) batches.push(batch);
      i = end;
      test = item => { if (batch) { batch.items.push(item.shown); return true; } return ctx.invoke(words.map(word => word.replaceAll('{}', item.shown)), io) === 0; };
    } else throw new Error(`unknown predicate \`${name}'`);
    i += 1;
    return test;
  };
  const both = () => { let left = primary(); while (i < args.length && !['-o', '-or', ')'].includes(args[i])) { if (args[i] === '-a') i += 1; const [a, b] = [left, primary()]; left = item => a(item) && b(item); } return left; };
  const either = () => { let left = both(); while (args[i] === '-o' || args[i] === '-or') { i += 1; const [a, b] = [left, both()]; left = item => a(item) || b(item); } return left; };
  let test = () => true;
  try { if (i < args.length) { test = either(); if (i < args.length) throw new Error(`unexpected argument \`${args[i]}'`); } } catch (error) { return complain(io, 'find', error.message); }
  for (const start of starts.length ? starts : ['.']) {
    const found = lookup(state, start, false);
    if (found.code !== 'OK') { code = complain(io, 'find', `'${start}': ${messageOf(found.code)}`); continue; }
    const visit = (shown, path, depth) => {
      const node = state.nodes.get(path);
      if (!node) return;
      const check = () => { if (depth >= minDepth && test({ shown, path, node }) && !acts) io.out.write(shown + '\n'); };
      if (acts !== 'delete') check();
      if (node.type === 'directory' && depth < maxDepth) {
        if (!allows(node, 'r', state)) code = complain(io, 'find', `'${shown}': Permission denied`);
        else for (const name of childrenOf(state, path)) visit(shown.replace(/\/$/, '') + '/' + name, join(path, name), depth + 1);
      }
      if (acts === 'delete') check();
    };
    visit(start, found.path, 0);
  }
  for (const { words, items } of batches) if (items.length && ctx.invoke([...words, ...items], io) !== 0) code = 1;
  return code;
}

function stat({ state }, args, io) {
  const { opts, rest, bad } = options(args, 'c:L', { format: 'c' });
  if (bad || !rest.length) return usage(io, 'stat', bad ?? 'missing operand', 1);
  let code = 0;
  for (const input of rest) {
    const found = lookup(state, input, Boolean(opts.L));
    if (found.code !== 'OK') { code = complain(io, 'stat', quoted('statx', input, found)); continue; }
    const { node } = found;
    const kind = { file: 'regular file', directory: 'directory', symlink: 'symbolic link' }[node.type];
    const time = formatTime(node.mtime, '%F %T.000000000 +0000');
    const values = { a: node.mode.toString(8), A: formatMode(node), U: userName(state, node.uid), G: groupName(state, node.gid), u: node.uid, g: node.gid, s: sizeOf(node), n: input, F: kind, y: time, Y: node.mtime };
    io.out.write(opts.c !== undefined ? opts.c.replace(/%(.)/g, (all, c) => values[c] ?? all) + '\n'
      : `  File: ${input}${node.type === 'symlink' ? ` -> ${node.target}` : ''}\n  Size: ${values.s}\t${kind}\nAccess: (0${values.a}/${values.A})  Uid: (${node.uid}/${values.U})  Gid: (${node.gid}/${values.G})\nModify: ${time}\n`);
  }
  return code;
}

function du({ state }, args, io) {
  const { opts, rest, bad } = options(args, 'shakd:bc', { summarize: 's', 'human-readable': 'h', all: 'a', 'max-depth': 'd', total: 'c' });
  if (bad) return usage(io, 'du', bad, 1);
  const deepest = opts.s ? 0 : opts.d === undefined ? Infinity : Number(opts.d);
  const size = bytes => opts.h ? human(bytes) : opts.b ? String(bytes) : String(Math.ceil(bytes / 1024));
  const blocks = node => opts.b ? sizeOf(node) : node.type === 'symlink' ? 0 : Math.ceil(sizeOf(node) / 4096) * 4096;
  let [code, total] = [0, 0];
  for (const input of rest.length ? rest : ['.']) {
    const found = lookup(state, input, false);
    if (found.code !== 'OK') { code = complain(io, 'du', `cannot access '${input}': ${messageOf(found.code)}`); continue; }
    const walk = (shown, path, depth) => {
      const node = state.nodes.get(path);
      let sum = blocks(node);
      if (node.type === 'directory') {
        if (!allows(node, 'r', state)) code = complain(io, 'du', `cannot read directory '${shown}': Permission denied`);
        else for (const name of childrenOf(state, path)) sum += walk(shown.replace(/\/$/, '') + '/' + name, join(path, name), depth + 1);
      }
      if (depth <= deepest && (node.type === 'directory' || opts.a || depth === 0)) io.out.write(`${size(sum)}\t${shown}\n`);
      return sum;
    };
    total += walk(input, found.path, 0);
  }
  if (opts.c) io.out.write(`${size(total)}\ttotal\n`);
  return code;
}

function df(ctx, args, io) {
  const { state, system } = ctx;
  const { opts, rest, bad } = options(args, 'hkT', { 'human-readable': 'h' });
  if (bad) return usage(io, 'df', bad, 1);
  let disks = system.disks;
  if (rest.length) {
    const found = rest.map(path => resolvePath(state, path));
    if (found.some(item => !item.node)) return complain(io, 'df', `${rest[found.findIndex(item => !item.node)]}: No such file or directory`);
    disks = found.map(({ path }) => system.disks.filter(disk => isWithin(disk.mount, path)).sort((a, b) => b.mount.length - a.mount.length)[0]);
  }
  const size = bytes => opts.h ? human(bytes) : String(Math.ceil(bytes / 1024));
  const table = [['Filesystem', opts.h ? 'Size' : '1K-blocks', 'Used', opts.h ? 'Avail' : 'Available', 'Use%', 'Mounted on'],
    ...disks.map(disk => { const used = diskUsage(state, disk); return [disk.device, size(disk.size), size(used), size(Math.max(0, disk.size - used)), `${Math.ceil(used / disk.size * 100)}%`, disk.mount]; })];
  const width = n => Math.max(...table.map(row => row[n].length));
  io.out.write(table.map(row => row.map((cell, n) => n === 0 ? cell.padEnd(width(n)) : n === 5 ? cell : cell.padStart(width(n))).join(' ') + '\n').join(''));
  return 0;
}

function file({ state }, args, io) {
  const width = Math.max(0, ...args.map(arg => arg.length));
  for (const input of args) {
    const found = lookup(state, input, false);
    const { node } = found;
    const kind = !node ? `cannot open \`${input}' (${messageOf(found.code)})` : node.type === 'directory' ? 'directory' : node.type === 'symlink' ? `symbolic link to ${node.target}`
      : gunzip(node.text) !== null ? 'gzip compressed data' : unpackTar(node.text) ? 'POSIX tar archive' : node.text === '' ? 'empty'
        : !allows(node, 'r', state) ? 'regular file, no read permission' : describeText(node.text);
    io.out.write(`${(input + ':').padEnd(width + 1)} ${kind}\n`);
  }
  return args.length ? 0 : usage(io, 'file', 'missing operand', 1);
}

function tar(ctx, args, io) {
  const { state, system } = ctx;
  const list = /^[a-z]+$/.test(args[0] ?? '') ? ['-' + args[0], ...args.slice(1)] : [...args];
  // 途中のディレクトリに合えば、その中身も除く。
  const excluded = name => name.split('/').some((part, i, parts) => excludes.some(glob => glob.test(part) || glob.test(parts.slice(0, i + 1).join('/'))));
  const excludes = list.filter(arg => arg.startsWith('--exclude=')).map(arg => compileGlob(arg.slice(10)));
  const { opts, rest, bad } = options(list.filter(arg => !arg.startsWith('--exclude=')), 'cxtzvpf:C:', { create: 'c', extract: 'x', list: 't', gzip: 'z', verbose: 'v', file: 'f', directory: 'C' });
  if (bad || !opts.f || [opts.c, opts.x, opts.t].filter(Boolean).length !== 1) return usage(io, 'tar', bad ?? '-c（作る）、-x（取り出す）、-t（一覧）のどれか1つと、-f ファイル名を指定してください');
  const kept = state.cwd;
  const enter = () => { if (!opts.C) return true; const found = resolveExisting(state, opts.C, 'directory'); if (found.code !== 'OK' || !allows(found.node, 'x', state)) { complain(io, 'tar', `${opts.C}: Cannot open: ${messageOf(found.code)}`); return false; } state.cwd = found.path; return true; };
  const archive = resolvePath(state, opts.f);
  if (archive.code !== 'OK') return complain(io, 'tar', `${opts.f}: Cannot open: ${messageOf(archive.code)}`, 2);
  try {
    if (opts.c) {
      if (!rest.length) return complain(io, 'tar', 'Cowardly refusing to create an empty archive', 2);
      if (!enter()) return 2;
      let code = 0;
      const entries = [];
      for (const input of rest) {
        const found = lookup(state, input, false);
        if (found.code !== 'OK') { code = complain(io, 'tar', `${input}: Cannot stat: ${messageOf(found.code)}`, 2); continue; }
        for (const path of targets(state, found.path, true)) {
          const node = state.nodes.get(path);
          const name = (input.replace(/(.)\/+$/, '$1') + path.slice(found.path.length)).replace(/^\/+/, '');
          if (path === archive.path || excluded(name)) continue;
          if (node.type === 'file' && !allows(node, 'r', state)) { code = complain(io, 'tar', `${name}: Cannot open: Permission denied`, 2); continue; }
          entries.push({ ...node, path: name });
          if (opts.v) io.out.write(name + (node.type === 'directory' ? '/' : '') + '\n');
        }
      }
      const packed = packTar(entries);
      const saved = writeFile(state, archive.path, opts.z ? gzip(packed) : packed);
      if (saved.code !== 'OK') return complain(io, 'tar', `${opts.f}: Cannot open: ${messageOf(saved.code)}`, 2);
      return code;
    }
    const read = inputs(ctx, io, 'tar', [opts.f]);
    if (read.code) return 2;
    const { text } = read.files[0];
    const body = gunzip(text);
    if (opts.z && body === null) return complain(io, 'tar', 'gzip: stdin: not in gzip format', 2);
    const entries = unpackTar(body ?? text);
    if (!entries) return complain(io, 'tar', 'This does not look like a tar archive', 2);
    const wanted = entries.filter(item => !rest.length || rest.some(name => isWithin(name.replace(/(.)\/+$/, '$1'), item.path)));
    if (!enter()) return 2;
    let code = rest.length && !wanted.length ? complain(io, 'tar', `${rest[0]}: Not found in archive`, 2) : 0;
    for (const { path, ...node } of wanted) {
      const name = path + (node.type === 'directory' ? '/' : '');
      if (opts.t) {
        io.out.write(opts.v ? `${formatMode(node)} ${userName(state, node.uid)}/${groupName(state, node.gid)} ${sizeOf(node)} ${formatTime(node.mtime, '%F %R')} ${name}\n` : name + '\n');
        continue;
      }
      // 書庫の外へ出るパスは取り出さない。
      if (path.startsWith('/') || path.split('/').includes('..')) { code = complain(io, 'tar', `${path}: 書庫の外を指すので取り出しません`, 2); continue; }
      const parent = path.includes('/') ? makeDirectory(state, path.slice(0, path.lastIndexOf('/')), { parents: true }) : { code: 'OK' };
      const done = parent.code !== 'OK' ? parent : node.type === 'directory' ? makeDirectory(state, path, { parents: true }) : writeFile(state, path, node.type === 'file' ? node.text : '');
      if (done.code !== 'OK') { code = complain(io, 'tar', `${path}: Cannot open: ${messageOf(done.code)}`, 2); continue; }
      const owner = system.who.uid === 0 ? {} : { uid: system.who.uid, gid: system.who.gid };
      state.nodes.set(done.path, { ...node, ...owner });
      if (opts.v) io.out.write(name + '\n');
    }
    return code;
  } finally { state.cwd = kept; }
}

const compressor = (name, packing) => (ctx, args, io) => {
  const { state } = ctx;
  const { opts, rest, bad } = options(args, 'kcdf123456789', { keep: 'k', stdout: 'c', decompress: 'd' });
  if (bad) return usage(io, name, bad, 1);
  const pack = packing && !opts.d;
  const print = opts.c || name === 'zcat';
  let code = 0;
  for (const input of rest.length ? rest : ['-']) {
    const read = inputs(ctx, io, name, [input]);
    if (read.code) { code = 1; continue; }
    const [{ text, path }] = read.files;
    const result = pack ? gzip(text) : gunzip(text);
    if (result === null) { code = complain(io, name, `${input}: not in gzip format`); continue; }
    if (print || input === '-') { io.out.write(result); continue; }
    if (!pack && !path.endsWith('.gz')) { code = complain(io, name, `${input}: unknown suffix -- ignored`); continue; }
    const next = pack ? path + '.gz' : path.slice(0, -3);
    if (state.nodes.has(next) && !opts.f) { code = complain(io, name, `${next} already exists`); continue; }
    const node = state.nodes.get(path);
    const saved = writeFile(state, next, result);
    if (saved.code !== 'OK') { code = complain(io, name, `${next}: ${messageOf(saved.code)}`); continue; }
    state.nodes.set(next, { ...state.nodes.get(next), mode: node.mode, mtime: node.mtime, ...(pack && node.size !== undefined && { size: Math.ceil(node.size / 20) }) });
    if (!opts.k) { const removed = removePath(state, path); if (removed.code !== 'OK') code = complain(io, name, `${input}: ${messageOf(removed.code)}`); }
  }
  return code;
};

function test(ctx, args, io) {
  const { state } = ctx;
  let i = 0;
  const bad = reason => { throw new Error(reason); };
  const node = path => { const found = resolvePath(state, path); return found.code === 'OK' ? found.node : null; };
  const integer = text => /^\s*-?\d+\s*$/.test(text ?? '') ? Number(text) : bad(`${text}: integer expression expected`);
  const unary = {
    '-e': path => node(path) !== null, '-f': path => node(path)?.type === 'file', '-d': path => node(path)?.type === 'directory',
    '-L': path => resolvePath(state, path, { follow: false }).node?.type === 'symlink', '-h': path => unary['-L'](path),
    '-r': path => { const found = node(path); return found !== null && allows(found, 'r', state); }, '-w': path => { const found = node(path); return found !== null && allows(found, 'w', state); },
    '-x': path => { const found = node(path); return found !== null && allows(found, 'x', state); }, '-s': path => { const found = node(path); return found !== null && sizeOf(found) > 0; },
    '-z': text => text === '', '-n': text => text !== '',
  };
  const binary = {
    '=': (a, b) => a === b, '==': (a, b) => a === b, '!=': (a, b) => a !== b, '-eq': (a, b) => integer(a) === integer(b), '-ne': (a, b) => integer(a) !== integer(b), '-lt': (a, b) => integer(a) < integer(b),
    '-le': (a, b) => integer(a) <= integer(b), '-gt': (a, b) => integer(a) > integer(b), '-ge': (a, b) => integer(a) >= integer(b),
    '-nt': (a, b) => (node(a)?.mtime ?? -1) > (node(b)?.mtime ?? -1), '-ot': (a, b) => (node(a)?.mtime ?? -1) < (node(b)?.mtime ?? -1),
  };
  const primary = () => {
    if (i >= args.length) bad('argument expected');
    if (Object.hasOwn(binary, args[i + 1] ?? '') && i + 2 < args.length) { const value = binary[args[i + 1]](args[i], args[i + 2]); i += 3; return value; }
    if (args[i] === '!' && i + 1 < args.length) { i += 1; return !primary(); }
    if (args[i] === '(') { i += 1; const value = either(); if (args[i] !== ')') bad("`)' expected"); i += 1; return value; }
    if (Object.hasOwn(unary, args[i]) && i + 1 < args.length) { const value = unary[args[i]](args[i + 1]); i += 2; return value; }
    i += 1;
    return args[i - 1] !== '';
  };
  const both = () => { let value = primary(); while (args[i] === '-a') { i += 1; const next = primary(); value = value && next; } return value; };
  const either = () => { let value = both(); while (args[i] === '-o') { i += 1; const next = both(); value = value || next; } return value; };
  if (args.length === 0) return 1;
  try { const value = either(); if (i < args.length) bad(args.length === 3 ? `${args[1]}: binary operator expected` : 'too many arguments'); return value ? 0 : 1; } catch (error) { return complain(io, 'test', error.message, 2); }
}
test.builtin = true;
const bracket = (ctx, args, io) => args.at(-1) === ']' ? test(ctx, args.slice(0, -1), io) : complain(io, '[', "missing `]'", 2);
bracket.builtin = true;

// SHA-256。控えが壊れていないかの確認に使う。
const PRIMES = (() => { const list = []; for (let n = 2; list.length < 64; n += 1) if (list.every(p => n % p)) list.push(n); return list; })();
const fraction = (value) => Math.floor((value - Math.floor(value)) * 2 ** 32) >>> 0;
const ROUND = PRIMES.map(p => fraction(Math.cbrt(p)));
const rotate = (x, n) => (x >>> n) | (x << (32 - n));
export function sha256(text) {
  const source = new TextEncoder().encode(text);
  const bytes = new Uint8Array((source.length + 72) & ~63);
  bytes.set(source);
  bytes[source.length] = 0x80;
  const view = new DataView(bytes.buffer);
  view.setUint32(bytes.length - 8, Math.floor(source.length / 2 ** 29));
  view.setUint32(bytes.length - 4, source.length * 8 >>> 0);
  const hash = PRIMES.slice(0, 8).map(p => fraction(Math.sqrt(p)));
  const w = new Uint32Array(64);
  for (let at = 0; at < bytes.length; at += 64) {
    for (let n = 0; n < 64; n += 1) {
      w[n] = n < 16 ? view.getUint32(at + n * 4)
        : w[n - 16] + (rotate(w[n - 15], 7) ^ rotate(w[n - 15], 18) ^ (w[n - 15] >>> 3)) + w[n - 7] + (rotate(w[n - 2], 17) ^ rotate(w[n - 2], 19) ^ (w[n - 2] >>> 10));
    }
    let [a, b, c, d, e, f, g, h] = hash;
    for (let n = 0; n < 64; n += 1) {
      const x = (h + (rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)) + ((e & f) ^ (~e & g)) + ROUND[n] + w[n]) | 0;
      const y = ((rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      [h, g, f, e, d, c, b, a] = [g, f, e, (d + x) | 0, c, b, a, (x + y) | 0];
    }
    [a, b, c, d, e, f, g, h].forEach((value, n) => { hash[n] = (hash[n] + value) | 0; });
  }
  return hash.map(value => (value >>> 0).toString(16).padStart(8, '0')).join('');
}
function sha256sum(ctx, args, io) {
  const { opts, rest, bad } = options(args, 'c', { check: 'c' });
  if (bad) return usage(io, 'sha256sum', bad, 1);
  const { files, code } = inputs(ctx, io, 'sha256sum', rest);
  if (!opts.c) { files.forEach(item => io.out.write(`${sha256(item.text)}  ${item.name}\n`)); return code; }
  let failed = 0;
  for (const line of files.flatMap(item => splitLines(item.text))) {
    const [, sum, name] = /^([0-9a-f]{64}) [ *](.+)$/.exec(line) ?? [];
    if (!sum) continue;
    const read = inputs(ctx, io, 'sha256sum', [name]);
    const same = !read.code && sha256(read.files[0].text) === sum;
    io.out.write(`${name}: ${same ? 'OK' : read.code ? 'FAILED open or read' : 'FAILED'}\n`);
    if (!same) failed += 1;
  }
  if (failed) io.err.write(`sha256sum: WARNING: ${failed} computed checksum did NOT match\n`);
  return failed || code ? 1 : 0;
}

function truncate({ state }, args, io) {
  const { opts, rest, bad } = options(args, 's:c', { size: 's' });
  if (bad || !rest.length) return usage(io, 'truncate', bad ?? 'missing file operand', 1);
  if (opts.s !== '0') return complain(io, 'truncate', '-s 0（空にする）だけを使えます');
  let code = 0;
  for (const input of rest) {
    if (opts.c && !resolvePath(state, input).node) continue;
    const done = writeFile(state, input, '');
    if (done.code !== 'OK') code = complain(io, 'truncate', `cannot open '${input}' for writing: ${messageOf(done.code)}`);
  }
  return code;
}

export const fileTools = {
  truncate,
  ls, pwd, cd, mkdir, rmdir, touch, cp, mv, rm, ln, readlink, chmod, chown: ownership('chown', false), chgrp: ownership('chgrp', true), find, stat, du, df, file, tar,
  gzip: compressor('gzip', true), gunzip: compressor('gunzip', false), zcat: compressor('zcat', false), test, '[': bracket, sha256sum,
};
export { human, utf8Length };
