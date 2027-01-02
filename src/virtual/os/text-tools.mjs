// 文字を扱うコマンド。終了コードと出力は GNU のコマンド（LC_ALL=C.UTF-8）に合わせる。
import { childrenOf, join, resolvePath, writeFile } from '../fs.mjs';
import { matchLines, toLines, unifiedDiff } from '../textdiff.mjs';
import { visible } from './encoding-tools.mjs';
import { complain, formatText, inputs, joinLines, options, splitLines, unescape, usage } from './options.mjs';
import { compile } from './regex.mjs';
import { messageOf } from './shell.mjs';

const isCount = text => /^\d+$/.test(text ?? '');

function cat(ctx, args, io) {
  const { opts, rest, bad } = options(args, 'nbA', { number: 'n', 'number-nonblank': 'b', 'show-all': 'A' });
  if (bad) return usage(io, 'cat', bad, 1);
  const { files, code } = inputs(ctx, io, 'cat', rest);
  let number = 0;
  const joined = files.map(file => file.text).join('');
  const all = opts.A ? visible(joined) : joined;
  const count = line => opts.b && (line === '' || line === '$') ? line : `${String(number += 1).padStart(6)}\t${line}`;
  io.out.write(opts.n || opts.b ? splitLines(all).map(count).join('\n') + (all.endsWith('\n') ? '\n' : '') : all);
  return code;
}

const ends = (name, fromEnd) => (ctx, args, io) => {
  const { opts, rest, bad } = options(args.map((arg, n) => /^-[nc]$/.test(args[n - 1]) ? arg : arg.replace(/^-(\d+)$/, '-n$1')), 'n:c:qf', { lines: 'n', bytes: 'c', quiet: 'q' });
  if (bad) return usage(io, name, bad, 1);
  if (opts.f) return complain(io, name, '-f（追い続ける表示）はこの環境にありません。もう一度実行すると、新しい行まで読めます。');
  const value = opts.c ?? opts.n ?? '10';
  const [, sign, digits] = /^([-+]?)(\d+)$/.exec(value) ?? [];
  if (!digits) return complain(io, name, `invalid number of ${opts.c ? 'bytes' : 'lines'}: '${value}'`);
  const count = Number(digits);
  const { files, code } = inputs(ctx, io, name, rest);
  files.forEach((file, n) => {
    if (files.length > 1 && !opts.q) io.out.write(`${n ? '\n' : ''}==> ${file.name === '-' ? 'standard input' : file.name} <==\n`);
    const items = opts.c ? [...file.text] : file.text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
    const from = fromEnd ? (sign === '+' ? Math.max(0, count - 1) : Math.max(0, items.length - count)) : 0;
    const to = fromEnd ? items.length : sign === '-' ? Math.max(0, items.length - count) : count;
    io.out.write(items.slice(from, to).join(''));
  });
  return code;
};

