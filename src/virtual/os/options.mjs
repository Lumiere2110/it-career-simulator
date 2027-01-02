// コマンドの共通部品: オプションの解析、入力の読み取り、エラーの表示。
import { charge, LimitFault, MAX_TEXT } from './budget.mjs';
import { readFile } from '../fs.mjs';
import { messageOf } from './shell.mjs';

// spec は 'nk:' のような文字列（: は値を取る）。long は { lines: 'n' } のような長い名前の対応。
// 戻り値は { opts, rest } または { bad }。opts[x] は true か値の文字列。values[x] は全部の値。
export function options(args, spec, long = {}) {
  const opts = {};
  const values = {};
  const rest = [];
  const takes = flag => spec[spec.indexOf(flag) + 1] === ':';
  const put = (flag, value) => { opts[flag] = value; (values[flag] ??= []).push(value); };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--') { rest.push(...args.slice(i + 1)); break; }
    if (arg.startsWith('--')) {
      const [name, value] = arg.slice(2).split(/=([^]*)/);
      const flag = long[name];
      if (!flag) return { bad: `unrecognized option '${arg}'` };
      if (!takes(flag)) put(flag, true);
      else if (value !== undefined) put(flag, value);
      else if (i + 1 < args.length) put(flag, args[i += 1]);
      else return { bad: `option '${arg}' requires an argument` };
    } else if (arg.length > 1 && arg.startsWith('-')) {
      for (let n = 1; n < arg.length; n += 1) {
        const flag = arg[n];
        if (flag === ':' || !spec.includes(flag)) return { bad: `invalid option -- '${flag}'` };
        if (!takes(flag)) { put(flag, true); continue; }
        if (n + 1 < arg.length) put(flag, arg.slice(n + 1));
        else if (i + 1 < args.length) put(flag, args[i += 1]);
        else return { bad: `option requires an argument -- '${flag}'` };
        break;
      }
    } else rest.push(arg);
  }
  return { opts, values, rest };
}

export const complain = (io, name, message, code = 1) => { io.err.write(`${name}: ${message}\n`); return code; };
export const usage = (io, name, bad, code = 2) => complain(io, name, `${bad}\n'help ${name}' で使い方を確認できます。`, code);

export function takeInput(io) {
  const text = io.in.text.slice(io.in.pos);
  io.in.pos = io.in.text.length;
  return text;
}

// 指定したファイル（なければ標準入力）を順に読む。読めないものは知らせて、残りを続ける。
// 読んだ文字は、並べ替えや要約の計算でも使うので、多めに数える。
export function inputs({ state }, io, name, paths) {
  let code = 0;
  const files = [];
  for (const path of paths.length ? paths : ['-']) {
    if (path === '-') { files.push({ name: '-', text: takeInput(io) }); charge(files.at(-1).text.length * 10); continue; }
    const found = readFile(state, path);
    if (found.code === 'OK') charge((found.node.text?.length ?? 0) * 10);
    if (found.code === 'OK') files.push({ name: path, path: found.path, text: found.node.text, node: found.node });
    else { io.err.write(`${name}: ${path}: ${messageOf(found.code)}\n`); code = 1; }
  }
  return { files, code };
}

export const splitLines = text => { const lines = text.split('\n'); if (lines.at(-1) === '') lines.pop(); return lines; };
export const joinLines = lines => lines.map(line => line + '\n').join('');

const ESCAPES = { n: '\n', t: '\t', r: '\r', '\\': '\\', a: '\x07', b: '\b', f: '\f', v: '\v' };
// \xe3\x81\x82 や \343\201\202 のように続いたバイトは、まとめて UTF-8 として読む。
export const unescape = text => text.replace(/(?:\\(?:0[0-7]{1,3}|[0-7]{1,3}|x[0-9A-Fa-f]{1,2}))+|\\./g, all => /^\\([0-7]|x[0-9A-Fa-f])/.test(all)
  ? new TextDecoder('utf-8', { ignoreBOM: true }).decode(Uint8Array.from([...all.matchAll(/\\(?:x([0-9A-Fa-f]{1,2})|([0-7]+))/g)].map(([, hex, octal]) => parseInt(hex ?? octal, hex ? 16 : 8)))) : ESCAPES[all[1]] ?? all);

// printf の書式。引数が余れば、書式を繰り返す。
export function formatText(format, args, { repeat = true } = {}) {
  let output = '';
  const list = [...args];
  let bad = null;
  do {
    const before = list.length;
    output += format.replace(/%(%|([-+ 0#]*)(\d+|\*)?(?:\.(\d+))?([sdiufgeEcxXob]))/g, (all, whole, flags, width, precision, kind) => {
      if (whole === '%') return '%';
      const size = Number(width === '*' ? list.shift() : width ?? 0);
      const value = list.shift();
      let text;
      if (kind === 's' || kind === 'b' || kind === 'c') {
        text = String(value ?? '');
        if (kind === 'b') text = unescape(text);
        if (kind === 'c') text = [...text][0] ?? '';
        if (precision !== undefined) text = [...text].slice(0, Number(precision)).join('');
      } else {
        const number = Number(value ?? 0);
        if (value !== undefined && value !== '' && !Number.isFinite(number)) bad ??= value;
        const safe = Number.isFinite(number) ? number : Number.parseFloat(value) || 0;
        if ('diu'.includes(kind)) text = String(Math.trunc(safe) + 0);
        else if (kind === 'f') text = safe.toFixed(Math.min(Number(precision ?? 6), 20));
        else if (kind === 'g') text = String(Number(safe.toPrecision(Number(precision ?? 6) || 1)));
        else if ('eE'.includes(kind)) text = safe.toExponential(Number(precision ?? 6)).replace(/e([-+])(\d)$/, 'e$10$2');
        else text = Math.trunc(safe).toString(kind === 'o' ? 8 : 16);
        if (kind === 'X' || kind === 'E') text = text.toUpperCase();
        if (flags.includes('+') && safe >= 0) text = '+' + text;
        else if (flags.includes(' ') && safe >= 0) text = ' ' + text;
      }
      const length = [...text].length;
      if (length >= size) return text;
      if (size > MAX_TEXT) throw new LimitFault('text');
      charge(size);
      const space = ' '.repeat(size - length);
      if (flags.includes('-')) return text + space;
      if (flags.includes('0') && !'sbc'.includes(kind)) return text.replace(/^([-+ ]?)/, '$1' + '0'.repeat(size - length));
      return space + text;
    });
    if (!repeat || list.length === before) break;
  } while (list.length > 0);
  return { text: output, bad };
}
