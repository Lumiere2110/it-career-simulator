// 仮想ファイルシステム。state.nodes は Map（正規化済み絶対パス → ノード）。
// ノードは { type: 'directory', mode }、{ type: 'file', mode, text }、{ type: 'symlink', mode, target }。
// state.system がある（仮想 Linux の）ときは、ノードに uid・gid・mtime が付き、利用者ごとに権限を判定する。
// ないときの利用者は1人で、mode は所有者のビットだけを判定に使う。

export const parentOf = path => path.slice(0, path.lastIndexOf('/')) || '/';
export const baseOf = path => path.slice(path.lastIndexOf('/') + 1);
export const join = (directory, name) => (directory === '/' ? '' : directory) + '/' + name;
export const isWithin = (root, path) => root === '/' || path === root || path.startsWith(root + '/');

const BITS = { r: 4, w: 2, x: 1 };
export function allows(node, bit, state) {
  const who = state?.system?.who;
  if (!who) return (node.mode & (BITS[bit] << 6)) !== 0;
  if (who.uid === 0) return bit !== 'x' || node.type === 'directory' || (node.mode & 0o111) !== 0;
  const shift = node.uid === who.uid ? 6 : who.groups.includes(node.gid) ? 3 : 0;
  return (node.mode & (BITS[bit] << shift)) !== 0;
}