function grep(ctx, args, io) {
  const { state } = ctx;
  const { opts, values, rest, bad } = options(args, 'EFGivncrRlLqhHowxe:m:sA:B:C:', {
    'extended-regexp': 'E', 'fixed-strings': 'F', 'ignore-case': 'i', 'invert-match': 'v', 'line-number': 'n', count: 'c', recursive: 'r',
    'files-with-matches': 'l', quiet: 'q', 'only-matching': 'o', 'word-regexp': 'w', 'line-regexp': 'x', regexp: 'e',
  });
  if (bad) return usage(io, 'grep', bad);
  const sources = (values.e ?? (rest.length ? [rest.shift()] : [])).flatMap(text => text.split('\n'));
  if (!sources.length) return usage(io, 'grep', '検索する文字がありません');
  const regexes = sources.map(source => {
    let text = opts.F ? source.replace(/[.*[\]^$\\]/g, '\\$&') : source;
    const extended = Boolean(opts.E) && !opts.F;
    const [open, close] = extended ? ['(', ')'] : ['\\(', '\\)'];
    if (opts.w) text = `\\b${open}${text}${close}\\b`;
    if (opts.x) text = `^${open}${text}${close}$`;
    const regex = compile(text, { extended, ignoreCase: Boolean(opts.i) });
    if (!opts.w || !regex) return regex;
    // 記号だけの検索では \b が働かないので、前後が単語の文字でないことも調べる。
    const plain = compile(opts.F ? source.replace(/[.*[\]^$\\]/g, '\\$&') : source, { extended, ignoreCase: Boolean(opts.i) });
    const isWord = char => char !== undefined && /\w/.test(char);
    const exec = (line, at = 0) => {
      const hits = [regex.exec(line, at)];
      const chars = [...line];
      for (let from = at, found; (found = plain.exec(line, from)); from = found.index + 1) {
        if (!isWord(chars[found.index - 1]) && !isWord(chars[found.end])) { hits.push(found); break; }
      }
      return hits.filter(Boolean).sort((a, b) => a.index - b.index || b.end - a.end)[0] ?? null;
    };
    return { exec, test: line => exec(line) !== null };
  });
  if (regexes.includes(null)) return complain(io, 'grep', '正規表現の書き方に誤りがあるか、対応していない書き方です', 2);

  const deep = opts.r || opts.R;
  let code = 1;
  let trouble = false;
  const files = [];
  if (deep) {
    const walk = (input, path) => {
      const node = state.nodes.get(path);
      if (node.type === 'file') files.push(input);
      else if (node.type === 'directory') for (const name of childrenOf(state, path)) walk(input.replace(/\/$/, '') + '/' + name, join(path, name));
    };
    for (const input of rest.length ? rest : ['.']) {
      const found = resolvePath(state, input);
      if (!found.node) { io.err.write(`grep: ${input}: ${messageOf(found.code === 'OK' ? 'NOT_FOUND' : found.code)}\n`); trouble = true; } else walk(input, found.path);
    }
    if (!rest.length) files.forEach((file, n) => { files[n] = file.slice(2); });
  }
  if (deep && files.length === 0) return trouble ? 2 : 1;
  const read = inputs(ctx, opts.s ? { ...io, err: { write() {} } } : io, 'grep', deep ? files : rest);
  if (read.code) trouble = true;
  const label = opts.H || (!opts.h && (deep || rest.length > 1));
  const [before, after] = [Number(opts.B ?? opts.C ?? 0), Number(opts.A ?? opts.C ?? 0)];
  let gap = false;
  for (const { name, text } of read.files) {
    const shown = name === '-' ? '(standard input)' : name;
    const prefix = label ? shown : null;
    const lines = splitLines(text);
    const hits = [];
    for (let n = 0; n < lines.length && hits.length < Number(opts.m ?? Infinity); n += 1) if (regexes.some(regex => regex.test(lines[n])) !== Boolean(opts.v)) hits.push(n);
    if (hits.length) code = 0;
    if (opts.q) { if (hits.length) return 0; continue; }
    if (opts.l || opts.L) { if (Boolean(hits.length) === Boolean(opts.l)) io.out.write(shown + '\n'); continue; }
    if (opts.c) { io.out.write((prefix === null ? '' : prefix + ':') + hits.length + '\n'); continue; }
    const print = (n, mark, body) => io.out.write([prefix, opts.n ? n + 1 : null].filter(item => item !== null).map(item => item + mark).join('') + body + '\n');
    let last = -1;
    for (const n of hits) {
      if (opts.o) {
        for (let at = 0; !opts.v;) {
          const found = regexes.map(regex => regex.exec(lines[n], at)).filter(Boolean).sort((a, b) => a.index - b.index || b.end - a.end)[0];
          if (!found) break;
          if (found.groups[0] !== '') print(n, ':', found.groups[0]);
          at = Math.max(found.end, found.index + 1);
        }
        continue;
      }
      const from = Math.max(last + 1, n - before);
      if ((before || after) && gap && from > last + 1) io.out.write('--\n');
      else if ((before || after) && gap && last === -1) io.out.write('--\n');
      for (let k = from; k < n; k += 1) print(k, '-', lines[k]);
      if (n > last) print(n, ':', lines[n]);
      last = n;
      gap = true;
      const next = hits.find(item => item > n) ?? Infinity;
      for (let k = n + 1; k <= Math.min(n + after, lines.length - 1) && k < next; k += 1) { print(k, '-', lines[k]); last = k; }
    }
  }
  return trouble ? 2 : code;
}

