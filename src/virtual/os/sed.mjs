// sed の部分集合。命令 s y d p q a i c = n と { }、範囲、! に対応する。保持領域（h g x）と分岐（b t）はない。
import { charge } from './budget.mjs';
import { resolvePath, writeFile } from '../fs.mjs';
import { complain, inputs, options, usage } from './options.mjs';
import { compile, replaceAll } from './regex.mjs';
import { messageOf } from './shell.mjs';

const STEPS = 100_000;

function parse(source, extended) {
  let i = 0;
  const bad = reason => { throw new Error(reason); };
  const blank = () => { while (/[ \t]/.test(source[i] ?? '')) i += 1; };
  // 区切り文字までを読む。\ で区切り文字そのものを書ける。
  const until = stop => {
    let text = '';
    for (; source[i] !== stop; i += 1) {
      if (i >= source.length) bad(`unterminated command (missing '${stop}')`);
      if (source[i] === '\\' && source[i + 1] === stop) { text += stop; i += 1; }
      else if (source[i] === '\\') { text += source[i] + (source[i + 1] ?? ''); i += 1; }
      else if (source[i] === '[' && stop !== '[') {
        // [ ] の中の区切り文字は、そのまま文字として扱う。
        const end = source.indexOf(']', i + 2);
        if (end > 0 && !source.slice(i, end).includes('\n') && source.slice(i, end).includes(stop)) { text += source.slice(i, end + 1); i = end; } else text += '[';
      } else text += source[i];
    }
    i += 1;
    return text;
  };
  // 改行コードを直す命令（s/\r$//）で使う。\r は sed では CR、grep ではただの r。
  const pattern = (text, ignoreCase) => compile(text.replace(/\\([^])/g, (all, char) => char === 'r' ? '\r' : all), { extended, ignoreCase }) ?? bad('正規表現の書き方に誤りがあるか、対応していない書き方です');
  const address = () => {
    const number = /^\d+/.exec(source.slice(i));
    if (number) { i += number[0].length; if (source[i] === '~') { const step = /^~(\d+)/.exec(source.slice(i)); i += step[0].length; return { first: Number(number[0]), step: Number(step[1]) }; } return { line: Number(number[0]) }; }
    if (source[i] === '$') { i += 1; return { last: true }; }
    if (source[i] !== '/') return null;
    i += 1;
    const text = until('/');
    const fold = source[i] === 'I';
    if (fold) i += 1;
    return { regex: pattern(text, fold) };
  };

  function block(nested) {
    const list = [];
    for (;;) {
      while (/[\s;]/.test(source[i] ?? '')) i += 1;
      if (i >= source.length) { if (nested) bad("unmatched `{'"); return list; }
      if (source[i] === '}') { if (!nested) bad("unexpected `}'"); i += 1; return list; }
      if (source[i] === '#') { while (i < source.length && source[i] !== '\n') i += 1; continue; }
      const command = { from: address(), to: null, active: false };
      blank();
      if (command.from && source[i] === ',') { i += 1; blank(); command.to = address() ?? bad("unexpected `,'"); blank(); }
      if (source[i] === '!') { command.not = true; i += 1; blank(); }
      const name = source[i];
      i += 1;
      command.name = name;
      if (name === '{') command.block = block(true);
      else if (name === 's') {
        const stop = source[i];
        i += 1;
        const text = until(stop);
        command.replacement = until(stop);
        const flags = /^[gpiI0-9]*/.exec(source.slice(i))[0];
        i += flags.length;
        command.regex = pattern(text, /i/i.test(flags));
        command.all = flags.includes('g');
        command.first = Number(/\d+/.exec(flags)?.[0] ?? 1);
        command.print = flags.includes('p');
      } else if (name === 'y') {
        const stop = source[i];
        i += 1;
        const [a, b] = [[...until(stop)], [...until(stop)]];
        if (a.length !== b.length) bad("strings for `y' command are different lengths");
        command.map = new Map(a.map((char, n) => [char, b[n]]));
      } else if (name === 'a' || name === 'i' || name === 'c') {
        blank();
        if (source[i] === '\\') { i += 1; if (source[i] === '\n') i += 1; else blank(); }
        const end = source.indexOf('\n', i);
        command.text = source.slice(i, end < 0 ? undefined : end).replace(/\\(.)/g, '$1');
        i = end < 0 ? source.length : end;
      } else if (!name || !'dpq=n'.includes(name)) bad(`unknown command: \`${name ?? ''}'`);
      blank();
      if (i < source.length && !/[;\n}#]/.test(source[i])) bad('extra characters after command');
      list.push(command);
    }
  }
  return block(false);
}

const fill = (template, groups) => template.replace(/\\(.)|&/gs, (all, c) => all === '&' ? groups[0] : /\d/.test(c) ? groups[Number(c)] ?? '' : c === 'n' ? '\n' : c === 't' ? '\t' : c === 'r' ? '\r' : c);

export function runSed(program, text, { quiet = false, budget = { steps: 0 } } = {}) {
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  let output = '';
  // 改行のない最後の行は、続けて何かを出力するときだけ改行を補う。
  let open = false;
  const write = (body, ended = true) => { output += (open ? '\n' : '') + body + (ended ? '\n' : ''); open = !ended; };
  const reset = list => list.forEach(command => { command.active = false; if (command.block) reset(command.block); });
  reset(program);
  let at = 0;
  let quit = false;
  for (; at < lines.length && !quit; at += 1) {
    let ended = lines[at].endsWith('\n');
    let space = ended ? lines[at].slice(0, -1) : lines[at];
    let deleted = false;
    const appended = [];
    const hits = address => address.last ? at === lines.length - 1 : address.line !== undefined ? at + 1 === address.line
      : address.step !== undefined ? at + 1 >= address.first && (address.step === 0 ? at + 1 === address.first : (at + 1 - address.first) % address.step === 0) : address.regex.test(space);
    const selected = command => {
      if (!command.from) return true;
      if (!command.to) return hits(command.from);
      if (command.active) { if (command.to.line !== undefined ? at + 1 >= command.to.line : hits(command.to)) command.active = false; return command.to.line === undefined || at + 1 <= command.to.line; }
      if (!hits(command.from)) return false;
      command.active = command.to.line === undefined ? !(command.to.last && at === lines.length - 1) : command.to.line > at + 1;
      return true;
    };
    const run = list => {
      for (const command of list) {
        if ((budget.steps += 1) > STEPS) throw new Error('処理の量が多すぎます');
        charge(50 + space.length);
        if (selected(command) === Boolean(command.not)) continue;
        const { name } = command;
        if (name === '{') { if (run(command.block) === false) return false; }
        else if (name === 's') {
          const done = replaceAll(command.regex, space, match => fill(command.replacement, match.groups), { first: command.first, all: command.all });
          space = done.text;
          if (done.count && command.print) write(space, ended);
        } else if (name === 'y') space = [...space].map(char => command.map.get(char) ?? char).join('');
        else if (name === 'd') { deleted = true; return false; }
        else if (name === 'p') write(space, ended);
        else if (name === '=') write(String(at + 1));
        else if (name === 'q') { quit = true; return false; }
        else if (name === 'a') appended.push(command.text);
        else if (name === 'i') write(command.text);
        else if (name === 'c') { if (!command.to || command.not || !command.active) write(command.text); deleted = true; return false; }
        else if (name === 'n') {
          if (at + 1 >= lines.length) { quit = true; return false; }
          if (!quiet) write(space, ended);
          appended.splice(0).forEach(item => write(item));
          at += 1;
          ended = lines[at].endsWith('\n');
          space = ended ? lines[at].slice(0, -1) : lines[at];
        }
      }
      return true;
    };
    run(program);
    if (!deleted && !quiet) write(space, ended);
    appended.forEach(item => write(item));
  }
  return output;
}

export function sed(ctx, args, io) {
  const list = [...args];
  let suffix = '';
  const edit = list.findIndex(arg => /^-i./.test(arg));
  if (edit >= 0) { suffix = list[edit].slice(2); list[edit] = '-i'; }
  const { opts, values, rest, bad } = options(list, 'nEre:isf:', { quiet: 'n', expression: 'e', 'regexp-extended': 'E', 'in-place': 'i', file: 'f' });
  if (bad) return usage(io, 'sed', bad, 1);
  const sources = [...(values.e ?? [])];
  if (opts.f) { const read = inputs(ctx, io, 'sed', [opts.f]); if (read.code) return 1; sources.push(read.files[0].text); }
  if (!sources.length) { if (!rest.length) return usage(io, 'sed', '編集の命令がありません', 1); sources.push(rest.shift()); }
  let program;
  try { program = parse(sources.join('\n'), Boolean(opts.E || opts.r)); } catch (error) { return complain(io, 'sed', `-e expression #1: ${error.message}`); }
  const { files, code } = inputs(ctx, io, 'sed', rest);
  try {
    if (!opts.i) {
      const joined = opts.s ? null : files.map((file, n) => n < files.length - 1 && file.text && !file.text.endsWith('\n') ? file.text + '\n' : file.text).join('');
      io.out.write(joined === null ? files.map(file => runSed(program, file.text, { quiet: opts.n, budget: ctx.budget })).join('') : runSed(program, joined, { quiet: opts.n }));
      return code ? 2 : 0;
    }
    if (!rest.length) return complain(io, 'sed', 'no input files', 4);
    for (const file of files) {
      const next = runSed(program, file.text, { quiet: opts.n });
      // 実物は新しいファイルに置き換えるため、フォルダーの書き込み権限が要る。
      if (suffix) { const kept = writeFile(ctx.state, file.name + suffix, file.text); if (kept.code !== 'OK') return complain(io, 'sed', `couldn't open file ${file.name}${suffix}: ${messageOf(kept.code)}`, 4); }
      const parent = resolvePath(ctx.state, file.name.includes('/') ? file.name.replace(/[^/]*$/, '.') : '.');
      const probe = writeFile(ctx.state, file.name, next);
      if (parent.code !== 'OK' || probe.code !== 'OK') return complain(io, 'sed', `couldn't open temporary file: ${messageOf(probe.code)}`, 4);
    }
    return code ? 2 : 0;
  } catch (error) { if (error.message.startsWith('処理')) return complain(io, 'sed', error.message); throw error; }
}
