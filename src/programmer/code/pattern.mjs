// 手数に上限のある正規表現。ブラウザーの RegExp は途中で止められないので使わない。
// 使えるもの: 文字、. \d \w \s \b、[ ]、^ $、( ) (?: ) |、* + ? {m,n} と最短一致、後ろの i と g。
import { CodeError } from './parser.mjs';

const bad = message => { throw new CodeError('SyntaxError', `正規表現: ${message}`); };
const digit = char => char >= '0' && char <= '9';
const word = char => char !== undefined && /[A-Za-z0-9_]/.test(char);
const CLASSES = { d: digit, w: word, s: char => /\s/.test(char) };
const ESCAPES = { n: '\n', t: '\t', r: '\r', f: '\f', v: '\v', 0: '\0' };

export function compilePattern(body, flags = '') {
  if (!/^[gi]*$/.test(flags) || new Set(flags).size !== flags.length) bad(`後ろの印「${flags}」は使えません。使えるのは g と i です。`);
  const fold = flags.includes('i') ? char => { const upper = char.toUpperCase(); return upper.length === 1 ? upper : char; } : char => char;
  let index = 0;
  let groups = 0;
  const classEscape = char => {
    if (!char) bad('\\ で終わっています。');
    if (Object.hasOwn(CLASSES, char)) return CLASSES[char];
    if (Object.hasOwn(CLASSES, char.toLowerCase())) { const test = CLASSES[char.toLowerCase()]; return item => !test(item); }
    return null;
  };
  const literal = char => {
    if (Object.hasOwn(ESCAPES, char)) return ESCAPES[char];
    if (/[A-Za-z0-9]/.test(char)) bad(`\\${char} は、この練習環境では使えません。`);
    return char;
  };
  function choice() {
    const options = [sequence()];
    while (body[index] === '|') { index++; options.push(sequence()); }
    return options.length === 1 ? options[0] : { type: 'choice', options };
  }
  function sequence() {
    const items = [];
    while (index < body.length && body[index] !== '|' && body[index] !== ')') {
      const first = groups;
      let item = atom();
      const match = /^(?:[*+?]|\{(\d{1,3})(?:(,)(\d{1,3})?)?\})/.exec(body.slice(index));
      if (match) {
        if (['start', 'end', 'boundary'].includes(item.type)) bad('繰り返す文字がありません。');
        index += match[0].length;
        const lazy = body[index] === '?';
        if (lazy) index++;
        const [low, high] = { '*': [0, Infinity], '+': [1, Infinity], '?': [0, 1] }[match[0]] ?? [Number(match[1]), match[2] ? match[3] ? Number(match[3]) : Infinity : Number(match[1])];
        if (low > high) bad('繰り返しの回数が逆です。');
        item = { type: 'repeat', item, low, high, lazy, from: first + 1, to: groups };
      }
      items.push(item);
    }
    return { type: 'sequence', items };
  }
  function atom() {
    const char = body[index++];
    if (char === '^') return { type: 'start' };
    if (char === '$') return { type: 'end' };
    if (char === '.') return { type: 'set', test: item => item !== '\n' && item !== '\r' && item !== '\u2028' && item !== '\u2029' };
    if (char === '(') {
      let group = 0;
      if (body[index] === '?') {
        if (body[index + 1] !== ':') bad('先読みと名前付きのかっこは使えません。');
        index += 2;
      } else group = ++groups;
      const inner = choice();
      if (body[index++] !== ')') bad('「(」が閉じていません。');
      return { type: 'group', item: inner, group };
    }
    if (char === '[') return set();
    if ('*+?'.includes(char)) bad(`「${char}」の前に、繰り返す文字がありません。`);
    if (char === '\\') {
      const next = body[index++];
      if (next === 'b' || next === 'B') return { type: 'boundary', inside: next === 'b' };
      const test = classEscape(next);
      if (test) return { type: 'set', test };
      const wanted = fold(literal(next));
      return { type: 'set', test: item => fold(item) === wanted };
    }
    const wanted = fold(char);
    return { type: 'set', test: item => fold(item) === wanted };
  }
  function set() {
    const negate = body[index] === '^';
    if (negate) index++;
    const tests = [];
    const one = () => {
      const char = body[index++];
      if (char === undefined) bad('「[」が閉じていません。');
      if (char !== '\\') return char;
      const next = body[index++];
      if (next === 'b') return '\b';
      return classEscape(next) ?? literal(next);
    };
    while (body[index] !== ']') {
      const low = one();
      if (typeof low === 'string' && body[index] === '-' && body[index + 1] !== ']' && index + 1 < body.length) {
        index++;
        const high = one();
        if (typeof high !== 'string' || low > high) bad('[ ] の中の範囲が正しくありません。');
        tests.push(flags.includes('i')
          ? item => (item >= low && item <= high) || [item.toLowerCase(), item.toUpperCase()].some(other => other.length === 1 && other >= low && other <= high)
          : item => item >= low && item <= high);
      } else if (typeof low === 'string') {
        const wanted = fold(low);
        tests.push(item => fold(item) === wanted);
      } else tests.push(low);
    }
    index++;
    return { type: 'set', test: item => tests.some(test => test(item)) !== negate };
  }
  const root = choice();
  if (index < body.length) bad('対応する「(」のない「)」があります。');

  // 続き（k）を渡していく照合。tick が手数を数え、上限を超えると例外で止まる。
  function exec(text, from, tick) {
    let captures;
    let level = 0;
    const run = (node, at, k) => {
      tick(1);
      if (++level > 3000) throw new CodeError('LimitError', '正規表現の照合が深すぎます。短い文字列に分けてください。');
      try { return step(node, at, k); } finally { level--; }
    };
    const step = (node, at, k) => {
      switch (node.type) {
        case 'set': return at < text.length && node.test(text[at]) ? k(at + 1) : -1;
        case 'start': return at === 0 ? k(at) : -1;
        case 'end': return at === text.length ? k(at) : -1;
        case 'boundary': return (word(text[at - 1]) !== word(text[at])) === node.inside ? k(at) : -1;
        case 'sequence': {
          const go = (i, where) => i === node.items.length ? k(where) : run(node.items[i], where, next => go(i + 1, next));
          return go(0, at);
        }
        case 'choice':
          for (const option of node.options) { const end = run(option, at, k); if (end >= 0) return end; }
          return -1;
        case 'group': {
          if (!node.group) return run(node.item, at, k);
          const before = captures[node.group];
          const end = run(node.item, at, where => {
            const inner = captures[node.group];
            captures[node.group] = [at, where];
            const result = k(where);
            if (result < 0) captures[node.group] = inner;
            return result;
          });
          if (end < 0) captures[node.group] = before;
          return end;
        }
        case 'repeat': {
          // 1文字ずつの繰り返しは、深く潜らずに数える。
          if (node.item.type === 'set') {
            let count = 0;
            const limit = Math.min(node.high, text.length - at);
            if (node.lazy) {
              while (count < node.low) { if (count >= limit || !node.item.test(text[at + count])) return -1; count++; }
              for (;;) {
                tick(1);
                const end = k(at + count);
                if (end >= 0) return end;
                if (count >= limit || !node.item.test(text[at + count])) return -1;
                count++;
              }
            }
            while (count < limit && node.item.test(text[at + count])) { count++; tick(1); }
            for (; count >= node.low; count--) { tick(1); const end = k(at + count); if (end >= 0) return end; }
            return -1;
          }
          const again = (count, where) => {
            const more = () => {
              if (count >= node.high) return -1;
              const saved = captures.slice(node.from, node.to + 1);
              for (let i = node.from; i <= node.to; i++) captures[i] = undefined;
              const end = run(node.item, where, next => next === where && count >= node.low ? -1 : again(count + 1, next));
              if (end < 0) saved.forEach((item, i) => { captures[node.from + i] = item; });
              return end;
            };
            if (count < node.low) return more();
            if (node.lazy) { const end = k(where); return end >= 0 ? end : more(); }
            const end = more();
            return end >= 0 ? end : k(where);
          };
          return again(0, at);
        }
      }
    };
    for (let at = from; at <= text.length; at++) {
      captures = Array(groups + 1).fill(undefined);
      const end = run(root, at, where => where);
      if (end >= 0) return { index: at, end, groups: [text.slice(at, end), ...captures.slice(1).map(item => item && text.slice(...item))] };
    }
    return null;
  }
  return { body, flags, global: flags.includes('g'), exec };
}