const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const numberOf = text => Number.parseFloat(/^\s*-?\d*\.?\d*/.exec(text)[0]) || 0;
const UNITS = { K: 1, M: 2, G: 3, T: 4 };
const humanOf = text => { const [, digits, unit] = /^\s*(-?\d*\.?\d+)([KMGT])?/.exec(text) ?? []; return digits === undefined ? [0, 0] : [UNITS[unit] ?? 0, Number(digits)]; };

function sort(ctx, args, io) {
  const { opts, values, rest, bad } = options(args, 'rnufhbszk:t:o:', { 'zero-terminated': 'z', reverse: 'r', 'numeric-sort': 'n', unique: 'u', 'human-numeric-sort': 'h', key: 'k', 'field-separator': 't', output: 'o', stable: 's' });
  if (bad) return usage(io, 'sort', bad);
  if (opts.t !== undefined && [...opts.t].length !== 1) return complain(io, 'sort', `multi-character tab '${opts.t}'`, 2);
  const keys = [];
  for (const source of values.k ?? []) {
    const [, from, fromChar, a, to, b] = /^(\d+)(?:\.(\d+))?([bfnrh]*)(?:,(\d+)([bfnrh]*))?$/.exec(source) ?? [];
    if (!from || Number(from) === 0) return complain(io, 'sort', `invalid key: '${source}'`, 2);
    keys.push({ from: Number(from), fromChar: Number(fromChar ?? 1), to: to ? Number(to) : Infinity, flags: a + (b ?? '') });
  }
  const { files, code } = inputs(ctx, io, 'sort', rest);
  if (code) return 2;
  const pick = (line, { from, fromChar, to }, flags) => {
    const fields = opts.t ? line.split(opts.t) : line.match(/\s*\S+|\s+$/g) ?? [];
    const field = fields.slice(from - 1, to).join(opts.t ?? '');
    return (flags.includes('b') ? field.trimStart() : field).slice(fromChar - 1);
  };
  const compareBy = flags => (a, b) => {
    if (flags.includes('h')) { const [x, y] = [humanOf(a), humanOf(b)]; return x[0] - y[0] || x[1] - y[1]; }
    if (flags.includes('n')) return numberOf(a) - numberOf(b);
    const [x, y] = flags.includes('b') ? [a.trimStart(), b.trimStart()] : [a, b];
    return flags.includes('f') ? byText(x.toUpperCase(), y.toUpperCase()) : byText(x, y);
  };
  const global = ['n', 'f', 'h', 'b', 'r'].filter(flag => opts[flag]).join('');
  const main = (a, b) => {
    for (const key of keys) {
      const flags = key.flags || global;
      const order = compareBy(flags)(pick(a, key, flags), pick(b, key, flags));
      if (order) return flags.includes('r') ? -order : order;
    }
    const order = keys.length ? 0 : compareBy(global)(a, b);
    return opts.r ? -order : order;
  };
  const split = opts.z ? source => source.replace(/\0$/, '').split('\0').filter((item, n, all) => all.length > 1 || item) : splitLines;
  const joined = list => opts.z ? list.map(item => item + '\0').join('') : joinLines(list);
  let lines = files.flatMap(file => split(file.text));
  lines.sort((a, b) => main(a, b) || (opts.u || opts.s ? 0 : opts.r ? byText(b, a) : byText(a, b)));
  if (opts.u) lines = lines.filter((line, n) => n === 0 || main(lines[n - 1], line) !== 0);
  if (!opts.o) { io.out.write(joined(lines)); return 0; }
  const saved = writeFile(ctx.state, opts.o, joined(lines));
  return saved.code === 'OK' ? 0 : complain(io, 'sort', `${opts.o}: ${messageOf(saved.code)}`, 2);
}

