// 仮想 Linux のシェルの実行。ホストのシェルは呼ばない。
// 1行は最後まで順に動き、途中で失敗しても、それまでの変更は残る（実際のシェルと同じ）。
// 命令の数、出力の量、呼び出しの深さに上限があり、超えた行は全体を取り消す。
import { allows, parentOf, readFile, resolvePath, writeFile } from '../fs.mjs';
import { allowWork, charge, LimitFault, MAX_TEXT, sized } from './budget.mjs';
import { ABSENT } from './encoding-tools.mjs';
import { compileGlob, isGlob } from './regex.mjs';
import { parseScript, SyntaxFault } from './syntax.mjs';

export const SHELL_LIMITS = { steps: 20_000, outputLength: 256 * 1024, depth: 16 };

class Exit { constructor(code, abort = false) { this.code = code; this.abort = abort; } }
class Return { constructor(code) { this.code = code; } }
class Loop { constructor(kind, count) { this.kind = kind; this.count = count; } }

const MESSAGES = {
  NOT_FOUND: 'No such file or directory', NOT_DIRECTORY: 'Not a directory', IS_DIRECTORY: 'Is a directory',
  ALREADY_EXISTS: 'File exists', PERMISSION_DENIED: 'Permission denied', NO_SPACE: 'No space left on device',
  SYMLINK_LOOP: 'Too many levels of symbolic links', INVALID_ARGUMENT: 'No such file or directory',
};
export const messageOf = code => MESSAGES[code] ?? code;

const TOOL_DIRECTORIES = ['/usr/bin', '/bin', '/usr/sbin', '/sbin'];
const SPECIAL = new Set(['.', 'source', 'exit', 'return', 'break', 'continue', 'shift', 'set', 'export', 'unset', 'local', 'read', 'exec']);

