// grep・sed・awk 用の正規表現。JavaScript の正規表現に渡すと、入力次第で照合が終わらなくなるため、
// 状態を並べて進める方式（Pike VM）で照合する。かかる時間は「式の長さ × 文字数」に比例する。
// 基本（BRE）と拡張（ERE）の両方を扱う。後方参照（照合側の \1）には対応しない。

import { charge, MAX_TEXT, sized } from './budget.mjs';

const MAX_PROGRAM = 2000;
const CLASSES = {
  alpha: c => /\p{L}/u.test(c), digit: c => c >= '0' && c <= '9', alnum: c => /[\p{L}0-9]/u.test(c),
  upper: c => /\p{Lu}/u.test(c), lower: c => /\p{Ll}/u.test(c), space: c => /\s/.test(c), blank: c => c === ' ' || c === '\t',
  punct: c => /[!-/:-@[-`{-~]/.test(c), xdigit: c => /[0-9A-Fa-f]/.test(c), cntrl: c => /\p{Cc}/u.test(c),
  print: c => !/\p{Cc}/u.test(c), graph: c => !/[\p{Cc}\s]/u.test(c),
};
const isWord = c => c !== undefined && /[\p{L}\p{N}_]/u.test(c);

// 構文木: { k: 'char', test } | { k: 'cat', items } | { k: 'alt', items } | { k: 'rep', item, min, max } | { k: 'group', item, n } | { k: 'at', test }
function parse(source, { extended, ignoreCase }) {
  const chars = [...source];
  let i = 0;
  let groups = 0;
  const fold = c => c.toLowerCase();
  const literal = c => ({ k: 'char', test: ignoreCase ? x => fold(x) === fold(c) : x => x === c });
  const bad = () => { throw new Error('bad pattern'); };
  // 次の記号が演算子か。BRE では \( \) \{ \} \| \+ \? が演算子になる（GNU の拡張を含む）。
  const operator = () => {
    const c = chars[i];
    if (c === undefined) return null;
    if (extended) return '(){}|+?*'.includes(c) ? [c, 1] : null;
    if (c === '*') return ['*', 1];
    return c === '\\' && '(){}|+?'.includes(chars[i + 1] ?? ' ') ? [chars[i + 1], 2] : null;
  };
  const take = wanted => { const op = operator(); if (op?.[0] !== wanted) return false; i += op[1]; return true; };

  function bracket() {
    const negate = chars[i] === '^';
    if (negate) i += 1;
    const tests = [];
    for (let first = true; first || chars[i] !== ']'; first = false) {
      if (i >= chars.length) bad();
      if (chars[i] === '[' && chars[i + 1] === ':') {
        const end = chars.indexOf(':', i + 2);
        const name = chars.slice(i + 2, end).join('');
        if (end < 0 || chars[end + 1] !== ']' || !Object.hasOwn(CLASSES, name)) bad();
        tests.push(CLASSES[name]);
        i = end + 2;
        continue;
      }
      const low = chars[i];
      if (chars[i + 1] === '-' && chars[i + 2] !== undefined && chars[i + 2] !== ']') {
        const high = chars[i + 2];
        if (low > high) bad();
        tests.push(c => c >= low && c <= high);
        i += 3;
      } else { tests.push(c => c === low); i += 1; }
    }
    i += 1;
    const any = c => tests.some(test => test(c));
    const hit = ignoreCase ? c => any(c) || any(fold(c)) || any(c.toUpperCase()) : any;
    return { k: 'char', test: c => hit(c) !== negate };
  }

  function atom(first) {
    const group = operator()?.[0] === '(';
    if (group) {
      take('(');
      const n = (groups += 1);
      const item = alternatives();
      if (!take(')')) bad();
      return { k: 'group', item, n };
    }
    const c = chars[i];
    i += 1;
    if (c === '.') return { k: 'char', test: () => true };
    if (c === '[') return bracket();
    if (c === '^' && (extended || first)) return { k: 'at', test: (_, at) => at === 0 };
    if (c === '$' && (extended || i === chars.length || ['|', ')'].includes(operator()?.[0]))) {
      return { k: 'at', test: (text, at) => at === text.length };
    }
    if (c !== '\\') return literal(c);
    const e = chars[i];
    i += 1;
    if (e === undefined || /[1-9]/.test(e)) bad();
    if (e === 'w') return { k: 'char', test: isWord };
    if (e === 'W') return { k: 'char', test: x => !isWord(x) };
    if (e === 's') return { k: 'char', test: CLASSES.space };
    if (e === 'S') return { k: 'char', test: x => !CLASSES.space(x) };
    if (e === 'b') return { k: 'at', test: (text, at) => isWord(text[at - 1]) !== isWord(text[at]) };
    if (e === '<') return { k: 'at', test: (text, at) => !isWord(text[at - 1]) && isWord(text[at]) };
    if (e === '>') return { k: 'at', test: (text, at) => isWord(text[at - 1]) && !isWord(text[at]) };
    if (e === 't') return literal('\t');
    if (e === 'n') return literal('\n');
    return literal(e);
  }

  function sequence() {
    const items = [];
    for (let first = true; i < chars.length; first = false) {
      const op = operator()?.[0];
      if (op === '|' || op === ')') break;
      // 先頭の * は文字として扱う（BRE）。ERE の先頭の + や ? は誤り。
      if (first && op === '*' && !extended) { items.push(literal('*')); i += 1; continue; }
      if (op && op !== '(' && !(extended && op === '}')) bad();
      let item = atom(first);
      for (let next = operator()?.[0]; next && '*+?{'.includes(next); next = operator()?.[0]) {
        take(next);
        let [min, max] = next === '*' ? [0, Infinity] : next === '+' ? [1, Infinity] : [0, 1];
        if (next === '{') {
          const range = /^(\d*)(,?)(\d*)/.exec(chars.slice(i, i + 9).join(''));
          i += range[0].length;
          if (!take('}') || (range[1] === '' && range[3] === '')) bad();
          min = Number(range[1]);
          max = range[2] ? (range[3] === '' ? Infinity : Number(range[3])) : min;
          if (max < min || min > 255) bad();
        }
        item = { k: 'rep', item, min, max };
      }
      items.push(item);
    }
    return { k: 'cat', items };
  }

  function alternatives() {
    const items = [sequence()];
    while (take('|')) items.push(sequence());
    return items.length === 1 ? items[0] : { k: 'alt', items };
  }

  const tree = alternatives();
  if (i < chars.length) bad();
  return { tree, groups };
}

function assemble(tree) {
  const program = [];
  const add = op => { if (program.push(op) > MAX_PROGRAM) throw new Error('pattern too large'); return program.length - 1; };
  const emit = node => {
    if (node.k === 'char' || node.k === 'at') add({ op: node.k, test: node.test });
    else if (node.k === 'cat') node.items.forEach(emit);
    else if (node.k === 'group') { add({ op: 'save', slot: node.n * 2 }); emit(node.item); add({ op: 'save', slot: node.n * 2 + 1 }); }
    else if (node.k === 'alt') {
      const exits = [];
      node.items.forEach((item, n) => {
        if (n === node.items.length - 1) { emit(item); return; }
        const split = add({ op: 'split' });
        program[split].x = program.length;
        emit(item);
        exits.push(add({ op: 'jump' }));
        program[split].y = program.length;
      });
      exits.forEach(at => { program[at].to = program.length; });
    } else {
      for (let n = 0; n < node.min; n += 1) emit(node.item);
      if (node.max === Infinity) {
        const split = add({ op: 'split' });
        program[split].x = program.length;
        emit(node.item);
        add({ op: 'jump', to: split });
        program[split].y = program.length;
      } else {
        const splits = [];
        for (let n = node.min; n < node.max; n += 1) {
          const split = add({ op: 'split' });
          program[split].x = program.length;
          emit(node.item);
          splits.push(split);
        }
        splits.forEach(at => { program[at].y = program.length; });
      }
    }
  };
  emit(tree);
  add({ op: 'match' });
  return program;
}

// 戻り値は { exec(text, from) } または null（式の誤り）。exec は最も左の、最も長い一致を返す。
//   { index, end, groups: [全体, \1, \2, ...] }
export function compile(source, options = {}) {
  let program;
  let groups;
  try {
    const parsed = parse(source, options);
    groups = parsed.groups;
    program = assemble(parsed.tree);
  } catch { return null; }

  function exec(text, from = 0) {
    charge(50);
    const chars = Array.isArray(text) ? text : [...text];
    let best = null;
    let threads = [];
    for (let at = from; at <= chars.length; at += 1) {
      const seen = new Set();
      const list = [];
      charge(20 + threads.length * 10);
      const follow = (pc, slots) => {
        const stack = [[pc, slots]];
        while (stack.length) {
          const [here, saved] = stack.pop();
          if (seen.has(here)) continue;
          seen.add(here);
          const step = program[here];
          if (step.op === 'jump') stack.push([step.to, saved]);
          else if (step.op === 'split') stack.push([step.y, saved], [step.x, saved]);
          else if (step.op === 'save') { const next = [...saved]; next[step.slot] = at; stack.push([here + 1, next]); }
          else if (step.op === 'at') { if (step.test(chars, at)) stack.push([here + 1, saved]); }
          else list.push([here, saved]);
        }
      };
      for (const [pc, slots] of threads) {
        if (best && slots[0] > best[0]) continue;
        if (program[pc].op === 'char' && program[pc].test(chars[at - 1])) follow(pc + 1, slots);
      }
      if (!best) follow(0, [at]);
      for (const [pc, slots] of list) {
        if (program[pc].op === 'match' && (!best || slots[0] < best[0] || (slots[0] === best[0] && at > best[1]))) {
          best = [slots[0], at, ...slots.slice(2)];
          best.slots = slots;
        }
      }
      threads = list;
      if (best && threads.length === 0) break;
    }
    if (!best) return null;
    const [index, end] = best;
    const found = [chars.slice(index, end).join('')];
    for (let n = 1; n <= groups; n += 1) {
      const [a, b] = [best.slots[n * 2], best.slots[n * 2 + 1]];
      found.push(a === undefined || b === undefined ? '' : chars.slice(a, b).join(''));
    }
    return { index, end, groups: found };
  }
  return { exec, test: text => exec(text) !== null };
}

// 一致した部分を順に置き換える。replace(match) は置き換え後の文字列を返す。limit 回目まで。
export function replaceAll(regex, text, replace, { first = 1, all = true } = {}) {
  const chars = [...text];
  let output = '';
  let at = 0;
  let count = 0;
  let hits = 0;
  let previousEnd = -1;
  while (at <= chars.length) {
    const match = regex.exec(chars, at);
    if (!match) break;
    output += chars.slice(at, match.index).join('');
    const empty = match.index === match.end;
    // 直前の一致のすぐ後ろの空の一致は数えない（sed と同じ）。
    if (!(empty && match.index === previousEnd)) {
      hits += 1;
      if (hits >= first && (all || hits === first)) { output += replace(match); count += 1; if (output.length > MAX_TEXT) sized(output); }
      else output += match.groups[0];
    }
    previousEnd = match.end;
    if (empty) { output += chars[match.end] ?? ''; at = match.end + 1; } else at = match.end;
    if (!all && hits >= first) break;
  }
  return { text: output + chars.slice(at).join(''), count };
}

// ワイルドカード（* ? [...]）を正規表現に直す。cells は { char, quoted } の配列か文字列。
export function compileGlob(cells) {
  const list = typeof cells === 'string' ? [...cells].map(char => ({ char, quoted: false })) : cells;
  let source = '';
  for (let i = 0; i < list.length; i += 1) {
    const { char, quoted } = list[i];
    if (!quoted && char === '*') source += '.*';
    else if (!quoted && char === '?') source += '.';
    else if (!quoted && char === '[') {
      const close = list.findIndex((cell, n) => n > i + 1 + (['!', '^'].includes(list[i + 1]?.char) ? 1 : 0) && cell.char === ']');
      if (close < 0) { source += '\\['; continue; }
      source += '[' + list.slice(i + 1, close).map((cell, n) => n === 0 && cell.char === '!' ? '^' : cell.char).join('') + ']';
      i = close;
    } else source += /[\p{L}\p{N}_ /-]/u.test(char) ? char : char === '^' || char === '\\' ? '\\' + char : `[${char}]`;
  }
  return compile(`^(${source})$`, { extended: true });
}
export const isGlob = cells => cells.some(({ char, quoted }) => !quoted && '*?['.includes(char));