function uniq(ctx, args, io) {
  const { opts, rest, bad } = options(args, 'cdui', { count: 'c', repeated: 'd', unique: 'u', 'ignore-case': 'i' });
  if (bad || rest.length > 1) return usage(io, 'uniq', bad ?? '入力のファイルは1つだけです', 1);
  const { files, code } = inputs(ctx, io, 'uniq', rest);
  if (code) return code;
  const groups = [];
  const key = line => opts.i ? line.toLowerCase() : line;
  for (const line of splitLines(files[0].text)) {
    if (groups.length && key(groups.at(-1).line) === key(line)) groups.at(-1).count += 1;
    else groups.push({ line, count: 1 });
  }
  io.out.write(joinLines(groups.filter(({ count }) => (!opts.d || count > 1) && (!opts.u || count === 1))
    .map(({ line, count }) => opts.c ? `${String(count).padStart(7)} ${line}` : line)));
  return 0;
}

function wc(ctx, args, io) {
  const { opts, rest, bad } = options(args, 'lwmc', { lines: 'l', words: 'w', chars: 'm', bytes: 'c' });
  if (bad) return usage(io, 'wc', bad, 1);
  const { files, code } = inputs(ctx, io, 'wc', rest);
  const shown = Object.keys(opts).length ? [...'lwmc'].filter(flag => opts[flag]) : ['l', 'w', 'c'];
  const rows = files.map(({ name, text }) => ({
    name: rest.length ? name : '', l: text.split('\n').length - 1, w: text.split(/\s+/).filter(Boolean).length, m: [...text].length, c: new TextEncoder().encode(text).length,
  }));
  if (rest.length > 1) rows.push(rows.reduce((sum, row) => ({ name: 'total', l: sum.l + row.l, w: sum.w + row.w, m: sum.m + row.m, c: sum.c + row.c }), { l: 0, w: 0, m: 0, c: 0 }));
  const width = shown.length === 1 && rows.length === 1 ? 1 : rest.length ? Math.max(...rows.flatMap(row => String(row.c).length)) : 7;
  io.out.write(joinLines(rows.map(row => shown.map(flag => String(row[flag]).padStart(width)).join(' ') + (row.name ? ' ' + row.name : ''))));
  return code;
}

const ranges = source => source.split(',').map(part => {
  const [, from, dash, to] = /^(\d*)(-?)(\d*)$/.exec(part) ?? [];
  if (from === undefined || (from === '' && to === '') || from === '0' || (!dash && to)) return null;
  return [from === '' ? 1 : Number(from), dash ? (to === '' ? Infinity : Number(to)) : Number(from)];
});

function cut(ctx, args, io) {
  const { opts, rest, bad } = options(args, 'd:f:c:b:s', { delimiter: 'd', fields: 'f', characters: 'c', 'only-delimited': 's' });
  const source = opts?.f ?? opts?.c ?? opts?.b;
  if (bad || source === undefined) return usage(io, 'cut', bad ?? '-f か -c で、取り出す範囲を指定してください', 1);
  const wanted = ranges(source);
  if (wanted.includes(null)) return complain(io, 'cut', `invalid field range '${source}'`);
  const delimiter = opts.d ?? '\t';
  if ([...delimiter].length !== 1) return complain(io, 'cut', 'the delimiter must be a single character');
  const inside = n => wanted.some(([from, to]) => n >= from && n <= to);
  const { files, code } = inputs(ctx, io, 'cut', rest);
  for (const line of files.flatMap(file => splitLines(file.text))) {
    if (!opts.f) io.out.write([...line].filter((_, n) => inside(n + 1)).join('') + '\n');
    else if (line.includes(delimiter)) io.out.write(line.split(delimiter).filter((_, n) => inside(n + 1)).join(delimiter) + '\n');
    else if (!opts.s) io.out.write(line + '\n');
  }
  return code;
}