export function utf8Length(text) {
  let bytes = 0;
  for (const char of text) {
    const code = char.codePointAt(0);
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

// size は、中身を省いた巨大なログなどの「見かけの大きさ」。書き換えると実際の長さに戻る。
export const sizeOf = node => node.type === 'file' ? node.size ?? utf8Length(node.text)
  : node.type === 'symlink' ? utf8Length(node.target) : 4096;

// 新しく作るノードの所有者と日時。仮想 Linux でなければ何も付けない。
export const stamp = state => state.system
  ? { uid: state.system.who.uid, gid: state.system.who.gid, mtime: state.system.clock } : {};
const created = (state, mode) => state.system ? mode & ~state.system.umask : mode;

const mountOf = (state, path) => state.system.disks.filter(disk => isWithin(disk.mount, path))
  .sort((x, y) => y.mount.length - x.mount.length)[0];
export function diskUsage(state, disk) {
  let used = disk.base;
  for (const [path, node] of state.nodes) if (node.type === 'file' && mountOf(state, path) === disk) used += sizeOf(node);
  return used;
}
function hasSpace(state, path, extra) {
  if (!state.system || extra <= 0) return true;
  const disk = mountOf(state, path);
  return diskUsage(state, disk) + extra <= disk.size;
}

export const ok = (extra = {}) => ({ code: 'OK', ...extra });
export const fail = (code, subject) => ({ code, subject });

const MAX_LINKS = 40;

// 要素を1つずつたどる。文字列だけで `..` を畳むと、存在しない経路も通ってしまう。
// follow が false なら、最後の要素がシンボリックリンクでもたどらない。
export function resolvePath(state, input, { follow = true } = {}) {
  if (input === '' || (input.startsWith('//') && !state.system)) return fail('INVALID_ARGUMENT', input);
  let parts = input.split('/');
  let path = input.startsWith('/') ? '/' : state.cwd;
  let links = 0;
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (part === '' || part === '.') continue;
    const here = state.nodes.get(path);
    if (!here) return fail('NOT_FOUND', input);
    if (here.type !== 'directory') return fail('NOT_DIRECTORY', input);
    if (!allows(here, 'x', state)) return fail('PERMISSION_DENIED', input);
    const from = path;
    path = part === '..' ? parentOf(path) : join(path, part);
    const node = state.nodes.get(path);
    if (node?.type === 'symlink' && (follow || i < parts.length - 1)) {
      if ((links += 1) > MAX_LINKS) return fail('SYMLINK_LOOP', input);
      parts = [...node.target.split('/'), ...parts.slice(i + 1)];
      path = node.target.startsWith('/') ? '/' : from;
      i = -1;
    }
  }
  const node = state.nodes.get(path) ?? null;
  if (['', '.', '..'].includes(parts.at(-1)) && node?.type !== 'directory') {
    return fail(node ? 'NOT_DIRECTORY' : 'NOT_FOUND', input);
  }
  return ok({ path, node });
}

export function resolveExisting(state, input, type) {
  const found = resolvePath(state, input);
  if (found.code !== 'OK') return found;
  if (!found.node) return fail('NOT_FOUND', input);
  if (type && found.node.type !== type) {
    return fail(type === 'file' ? 'IS_DIRECTORY' : 'NOT_DIRECTORY', input);
  }
  return found;
}

export function childrenOf(state, directory) {
  const names = [];
  for (const path of state.nodes.keys()) {
    if (path !== '/' && parentOf(path) === directory) names.push(baseOf(path));
  }
  return names.sort();
}

export const descendantsOf = (state, directory) =>
  [...state.nodes.keys()].filter(path => path !== directory && isWithin(directory, path)).sort();

// 名前の追加・削除には、親ディレクトリの w と x が必要。
export function checkParent(state, path, input) {
  const parent = state.nodes.get(parentOf(path));
  if (!parent) return fail('NOT_FOUND', input);
  if (parent.type !== 'directory') return fail('NOT_DIRECTORY', input);
  return allows(parent, 'w', state) && allows(parent, 'x', state) ? ok() : fail('PERMISSION_DENIED', input);
}

export function readFile(state, input) {
  const found = resolveExisting(state, input, 'file');
  if (found.code !== 'OK') return found;
  return allows(found.node, 'r', state) ? found : fail('PERMISSION_DENIED', input);
}

export function writeFile(state, input, text, { append = false } = {}) {
  const found = resolvePath(state, input);
  if (found.code !== 'OK') return found;
  const { path, node } = found;
  if (node?.type === 'directory') return fail('IS_DIRECTORY', input);
  if (node) {
    if (!allows(node, 'w', state)) return fail('PERMISSION_DENIED', input);
    const { size, ...kept } = node;
    const grown = append && size !== undefined ? { size: size + utf8Length(text) } : {};
    const next = { ...kept, text: append ? node.text + text : text, ...grown, ...(state.system && { mtime: state.system.clock }) };
    if (!hasSpace(state, path, sizeOf(next) - sizeOf(node))) return fail('NO_SPACE', input);
    state.nodes.set(path, next);
    return ok({ path });
  }
  const parent = checkParent(state, path, input);
  if (parent.code !== 'OK') return parent;
  if (!hasSpace(state, path, utf8Length(text))) return fail('NO_SPACE', input);
  state.nodes.set(path, { type: 'file', mode: created(state, state.system ? 0o666 : 0o644), text, ...stamp(state) });
  return ok({ path });
}

export function makeDirectory(state, input, { parents = false } = {}) {
  const trimmed = input.length > 1 ? input.replace(/\/+$/, '') : input;
  if (!parents) {
    const found = resolvePath(state, trimmed);
    if (found.code !== 'OK') return found;
    if (found.node) return fail('ALREADY_EXISTS', input);
    const parent = checkParent(state, found.path, input);
    if (parent.code !== 'OK') return parent;
    state.nodes.set(found.path, { type: 'directory', mode: created(state, state.system ? 0o777 : 0o755), ...stamp(state) });
    return ok({ path: found.path });
  }
  const parts = trimmed.split('/');
  let found = ok({ path: state.cwd });
  for (let end = 1; end <= parts.length; end += 1) {
    const partial = parts.slice(0, end).join('/') || '/';
    found = resolvePath(state, partial);
    if (found.code !== 'OK') return found;
    if (found.node?.type === 'file') return fail(end === parts.length ? 'ALREADY_EXISTS' : 'NOT_DIRECTORY', input);
    if (!found.node) {
      const made = makeDirectory(state, partial);
      if (made.code !== 'OK') return made;
    }
  }
  return ok({ path: found.path });
}

export function removePath(state, input, { recursive = false, force = false } = {}) {
  const found = resolvePath(state, input, { follow: false });
  if (found.code === 'NOT_FOUND' || (found.code === 'OK' && !found.node)) {
    return force ? ok({ removed: [] }) : fail('NOT_FOUND', input);
  }
  if (found.code !== 'OK') return found;
  const { path, node } = found;
  if (node.type === 'directory') {
    if (!recursive) return fail('IS_DIRECTORY', input);
    if (isWithin(path, state.cwd)) return fail('REFUSED', input);
  }
  const removed = [path, ...(node.type === 'directory' ? descendantsOf(state, path) : [])];
  for (const target of removed) {
    const parent = checkParent(state, target, input);
    if (parent.code !== 'OK') return parent;
  }
  removed.forEach(target => state.nodes.delete(target));
  return ok({ removed });
}

// 宛先がディレクトリなら、その中に同じ名前で置く。
function placeInto(state, source, destinationInput) {
  const destination = resolvePath(state, destinationInput);
  if (destination.code !== 'OK') return destination;
  const path = destination.node?.type === 'directory' ? join(destination.path, baseOf(source)) : destination.path;
  return ok({ path, node: state.nodes.get(path) ?? null });
}

export function copyPath(state, sourceInput, destinationInput, { recursive = false, preserve = false } = {}) {
  const source = resolveExisting(state, sourceInput);
  if (source.code !== 'OK') return source;
  if (source.node.type === 'directory' && !recursive) return fail('IS_DIRECTORY', sourceInput);
  // dir/. は、ディレクトリではなく中身を写す。
  const target = source.node.type === 'directory' && /(^|\/)\.\.?\/*$/.test(sourceInput) ? resolvePath(state, destinationInput) : placeInto(state, source.path, destinationInput);
  if (target.code !== 'OK') return target;
  if (target.path === source.path) return fail('SAME_FILE', sourceInput);
  if (source.node.type === 'directory' && isWithin(source.path, target.path)) return fail('REFUSED', destinationInput);

  const sources = [source.path, ...(source.node.type === 'directory' ? descendantsOf(state, source.path) : [])];
  for (const from of sources) {
    const node = state.nodes.get(from);
    const to = ((target.path === '/' ? '' : target.path) + from.slice(source.path.length)) || '/';
    const existing = state.nodes.get(to);
    if (node.type !== 'symlink' && !allows(node, 'r', state)) return fail('PERMISSION_DENIED', sourceInput);
    if (existing && existing.type !== node.type) {
      return fail(existing.type === 'directory' ? 'IS_DIRECTORY' : 'NOT_DIRECTORY', destinationInput);
    }
    if (existing?.type === 'directory') continue;
    if (existing && !allows(existing, 'w', state)) return fail('PERMISSION_DENIED', destinationInput);
    if (!existing) {
      const parent = checkParent(state, to, destinationInput);
      if (parent.code !== 'OK') return parent;
    }
    if (node.type === 'file' && !hasSpace(state, to, sizeOf(node) - (existing ? sizeOf(existing) : 0))) return fail('NO_SPACE', destinationInput);
    const { size, ...kept } = existing ?? node;
    state.nodes.set(to, { ...kept, ...(node.type === 'file' && { text: node.text, ...(node.size !== undefined && { size: node.size }) }),
      ...(state.system && (existing || preserve ? { mtime: preserve ? node.mtime : state.system.clock } : stamp(state))) });
  }
  return ok({ path: target.path });
}

export function movePath(state, sourceInput, destinationInput) {
  const source = resolvePath(state, sourceInput, { follow: false });
  if (source.code !== 'OK') return source;
  if (!source.node) return fail('NOT_FOUND', sourceInput);
  const target = placeInto(state, source.path, destinationInput);
  if (target.code !== 'OK') return target;
  if (target.path === source.path) return fail('SAME_FILE', sourceInput);
  if (source.path === '/' || isWithin(source.path, target.path) || isWithin(source.path, state.cwd)) {
    return fail('REFUSED', sourceInput);
  }
  if (target.node?.type === 'directory') return fail('ALREADY_EXISTS', destinationInput);
  if (target.node && source.node.type === 'directory') return fail('NOT_DIRECTORY', destinationInput);
  for (const path of [source.path, target.path]) {
    const parent = checkParent(state, path, path === source.path ? sourceInput : destinationInput);
    if (parent.code !== 'OK') return parent;
  }
  const moved = [source.path, ...(source.node.type === 'directory' ? descendantsOf(state, source.path) : [])];
  for (const from of moved) {
    state.nodes.set(target.path + from.slice(source.path.length), state.nodes.get(from));
    state.nodes.delete(from);
  }
  return ok({ path: target.path });
}

export function parseMode(text, current) {
  if (/^[0-7]{3}$/.test(text)) return parseInt(text, 8);
  let mode = current;
  for (const clause of text.split(',')) {
    const match = /^([ugoa]*)([+=-])([rwx]*)$/.exec(clause);
    if (!match) return null;
    const who = match[1] === '' || match[1].includes('a') ? 'ugo' : match[1];
    for (const [name, shift] of [['u', 6], ['g', 3], ['o', 0]]) {
      if (!who.includes(name)) continue;
      const bits = [...match[3]].reduce((sum, bit) => sum | { r: 4, w: 2, x: 1 }[bit], 0) << shift;
      mode = match[2] === '+' ? mode | bits : match[2] === '-' ? mode & ~bits : (mode & ~(7 << shift)) | bits;
    }
  }
  return mode;
}

export const formatMode = ({ type, mode }) => ({ directory: 'd', symlink: 'l' }[type] ?? '-')
  + [6, 3, 0].map(shift => ['r', 'w', 'x'].map((bit, i) => (mode >> shift) & (4 >> i) ? bit : '-').join('')).join('');