// tools は { 名前: (ctx, args, io) => 終了コード }。ctx は { state, system, scenario, sh, fail, runScript }。
export function createShell({ state, scenario, tools, network, git, extend = {}, budget = { steps: 0, output: 0 } }) {
  const { system } = state;
  allowWork();

  const hasTool = name => Object.hasOwn(tools, name) && !tools[name].hidden;
  const spend = () => { if ((budget.steps += 1) > SHELL_LIMITS.steps) throw new LimitFault('steps'); charge(500); };
  const sink = target => ({
    target,
    write(text) {
      charge(text.length);
      if ((budget.output += text.length) > SHELL_LIMITS.outputLength) throw new LimitFault('output');
      target.text += text;
    },
  });
  const fileSink = (path, name) => ({
    write(text) {
      charge(5000 + text.length * 5);
      if (path === '/dev/null' || text === '') return;
      if ((budget.output += text.length) > SHELL_LIMITS.outputLength) throw new LimitFault('output');
      const done = writeFile(state, path, text, { append: true });
      if (done.code !== 'OK') throw Object.assign(new Error('write'), { shellMessage: `${name}: ${messageOf(done.code)}` });
    },
  });
  const empty = () => ({ text: '', pos: 0 });

  // vars: { 名前: { value, exported } }
  const exportedOf = vars => Object.fromEntries(Object.entries(vars).filter(([, item]) => item.exported).map(([name, item]) => [name, { ...item }]));
  const newShell = (vars, { name = 'bash', args = [], depth = 0 } = {}) =>
    ({ vars, name, args, depth, functions: {}, options: { e: false, u: false, x: false, pipefail: false }, status: 0, calm: 0, locals: [] });

  const get = (sh, name) => {
    if (/^\d+$/.test(name)) return name === '0' ? sh.name : sh.args[name - 1];
    if (name === '@' || name === '*') return sh.args.join(' ');
    if (name === '#') return String(sh.args.length);
    if (name === '?') return String(sh.status);
    if (name === '$') return '1000';
    if (name === '!') return '';
    if (name === 'PWD') return state.cwd;
    if (name === 'UID') return String(system.who.uid);
    if (name === 'RANDOM') return undefined;
    return sh.vars[name]?.value;
  };
  const set = (sh, name, value) => { sh.vars[name] = { value, exported: sh.vars[name]?.exported ?? false }; };

  // 整数の式。$(( )) の中だけで使う。
  function math(sh, source) {
    const tokens = source.match(/\d+|[A-Za-z_]\w*|\*\*|<=|>=|==|!=|&&|\|\||[-+*/%()<>!?:]|\S/g) ?? [];
    let at = 0;
    const bad = () => { throw Object.assign(new Error('math'), { shellMessage: `${source}: syntax error in expression` }); };
    const levels = [['||'], ['&&'], ['==', '!='], ['<', '>', '<=', '>='], ['+', '-'], ['*', '/', '%']];
    const unary = () => {
      const token = tokens[at];
      at += 1;
      if (token === '-') return -unary();
      if (token === '+') return unary();
      if (token === '!') return unary() ? 0 : 1;
      if (token === '(') { const value = binary(0); if (tokens[at] !== ')') bad(); at += 1; return value; }
      if (/^\d/.test(token ?? '')) return /^0\d/.test(token) ? parseInt(token, 8) || (Number(token) ? bad() : 0) : Number(token);
      if (/^[A-Za-z_]/.test(token ?? '')) {
        const text = get(sh, token) ?? '0';
        return /^-?\d+$/.test(text.trim()) ? Number(text) : text.trim() === '' ? 0 : bad();
      }
      return bad();
    };
    // 右から順に計算する（2**3**2 は 2**9）。
    const power = () => {
      const base = unary();
      if (tokens[at] !== '**') return base;
      at += 1;
      const exponent = power();
      if (exponent < 0) throw Object.assign(new Error('math'), { shellMessage: `${source}: exponent less than 0` });
      const value = base ** exponent;
      return Number.isSafeInteger(value) ? value : bad();
    };
    const apply = (op, a, b) => {
      if ((op === '/' || op === '%') && b === 0) throw Object.assign(new Error('math'), { shellMessage: `${source}: division by 0` });
      const value = { '||': () => a || b ? 1 : 0, '&&': () => a && b ? 1 : 0, '==': () => +(a === b), '!=': () => +(a !== b), '<': () => +(a < b),
        '>': () => +(a > b), '<=': () => +(a <= b), '>=': () => +(a >= b), '+': () => a + b, '-': () => a - b, '*': () => a * b,
        '/': () => Math.trunc(a / b), '%': () => a % b }[op]();
      if (!Number.isSafeInteger(value)) bad();
      return value + 0;
    };
    const binary = level => {
      if (level === levels.length) return power();
      let left = binary(level + 1);
      while (levels[level].includes(tokens[at])) { const op = tokens[at]; at += 1; left = apply(op, left, binary(level + 1)); }
      return left;
    };
    if (tokens.length === 0) return 0;
    const value = binary(0);
    if (at < tokens.length) bad();
    return value;
  }

  const homeOf = name => {
    const line = (state.nodes.get('/etc/passwd')?.text ?? '').split('\n').find(item => item.startsWith(name + ':'));
    return line?.split(':')[5];
  };

  function substitute(sh, body) {
    const target = { text: '' };
    const code = subshell(sh, inner => run(inner, body, { in: empty(), out: sink(target), err: sh.io?.err ?? sink({ text: '' }) }));
    sh.status = code;
    sh.substituted = code;
    return target.text.replace(/\n+$/, '');
  }

  function param(sh, part) {
    const { name, op, arg } = part;
    const value = get(sh, name);
    if (part.length) return String([...(value ?? '')].length);
    if (!op) {
      if (value === undefined && sh.options.u && !['@', '*'].includes(name)) {
        throw Object.assign(new Error('unset'), { shellMessage: `${name}: unbound variable`, leave: true });
      }
      return value ?? '';
    }
    const missing = op.startsWith(':') ? !value : value === undefined;
    const other = () => text(sh, arg ?? []);
    if (op === ':-' || op === '-') return missing ? other() : value;
    if (op === ':+' || op === '+') return missing ? '' : other();
    if (op === ':=' || op === '=') { if (missing) set(sh, name, other()); return get(sh, name); }
    if (op === ':?') { if (missing) throw Object.assign(new Error('unset'), { shellMessage: `${name}: ${other() || 'parameter null or not set'}`, leave: true }); return value; }
    if (op === '^^' || op === '^' || op === ',,' || op === ',') {
      const change = char => op[0] === '^' ? char.toUpperCase() : char.toLowerCase();
      return op.length === 2 ? [...(value ?? '')].map(change).join('') : [...(value ?? '')].map((char, n) => n ? char : change(char)).join('');
    }
    if (op === ':') {
      const all = [...(value ?? '')];
      const [from, count] = [part.arg, part.other].map(item => item && math(sh, text(sh, item)));
      const start = from < 0 ? all.length + from : from;
      if (start < 0 || start > all.length) return '';
      const end = count === undefined ? all.length : count < 0 ? all.length + count : start + count;
      if (end < start) throw Object.assign(new Error('range'), { shellMessage: `${count}: substring expression < 0` });
      return all.slice(start, end).join('');
    }
    if (op === '/' || op === '//') {
      const pattern = compileGlob(cellsOf(sh, arg ?? []));
      const all = [...(value ?? '')];
      const next = text(sh, part.other ?? []);
      if (!isGlob(cellsOf(sh, arg ?? []))) { const from = text(sh, arg); return sized(from === '' ? value ?? '' : op === '//' ? (value ?? '').replaceAll(from, () => next) : (value ?? '').replace(from, () => next)); }
      charge(all.length ** 3 / 4);
      let result = '';
      for (let at = 0, done = false; at < all.length;) {
        let end = done && op === '/' ? at : all.length;
        while (end > at && !pattern?.test(all.slice(at, end).join(''))) end -= 1;
        if (end > at) { result += next; at = end; done = true; } else { result += all[at]; at += 1; }
      }
      return sized(result);
    }
    // % %% は後ろ、# ## は前を、ワイルドカードの最短・最長で取り除く。
    const glob = compileGlob(cellsOf(sh, arg ?? []));
    const chars = [...(value ?? '')];
    charge(chars.length ** 2); // 長さを変えながら、先頭か末尾から順に照合する
    const cut = Array.from({ length: chars.length + 1 }, (_, n) => n);
    const suffix = op[0] === '%';
    const order = (op.length === 2) === suffix ? cut : cut.reverse();
    const hit = order.find(n => glob?.test((suffix ? chars.slice(n) : chars.slice(0, n)).join('')));
    return hit === undefined ? chars.join('') : (suffix ? chars.slice(0, hit) : chars.slice(hit)).join('');
  }

  const valueOf = (sh, part) => part.t === 'text' ? part.v : part.t === 'param' ? param(sh, part)
    : part.t === 'command' ? substitute(sh, part.body) : part.t === 'math' ? String(math(sh, text(sh, part.word)))
      : homeOf(part.user ?? '') ?? (part.user ? '~' + part.user : get(sh, 'HOME') ?? '~');
  // 分割もワイルドカードの展開もしない（代入、リダイレクト先、case の語）。
  const text = (sh, word) => { let result = ''; for (const part of word) { result += valueOf(sh, part); if (result.length > MAX_TEXT) sized(result); } return sized(result); };
  const cellsOf = (sh, word) => word.flatMap(part => [...sized(valueOf(sh, part))].map(char => ({ char, quoted: Boolean(part.q) })));

  function glob(cells) {
    const plain = cells.map(cell => cell.char).join('');
    if (!isGlob(cells)) return [plain];
    const segments = [[]];
    for (const cell of cells) { if (cell.char === '/') segments.push([]); else segments.at(-1).push(cell); }
    let paths = [plain.startsWith('/') ? '/' : ''];
    for (const segment of segments.filter(item => item.length)) {
      const pattern = isGlob(segment) && compileGlob(segment);
      paths = paths.flatMap(base => {
        const prefix = base === '' || base.endsWith('/') ? base : base + '/';
        const name = segment.map(cell => cell.char).join('');
        if (!pattern) return resolvePath(state, prefix + name, { follow: false }).node ? [prefix + name] : [];
        const directory = resolvePath(state, base || '.');
        if (directory.node?.type !== 'directory' || !allows(directory.node, 'r', state)) return [];
        const names = [...state.nodes.keys()].filter(path => path !== '/' && parentOf(path) === directory.path).map(path => path.slice(path.lastIndexOf('/') + 1));
        return names.filter(item => (!item.startsWith('.') || segment[0].char === '.') && pattern.test(item)).map(item => prefix + item);
      });
    }
    return paths.length ? paths.sort() : [plain];
  }

  // {a,b} と {1..3}。bash と同じく、変数より先に広げる。引用符の中と、広げられない形は、そのままの文字。
  function braces(word) {
    const open = word.some(part => part.t === 'text' && !part.q && part.v.includes('{'));
    if (!open) return [word];
    const cells = word.flatMap(part => part.t === 'text' && !part.q ? [...part.v].map(v => ({ t: 'text', v, q: false })) : [part]);
    const is = (cell, char) => cell.t === 'text' && !cell.q && cell.v === char;
    // 変数の展開は後なので、$a{1,2} は $a1 と $a2 になる。
    const join = list => { const parts = []; list = list.map(cell => ({ ...cell })); for (let n = 0; n < list.length; n += 1) if (list[n].bare && /^[A-Za-z_]/.test(list[n].name)) while (list[n + 1]?.t === 'text' && !list[n + 1].q && /\w/.test(list[n + 1].v)) list[n].name += list.splice(n + 1, 1)[0].v; for (const cell of list) { const last = parts.at(-1); if (cell.t === 'text' && last?.t === 'text' && last.q === cell.q) parts[parts.length - 1] = { ...last, v: last.v + cell.v }; else parts.push(cell); } return parts; };
    const sequence = text => {
      const found = /^(-?\d+)\.\.(-?\d+)(?:\.\.(-?\d+))?$/.exec(text) ?? /^([A-Za-z])\.\.([A-Za-z])(?:\.\.(-?\d+))?$/.exec(text);
      if (!found) return null;
      const letters = /[A-Za-z]/.test(found[1]);
      const [from, to] = [found[1], found[2]].map(item => letters ? item.charCodeAt(0) : Number(item));
      const step = Math.abs(Number(found[3] ?? 1)) || 1;
      const width = [found[1], found[2]].some(item => /^-?0\d/.test(item)) ? Math.max(found[1].length, found[2].length) : 0;
      charge((Math.abs(to - from) / step + 1) * 200);
      const list = [];
      for (let n = from; from <= to ? n <= to : n >= to; n += from <= to ? step : -step) list.push(letters ? String.fromCharCode(n) : n < 0 ? '-' + String(-n).padStart(width - 1, '0') : String(n).padStart(width, '0'));
      return list;
    };
    const spread = list => {
      charge(list.length * 20);
      for (let from = 0; from < list.length; from += 1) {
        if (!is(list[from], '{')) continue;
        const commas = [];
        let depth = 0;
        let end = from;
        for (; end < list.length; end += 1) {
          if (is(list[end], '{')) depth += 1;
          else if (is(list[end], '}') && (depth -= 1) === 0) break;
          else if (depth === 1 && is(list[end], ',')) commas.push(end);
        }
        if (end === list.length) continue;
        const inside = list.slice(from + 1, end);
        let choices = null;
        if (commas.length) choices = [from, ...commas].flatMap((at, n) => spread(list.slice(at + 1, commas[n] ?? end)));
        else if (inside.every(cell => cell.t === 'text' && !cell.q)) choices = sequence(inside.map(cell => cell.v).join(''))?.map(v => [{ t: 'text', v, q: false }]) ?? null;
        if (!choices) continue;
        const rest = spread(list.slice(end + 1));
        return choices.flatMap(choice => rest.map(tail => { charge(200); return [...list.slice(0, from), ...choice, ...tail]; }));
      }
      return [list];
    };
    return spread(cells).map(join).filter(parts => parts.length);
  }

  function expand(sh, words) {
    const result = [];
    for (const word of words.flatMap(braces)) {
      const fields = [];
      let current = null;
      const push = (value, quoted) => { charge(value.length * 20); current ??= []; for (const char of value) current.push({ char, quoted }); };
      const close = () => { if (current) fields.push(current); current = null; };
      for (const part of word) {
        if (part.t === 'param' && part.name === '@' && !part.op && !part.length) {
          sh.args.forEach((arg, n) => { if (n) close(); push(arg, part.q); });
        } else if (part.q || part.t === 'text' || part.t === 'tilde') push(valueOf(sh, part), Boolean(part.q) || part.t === 'tilde');
        else {
          const ifs = get(sh, 'IFS') ?? ' \t\n';
          const blank = [...ifs].filter(c => ' \t\n'.includes(c));
          let pending = false;
          for (const char of valueOf(sh, part)) {
            if (blank.includes(char)) { close(); pending = false; }
            else if (ifs.includes(char)) { if (!current && pending) fields.push([]); if (!current && !pending) fields.push([]); close(); pending = true; }
            else { push(char, false); pending = false; }
          }
        }
      }
      close();
      for (const field of fields) result.push(...glob(field));
    }
    return result;
  }

  // リダイレクトを順に適用する。失敗したら null。
  function redirect(sh, redirs, io) {
    const next = { ...io };
    for (const { fd, op, word } of redirs) {
      if (op === '<<') { next.in = { text: text(sh, word), pos: 0 }; continue; }
      const name = text(sh, word);
      if (op === '>&') {
        if (name === '1') next[fd === 2 ? 'err' : 'out'] = next.out;
        else if (name === '2') next[fd === 2 ? 'err' : 'out'] = next.err;
        else { io.err.write(`${sh.name}: ${name}: ambiguous redirect\n`); return null; }
        continue;
      }
      if (name === '') { io.err.write(`${sh.name}: : No such file or directory\n`); return null; }
      if (op === '<') {
        const found = name === '/dev/null' ? { code: 'OK', node: { text: '' } } : readFile(state, name);
        if (found.code !== 'OK') { io.err.write(`${sh.name}: ${name}: ${messageOf(found.code)}\n`); return null; }
        next.in = { text: found.node.text, pos: 0 };
        continue;
      }
      let path = '/dev/null';
      if (name !== path) {
        const opened = writeFile(state, name, '', { append: op.endsWith('>>') });
        if (opened.code !== 'OK') { io.err.write(`${sh.name}: ${name}: ${messageOf(opened.code)}\n`); return null; }
        path = opened.path;
      }
      const target = fileSink(path, name);
      if (op.startsWith('&')) { next.out = target; next.err = target; } else next[fd === 2 ? 'err' : 'out'] = target;
    }
    return next;
  }

  // 変数と現在地を、外側に影響させずに動かす。
  function subshell(sh, action, changes = {}) {
    const { cwd } = state;
    const { umask } = system;
    const inner = { ...sh, vars: structuredClone(sh.vars), functions: { ...sh.functions }, options: { ...sh.options }, locals: [], ...changes };
    try { return action(inner); } catch (signal) {
      if (signal instanceof Exit || signal instanceof Return) return signal.code;
      throw signal;
    } finally { state.cwd = cwd; system.umask = umask; }
  }

  // PATH から探す。組み込みのコマンドは /usr/bin か /bin にある扱い。
  function lookup(sh, name) {
    if (name.includes('/')) {
      const base = name.slice(name.lastIndexOf('/') + 1);
      if (TOOL_DIRECTORIES.includes(name.slice(0, name.lastIndexOf('/'))) && hasTool(base)) return { tool: base, path: name };
      return { file: name, path: name };
    }
    for (const directory of (get(sh, 'PATH') ?? '').split(':')) {
      if (TOOL_DIRECTORIES.includes(directory) && (hasTool(name) || Object.hasOwn(network.commands, name) || name === 'git')) return { tool: name, path: `/usr/bin/${name}` };
      const found = directory ? resolvePath(state, directory.replace(/\/$/, '') + '/' + name) : {};
      if (found.node?.type === 'file' && allows(found.node, 'x', state)) return { file: found.path, path: directory.replace(/\/$/, '') + '/' + name };
    }
    return null;
  }
  const isBuiltin = name => SPECIAL.has(name) || (hasTool(name) && tools[name].builtin === true);

  function runFile(sh, name, args, io) {
    const found = resolvePath(state, name);
    const say = (code, reason) => { io.err.write(`${sh.name}: ${name}: ${reason}\n`); return code; };
    if (found.code !== 'OK' || !found.node) return say(127, messageOf(found.code === 'OK' ? 'NOT_FOUND' : found.code));
    if (found.node.type === 'directory') return say(126, messageOf('IS_DIRECTORY'));
    if (!allows(found.node, 'x', state)) return say(126, messageOf('PERMISSION_DENIED'));
    const program = scenario.system?.programs?.[found.path];
    if (program) return tools.runProgram({ ...context(sh), program: { ...program, path: found.path } }, args, io);
    if (!allows(found.node, 'r', state)) return say(126, messageOf('PERMISSION_DENIED'));
    const shebang = /^#!\s*([^\n]*)/.exec(found.node.text)?.[1];
    if (shebang !== undefined && !/^(\/usr)?\/bin\/(ba|da)?sh( -[eux]+)?$|^\/usr\/bin\/env (ba)?sh$/.test(shebang)) {
      return say(126, `${shebang.replace('\r', '^M')}: bad interpreter: No such file or directory`);
    }
    const flags = /-([eux]+)$/.exec(shebang ?? '')?.[1] ?? '';
    return script(sh, found.node.text, { name, args, flags }, io);
  }

  // 別のシェルとして動かす。渡るのは export した変数だけ。
  function script(sh, source, { name = 'bash', args = [], flags = '', vars = exportedOf(sh.vars) } = {}, io) {
    if (sh.depth >= SHELL_LIMITS.depth) throw new LimitFault('depth');
    const inner = newShell(structuredClone(vars), { name, args, depth: sh.depth + 1 });
    for (const flag of flags) inner.options[flag] = true;
    const { cwd } = state;
    const { umask } = system;
    try { return evaluate(inner, source, io); } finally { state.cwd = cwd; system.umask = umask; }
  }

  // source は1つのスクリプト全体。構文の誤りは終了コード 2。
  function evaluate(sh, source, io) {
    let tree;
    try { tree = parseScript(source); } catch (fault) {
      if (!(fault instanceof SyntaxFault)) throw fault;
      io.err.write(`${sh.name}: ${fault.message}\n`);
      return (sh.status = 2);
    }
    try { return run(sh, tree, io); } catch (signal) {
      if (signal instanceof Exit || signal instanceof Return) { sh.left = signal instanceof Exit && !signal.abort; return (sh.status = signal.code); }
      if (signal instanceof Loop) return 0;
      throw signal;
    }
  }

  const context = sh => ({
    ...extend, state, system, scenario, sh, tools, network, budget, lookup: name => lookup(sh, name), isBuiltin, get: name => get(sh, name), set: (name, value) => set(sh, name, value),
    // ほかのコマンドを動かす（xargs、sudo、find -exec など）。
    invoke: (words, io, vars) => subshell(sh, inner => { if (vars) inner.vars = vars; return dispatch(inner, words, io); }),
    script: (source, options, io) => script(sh, source, options, io),
    evaluate: (source, io) => evaluate(sh, source, io),
  });

  const specials = {
    '.': (sh, [file, ...args], io) => {
      const found = file ? readFile(state, file) : { code: 'NOT_FOUND' };
      if (found.code !== 'OK') { io.err.write(`${sh.name}: ${file ?? '.'}: ${messageOf(found.code)}\n`); return 1; }
      const kept = sh.args;
      if (args.length) sh.args = args;
      try { return run(sh, parseScript(found.node.text), io); } catch (signal) {
        if (signal instanceof Return) return signal.code;
        if (signal instanceof SyntaxFault) { io.err.write(`${file}: ${signal.message}\n`); return 2; }
        throw signal;
      } finally { sh.args = kept; }
    },
    exit: (sh, [code]) => { throw new Exit(code === undefined ? sh.status : Number(code) & 255); },
    return: (sh, [code]) => { throw new Return(code === undefined ? sh.status : Number(code) & 255); },
    break: (sh, [count]) => { throw new Loop('break', Number(count ?? 1)); },
    continue: (sh, [count]) => { throw new Loop('continue', Number(count ?? 1)); },
    shift: (sh, [count]) => { const n = Number(count ?? 1); if (n > sh.args.length) return 1; sh.args = sh.args.slice(n); return 0; },
    exec: (sh, args, io) => { if (args.length === 0) return 0; throw new Exit(dispatch(sh, args, io)); },
    set: (sh, args, io) => {
      for (let n = 0; n < args.length; n += 1) {
        const found = /^([-+])([eux]*)(o?)$/.exec(args[n]);
        if (args[n] === '--') { sh.args = args.slice(n + 1); return 0; }
        if (!found || (found[3] && !['pipefail', 'errexit', 'nounset'].includes(args[n + 1]))) { io.err.write(`${sh.name}: set: ${args[n]}: invalid option\n`); return 2; }
        for (const flag of found[2]) sh.options[flag] = found[1] === '-';
        if (found[3]) { n += 1; sh.options[{ pipefail: 'pipefail', errexit: 'e', nounset: 'u' }[args[n]]] = found[1] === '-'; }
      }
      return 0;
    },
    export: (sh, args, io) => {
      if (args.length === 0 || args[0] === '-p') {
        io.out.write(Object.entries(sh.vars).filter(([, item]) => item.exported).sort(([a], [b]) => a < b ? -1 : 1).map(([name, item]) => `declare -x ${name}="${item.value}"\n`).join(''));
        return 0;
      }
      let code = 0;
      for (const arg of args) {
        const [, name, value] = /^([A-Za-z_]\w*)(?:=([^]*))?$/.exec(arg) ?? [];
        if (!name) { io.err.write(`${sh.name}: export: \`${arg}': not a valid identifier\n`); code = 1; continue; }
        if (value !== undefined || sh.vars[name]) sh.vars[name] = { value: value ?? sh.vars[name].value, exported: true };
      }
      return code;
    },
    unset: (sh, args) => { for (const name of args.filter(arg => !arg.startsWith('-'))) { delete sh.vars[name]; delete sh.functions[name]; } return 0; },
    local: (sh, args, io) => {
      if (!sh.locals.length) { io.err.write(`${sh.name}: local: can only be used in a function\n`); return 1; }
      for (const arg of args) {
        const [, name, value] = /^([A-Za-z_]\w*)(?:=([^]*))?$/.exec(arg) ?? [];
        if (!name) return 1;
        if (!Object.hasOwn(sh.locals.at(-1), name)) sh.locals.at(-1)[name] = sh.vars[name];
        set(sh, name, value ?? '');
      }
      return 0;
    },
    read: (sh, args, io) => {
      const raw = args[0] === '-r';
      const names = raw ? args.slice(1) : args;
      if (names.some(name => !/^[A-Za-z_]\w*$/.test(name))) { io.err.write(`${sh.name}: read: invalid option or name\n`); return 2; }
      const end = io.in.text.indexOf('\n', io.in.pos);
      if (io.in.pos >= io.in.text.length) { names.forEach(name => set(sh, name, '')); return 1; }
      let line = io.in.text.slice(io.in.pos, end < 0 ? undefined : end);
      io.in.pos = end < 0 ? io.in.text.length : end + 1;
      if (!raw) line = line.replace(/\\(.)/g, '$1');
      const ifs = get(sh, 'IFS') ?? ' \t\n';
      const list = names.length ? names : ['REPLY'];
      const isBlank = c => ifs.includes(c) && ' \t\n'.includes(c);
      let at = 0;
      let stop = line.length;
      while (at < stop && isBlank(line[at])) at += 1;
      while (stop > at && isBlank(line[stop - 1])) stop -= 1;
      list.forEach((name, n) => {
        if (n === list.length - 1) { set(sh, name, line.slice(at, stop)); return; }
        const from = at;
        while (at < stop && !ifs.includes(line[at])) at += 1;
        set(sh, name, line.slice(from, at));
        while (at < stop && isBlank(line[at])) at += 1;
        if (at < stop && ifs.includes(line[at])) at += 1;
        while (at < stop && isBlank(line[at])) at += 1;
      });
      return end < 0 ? 1 : 0;
    },
  };
  specials.source = specials['.'];

  function dispatch(sh, words, io) {
    spend();
    const [name, ...args] = words;
    if (Object.hasOwn(sh.functions, name)) {
      if (sh.locals.length >= SHELL_LIMITS.depth * 4) throw new LimitFault('depth');
      const kept = sh.args;
      const scope = {};
      sh.args = args;
      sh.locals.push(scope);
      try { return run(sh, sh.functions[name], io); } catch (signal) {
        if (signal instanceof Return) return signal.code;
        throw signal;
      } finally {
        sh.args = kept;
        sh.locals.pop();
        for (const [key, old] of Object.entries(scope)) { if (old) sh.vars[key] = old; else delete sh.vars[key]; }
      }
    }
    if (Object.hasOwn(specials, name)) return specials[name](sh, args, io);
    const found = isBuiltin(name) ? { tool: name } : lookup(sh, name);
    if (!found) {
      io.err.write(ABSENT.has(name) ? `${sh.name}: ${name}: この研修環境では使えません（実際の Linux にはあります）${ABSENT.get(name) && '。' + ABSENT.get(name)}\n` : `${sh.name}: ${name}: command not found\n`);
      return 127;
    }
    if (found.file) return runFile(sh, found.file, args, io);
    // ファイルの一覧をたどる分と、ディスクの使用量を数える分。
    let stored = 0;
    for (const node of state.nodes.values()) stored += node.text?.length ?? 0;
    charge(isBuiltin(name) ? 1000 : 1000 + state.nodes.size * 300 + stored / 5);
    if (found.tool === 'git') return git(context(sh), args, io);
    if (!hasTool(found.tool)) return tools.runNetwork(context(sh), [found.tool, ...args], io);
    return tools[found.tool](context(sh), args, io);
  }

  // 失敗したら set -e で終える。条件の中（calm）では終えない。
  const settle = (sh, code) => { sh.status = code; if (code !== 0 && sh.options.e && sh.calm === 0) throw new Exit(code); return code; };
  const calmly = (sh, action) => { sh.calm += 1; try { return action(); } finally { sh.calm -= 1; } };

  function loop(action) {
    try { action(); return true; } catch (signal) {
      if (!(signal instanceof Loop)) throw signal;
      if (signal.count > 1) throw new Loop(signal.kind, signal.count - 1);
      return signal.kind === 'continue';
    }
  }

  function guarded(sh, io, action) {
    try { return action(); } catch (problem) {
      if (!problem?.shellMessage) throw problem;
      io.err.write(`${sh.name}: ${problem.shellMessage}\n`);
      if (problem.leave) throw new Exit(1, true);
      return 1;
    }
  }

  function run(sh, node, io) {
    spend();
    if (node.k === 'list') { let code = 0; for (const item of node.items) code = run(sh, item, io); return code; }
    if (node.k === 'and' || node.k === 'or') {
      const left = calmly(sh, () => run(sh, node.left, io));
      return (left === 0) === (node.k === 'and') ? run(sh, node.right, io) : left;
    }
    if (node.k === 'pipe') {
      let input = io.in;
      let failed = 0;
      let code = 0;
      const stages = () => node.items.forEach((item, n) => {
        const target = { text: '' };
        const last = n === node.items.length - 1;
        const stage = { in: input, out: last ? io.out : sink(target), err: io.err };
        code = node.items.length === 1 ? run(sh, item, stage) : subshell(sh, inner => run(inner, item, stage));
        if (code !== 0) failed = code;
        input = { text: target.text, pos: 0 };
      });
      if (node.negate) { calmly(sh, stages); return (sh.status = code === 0 ? 1 : 0); }
      stages();
      return settle(sh, sh.options.pipefail ? failed : code);
    }
    if (node.k === 'function') { sh.functions[node.name] = node.body; return (sh.status = 0); }
    if (node.k === 'simple') {
      return settle(sh, guarded(sh, io, () => {
        sh.io = io;
        sh.substituted = 0;
        const words = expand(sh, node.words);
        // コマンドがなければ、左から順に代入する。終了コードは最後の $( ) のもの。
        if (words.length === 0) { node.assigns.forEach(({ name, word }) => set(sh, name, text(sh, word))); const code = sh.substituted; return redirect(sh, node.redirs, io) ? code : 1; }
        const assigned = node.assigns.map(({ name, word }) => [name, text(sh, word)]);
        const target = redirect(sh, node.redirs, io);
        if (!target) return 1;
        if (sh.options.x) io.err.write(`+ ${words.join(' ')}\n`);
        // 「名前=値 コマンド」の変数は、そのコマンドの間だけ有効。
        const kept = assigned.map(([name]) => [name, sh.vars[name]]);
        assigned.forEach(([name, value]) => { sh.vars[name] = { value, exported: true }; });
        try { return guarded(sh, io, () => dispatch(sh, words, target)); } finally {
          for (const [name, old] of kept) { if (old) sh.vars[name] = old; else delete sh.vars[name]; }
        }
      }));
    }
    return guarded(sh, io, () => {
      const target = redirect(sh, node.redirs, io);
      if (!target) return settle(sh, 1);
      if (node.k === 'group') return run(sh, node.body, target);
      if (node.k === 'subshell') return settle(sh, subshell(sh, inner => run(inner, node.body, target)));
      if (node.k === 'if') {
        for (const clause of node.clauses) if (calmly(sh, () => run(sh, clause.test, target)) === 0) return run(sh, clause.body, target);
        return node.otherwise ? run(sh, node.otherwise, target) : (sh.status = 0);
      }
      if (node.k === 'while') {
        let code = 0;
        while ((calmly(sh, () => run(sh, node.test, target)) === 0) !== node.until) if (!loop(() => { code = run(sh, node.body, target); })) break;
        return (sh.status = code);
      }
      if (node.k === 'for') {
        let code = 0;
        for (const value of node.words ? expand(sh, node.words) : [...sh.args]) {
          set(sh, node.name, value);
          if (!loop(() => { code = run(sh, node.body, target); })) break;
        }
        return (sh.status = code);
      }
      const value = text(sh, node.word);
      const clause = node.clauses.find(item => item.patterns.some(pattern => compileGlob(cellsOf(sh, pattern))?.test(value)));
      return clause ? run(sh, clause.body, target) : (sh.status = 0);
    });
  }

  return { newShell, evaluate, script, dispatch, sink, empty };
}