const SETS = { upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', lower: 'abcdefghijklmnopqrstuvwxyz', digit: '0123456789', space: ' \t\n\r\f\v', punct: '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~' };
SETS.alpha = SETS.upper + SETS.lower;
SETS.alnum = SETS.digit + SETS.alpha;
const expandSet = source => unescape(source).replace(/\[:(\w+):\]/g, (all, name) => SETS[name] ?? all)
  .replace(/(.)-(.)/gs, (all, from, to) => { const [a, b] = [from.codePointAt(0), to.codePointAt(0)]; return a <= b && b - a < 300 ? String.fromCodePoint(...Array.from({ length: b - a + 1 }, (_, n) => a + n)) : all; });

function tr(ctx, args, io) {
  const { opts, rest, bad } = options(args, 'dsc', { delete: 'd', 'squeeze-repeats': 's', complement: 'c' });
  const needed = opts?.d && !opts.s ? 1 : opts?.s && rest?.length === 1 ? 1 : 2;
  if (bad || rest.length !== needed) return usage(io, 'tr', bad ?? '置き換える文字の組を指定してください', 1);
  const from = [...expandSet(rest[0])];
  const to = rest[1] === undefined ? [] : [...expandSet(rest[1])];
  const hit = char => from.includes(char) !== Boolean(opts.c);
  let output = '';
  let last = null;
  const squeezed = opts.s ? (rest[1] === undefined ? hit : char => to.includes(char)) : () => false;
  for (const char of inputs(ctx, io, 'tr', []).files[0].text) {
    if (opts.d && hit(char)) continue;
    const next = !opts.d && to.length && hit(char) ? (opts.c ? to.at(-1) : to[Math.min(from.lastIndexOf(char), to.length - 1)]) : char;
    if (next === last && squeezed(next)) continue;
    output += next;
    last = next;
  }
  io.out.write(output);
  return 0;
}

function tee(ctx, args, io) {
  const { opts, rest, bad } = options(args, 'a', { append: 'a' });
  if (bad) return usage(io, 'tee', bad, 1);
  const { text } = inputs(ctx, io, 'tee', []).files[0];
  io.out.write(text);
  let code = 0;
  for (const path of rest) {
    const done = path === '/dev/null' ? { code: 'OK' } : writeFile(ctx.state, path, text, { append: Boolean(opts.a) });
    if (done.code !== 'OK') code = complain(io, 'tee', `${path}: ${messageOf(done.code)}`);
  }
  return code;
}

const spanOf = (from, count) => count === 0 ? String(from) : count === 1 ? String(from + 1) : `${from + 1},${from + count}`;
// 変わった範囲を { a, b, del, add } で返す。a・b は 0 から数えた位置。
function hunks(before, after) {
  const pairs = [...matchLines(before, after), [before.length, after.length]];
  const result = [];
  let [i, j] = [0, 0];
  for (const [x, y] of pairs) {
    if (x > i || y > j) result.push({ a: i, b: j, del: x - i, add: y - j });
    [i, j] = [x + 1, y + 1];
  }
  return result;
}

function diff(ctx, args, io) {
  const { state } = ctx;
  const { opts, rest, bad } = options(args, 'uqrNBbw', { unified: 'u', brief: 'q', recursive: 'r', 'new-file': 'N' });
  if (bad || rest.length !== 2) return usage(io, 'diff', bad ?? '比べるファイルを2つ指定してください');
  let code = 0;
  const compareFiles = (left, right, header) => {
    const read = inputs(ctx, io, 'diff', [left, right]);
    if (read.code) { code = 2; return; }
    const [a, b] = read.files.map(file => file.text);
    const clean = text => opts.w ? text.replace(/[ \t]+/g, '') : opts.b ? text.replace(/[ \t]+/g, ' ').replace(/ $/gm, '') : text;
    if (clean(a) === clean(b)) return;
    code = Math.max(code, 1);
    if (opts.q) { io.out.write(`Files ${left} and ${right} differ\n`); return; }
    if (header) io.out.write(`diff ${args.filter(arg => arg.startsWith('-')).join(' ')} ${left} ${right}\n`);
    if (opts.u) { io.out.write(unifiedDiff('', a, b).replace(/^--- .*\n\+\+\+ .*\n/m, `--- ${left}\n+++ ${right}\n`).replace(/^diff .*\n/, '')); return; }
    const [x, y] = [toLines(a), toLines(b)];
    const missing = (text, line, lines) => line === lines.length && !text.endsWith('\n') ? '\\ No newline at end of file\n' : '';
    for (const { a: from, b: to, del, add } of hunks(x, y)) {
      io.out.write(`${spanOf(from, del)}${del === 0 ? 'a' : add === 0 ? 'd' : 'c'}${spanOf(to, add)}\n`);
      io.out.write(x.slice(from, from + del).map(line => `< ${line.replace(/\n$/, '')}\n`).join('') + (del ? missing(a, from + del, x) : ''));
      if (del && add) io.out.write('---\n');
      io.out.write(y.slice(to, to + add).map(line => `> ${line.replace(/\n$/, '')}\n`).join('') + (add ? missing(b, to + add, y) : ''));
    }
  };
  const walk = (left, right, top) => {
    const [a, b] = [left, right].map(path => path === '-' ? { code: 'OK', node: { type: 'file' } } : resolvePath(state, path));
    for (const [path, found] of [[left, a], [right, b]]) if (!found.node) { code = complain(io, 'diff', `${path}: ${messageOf(found.code === 'OK' ? 'NOT_FOUND' : found.code)}`, 2); return; }
    if (a.node.type === 'directory' && b.node.type === 'directory') {
      const names = [...new Set([...childrenOf(state, a.path), ...childrenOf(state, b.path)])].sort();
      for (const name of names) {
        const only = [[left, a], [right, b]].find(([, found]) => !state.nodes.has(join(found.path, name)));
        if (only) { io.out.write(`Only in ${only[0] === left ? right : left}: ${name}\n`); code = Math.max(code, 1); continue; }
        const both = state.nodes.get(join(a.path, name)).type === 'directory' && state.nodes.get(join(b.path, name)).type === 'directory';
        if (both && !opts.r) { io.out.write(`Common subdirectories: ${left}/${name} and ${right}/${name}\n`); continue; }
        walk(`${left}/${name}`, `${right}/${name}`, false);
      }
      return;
    }
    const base = path => path.slice(path.lastIndexOf('/') + 1);
    if (a.node.type === 'directory') compareFiles(`${left}/${base(right)}`, right, false);
    else if (b.node.type === 'directory') compareFiles(left, `${right}/${base(left)}`, false);
    else compareFiles(left, right, !top);
  };
  walk(rest[0], rest[1], true);
  return code;
}

function cmp(ctx, args, io) {
  const { opts, rest, bad } = options(args, 's', { silent: 's', quiet: 's' });
  if (bad || rest.length !== 2) return usage(io, 'cmp', bad ?? '比べるファイルを2つ指定してください');
  const { files, code } = inputs(ctx, io, 'cmp', rest);
  if (code) return 2;
  const [a, b] = files.map(file => file.text);
  if (a === b) return 0;
  if (!opts.s) {
    let at = 0;
    while (at < a.length && a[at] === b[at]) at += 1;
    if (at === a.length || at === b.length) io.err.write(`cmp: EOF on ${at === a.length ? rest[0] : rest[1]} after byte ${at}\n`);
    else io.out.write(`${rest[0]} ${rest[1]} differ: byte ${at + 1}, line ${a.slice(0, at).split('\n').length}\n`);
  }
  return 1;
}

function echo(ctx, args, io) {
  let [bare, escape] = [false, false];
  const rest = [...args];
  while (/^-[neE]+$/.test(rest[0] ?? '')) { const flag = rest.shift(); if (flag.includes('n')) bare = true; if (flag.includes('e')) escape = true; }
  const text = rest.join(' ');
  io.out.write((escape ? unescape(text) : text) + (bare ? '' : '\n'));
  return 0;
}
echo.builtin = true;

function printf(ctx, [format, ...args], io) {
  if (format === undefined) return usage(io, 'printf', '書式がありません');
  const { text, bad } = formatText(unescape(format), args);
  io.out.write(text);
  return bad === null ? 0 : complain(io, 'printf', `${bad}: invalid number`);
}
printf.builtin = true;

function seq(ctx, args, io) {
  const { opts, rest, bad } = options(args.map(arg => /^-\d/.test(arg) ? '\0' + arg : arg), 'ws:', {});
  const numbers = (rest ?? []).map(arg => Number(arg.replace('\0', '')));
  if (bad || !numbers.length || numbers.length > 3 || !numbers.every(Number.isSafeInteger)) return usage(io, 'seq', bad ?? '整数を1〜3個指定してください', 1);
  const [first, step, last] = numbers.length === 1 ? [1, 1, numbers[0]] : numbers.length === 2 ? [numbers[0], 1, numbers[1]] : numbers;
  if (step === 0) return complain(io, 'seq', 'invalid Zero increment value');
  const list = [];
  for (let n = first; step > 0 ? n <= last : n >= last; n += step) if (list.push(String(n)) > 10_000) return complain(io, 'seq', '数が多すぎます');
  const width = Math.max(0, ...list.map(item => item.length));
  if (list.length) io.out.write(list.map(item => opts.w ? item.padStart(width, '0') : item).join(opts.s ?? '\n') + '\n');
  return 0;
}

const basename = (ctx, args, io) => {
  if (!args.length || args.length > 2) return usage(io, 'basename', 'パスを1つ指定してください', 1);
  const name = args[0].replace(/(.)\/+$/, '$1').replace(/^.*\/(?=.)/, '');
  io.out.write((args[1] && name !== args[1] && name.endsWith(args[1]) ? name.slice(0, -args[1].length) : name) + '\n');
  return 0;
};
const dirname = (ctx, args, io) => {
  if (!args.length) return usage(io, 'dirname', 'パスを指定してください', 1);
  for (const arg of args) { const path = arg.replace(/(.)\/+$/, '$1'); const at = path.lastIndexOf('/'); io.out.write((at < 0 ? '.' : path.slice(0, at).replace(/\/+$/, '') || '/') + '\n'); }
  return 0;
};

// 入力の語を、コマンドの引数にして動かす。
function xargs(ctx, args, io) {
  let replace = null;
  let size = Infinity;
  let quiet = false;
  let zero = false; // find -print0 と組で使う
  const rest = [...args];
  while (rest[0]?.startsWith('-')) {
    const flag = rest.shift();
    if (flag === '-I') replace = rest.shift();
    else if (/^-I./.test(flag)) replace = flag.slice(2);
    else if (/^-n\d+$/.test(flag)) size = Number(flag.slice(2));
    else if (flag === '-n' && isCount(rest[0])) size = Number(rest.shift());
    else if (flag === '-r') quiet = true;
    else if (flag === '-0') zero = true;
    else return usage(io, 'xargs', `invalid option -- '${flag.slice(1)}'`, 1);
  }
  const text = inputs(ctx, io, 'xargs', []).files[0].text;
  const words = zero ? text.split('\0').filter(Boolean) : replace ? splitLines(text).map(line => line.trim()).filter(Boolean)
    : [...text.matchAll(/(?:[^\s"']+|"[^"\n]*"|'[^'\n]*')+/g)].map(([word]) => word.replace(/"([^"]*)"|'([^']*)'/g, '$1$2'));
  const command = rest.length ? rest : ['echo'];
  if (!words.length && (quiet || replace)) return 0;
  const groups = replace ? words.map(word => command.map(part => part.replaceAll(replace, word)))
    : Array.from({ length: Math.max(1, Math.ceil(words.length / size)) }, (_, n) => [...command, ...words.slice(n * size, size === Infinity ? undefined : (n + 1) * size)]);
  let code = 0;
  for (const group of groups) if (ctx.invoke(group, { ...io, in: { text: '', pos: 0 } }) !== 0) code = 123;
  return code;
}

export const textTools = {
  cat, head: ends('head', false), tail: ends('tail', true), grep, sort, uniq, wc, cut, tr, tee, diff, cmp, echo, printf, seq, basename, dirname, xargs,
};
