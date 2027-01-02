// JavaScript の一部を、上限つきで1つずつ実行する。ブラウザーの機能（document、fetch、保存データなど）には、道がない。
//   const program = load(source, { steps, trace });   program.call('名前', 入力) → { code, value, logs, steps, error, trace }
// 値は、プレイヤー用の型（Rec、Arr など）だけを通す。JavaScript の prototype には触れられない。
import { CodeError, parse } from './parser.mjs';
import { compilePattern } from './pattern.mjs';

const LIMITS = { steps: 400_000, memory: 4_000_000, depth: 150, logs: 100 };

class Rec { constructor() { this.map = new Map(); } }
class ErrorRec extends Rec { }
class Arr { constructor(items) { this.items = items; } }
class Fn { constructor(node, scope, name) { this.node = node; this.scope = scope; this.name = name; } }
class Native { constructor(name, run) { this.name = name; this.run = run; } }
class Space extends Native { constructor(name, members, run, make) { super(name, run); this.members = members; this.make = make; } }
class Keyed { constructor(kind) { this.kind = kind; this.data = kind === 'Map' ? new Map() : new Set(); } }
class Iter { constructor(items) { this.items = items; } }
class DateValue { constructor(time) { this.time = time; } }
class Regex { constructor(pattern) { this.pattern = pattern; } }
class Thrown { constructor(value, node) { this.value = value; this.node = node; } }
class Scope {
  constructor(parent) { this.parent = parent; this.names = new Map(); }
  find(name) { for (let scope = this; scope; scope = scope.parent) { const slot = scope.names.get(name); if (slot) return slot; } return null; }
}
const BREAK = Symbol('break');
const CONTINUE = Symbol('continue');
const SHORT = Symbol('short');
const HINTS = {
  document: 'この練習環境に、画面はありません。', window: 'この練習環境に、画面はありません。', fetch: '通信はできません。必要な物は引数で渡されます。',
  require: '必要な物は引数で渡されます。', process: '', localStorage: '', setTimeout: '待つ処理は書けません。', Promise: '結果はそのまま受け取れます。', eval: '', globalThis: '', Symbol: '', Proxy: '', Reflect: '', BigInt: '',
};

const isObject = value => value !== null && typeof value === 'object';
const callable = value => value instanceof Fn || value instanceof Native;
const typeName = value => value === undefined ? 'undefined（値がない）' : value === null ? 'null（空）' : value instanceof Arr ? '配列' : callable(value) ? '関数'
  : { string: '文字列', number: '数', boolean: '真偽値' }[typeof value] ?? 'オブジェクト';
// オブジェクトの項目の順は、JavaScript と同じく、0以上の整数の名前が先。
const isIndex = key => /^(?:0|[1-9]\d{0,9})$/.test(key) && Number(key) < 4294967295;
function keysOf(rec) {
  const keys = [...rec.map.keys()];
  return keys.some(isIndex) ? [...keys.filter(isIndex).sort((a, b) => a - b), ...keys.filter(key => !isIndex(key))] : keys;
}

// 画面に出すための、短い書き方
export function show(value, depth = 0) {
  if (typeof value === 'string') return depth ? JSON.stringify(value.length > 60 ? value.slice(0, 60) + '…' : value) : value.slice(0, 400);
  if (!isObject(value) || callable(value)) return callable(value) ? `関数 ${value.name ?? ''}`.trim() : Object.is(value, -0) ? '-0' : String(value);
  if (value instanceof DateValue) return Number.isNaN(value.time) ? 'Invalid Date' : new Date(value.time).toISOString();
  if (value instanceof Regex) return `/${value.pattern.body}/${value.pattern.flags}`;
  if (value instanceof ErrorRec) return `${show(value.map.get('name'))}: ${show(value.map.get('message'))}`;
  if (depth > 3) return value instanceof Arr ? '[…]' : '{…}';
  const list = (items, draw) => items.slice(0, 12).map(draw).join(', ') + (items.length > 12 ? `, …（全部で ${items.length}）` : '');
  if (value instanceof Arr || value instanceof Iter) return `[${list(value.items, item => show(item, depth + 1))}]`;
  if (value instanceof Keyed) {
    return value.kind === 'Map' ? `Map(${value.data.size}) {${list([...value.data], ([key, item]) => `${show(key, depth + 1)} => ${show(item, depth + 1)}`)}}`
      : `Set(${value.data.size}) {${list([...value.data], item => show(item, depth + 1))}}`;
  }
  return `{${list(keysOf(value), key => `${/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(key) ? key : JSON.stringify(key)}: ${show(value.map.get(key), depth + 1)}`)}}`;
}

export function toGuest(value) {
  if (Array.isArray(value)) return new Arr(value.map(toGuest));
  if (!isObject(value)) return value;
  const rec = new Rec();
  for (const [key, item] of Object.entries(value)) rec.map.set(key, toGuest(item));
  return rec;
}
// 答え合わせのため、ふつうのデータに直す。Map や関数は、そのまま返すと答えにならないので印を付ける。
export function toHost(value, seen = new Set()) {
  if (!isObject(value) || callable(value)) return callable(value) ? { $type: '関数' } : value;
  if (value instanceof DateValue) return { $type: 'Date' };
  if (!(value instanceof Arr || value.constructor === Rec)) return { $type: value.kind ?? value.constructor.name };
  if (seen.has(value)) return { $type: '循環' };
  seen.add(value);
  const result = value instanceof Arr ? value.items.map(item => toHost(item, seen))
    : Object.fromEntries([...value.map].filter(([key]) => key !== '__proto__').map(([key, item]) => [key, toHost(item, seen)]));
  seen.delete(value);
  return result;
}

export function load(source, options = {}) {
  const limits = { ...LIMITS, ...options };
  let steps = 0;
  let memory = 0;
  let depth = 0;
  let current = null;
  const logs = [];
  const trace = options.trace ? [] : null;

  const stop = (name, message, hint) => { throw new CodeError(name, message, current, hint); };
  const tick = (count = 1) => {
    steps += count;
    if (steps > limits.steps) stop('LimitError', `処理が ${limits.steps.toLocaleString('en-US')} 手を超えたので止めました。`, '繰り返しが終わらないか、同じ所を何度も調べています。終わる条件と、繰り返しの中の繰り返しを確かめてください。');
  };
  const take = size => {
    memory += size;
    tick(size >> 4);
    if (memory > limits.memory) stop('LimitError', '使うメモリが多すぎるので止めました。', '文字列や配列が、繰り返しのたびに大きくなっていないか確かめてください。');
  };
  const fresh = text => { take(text.length); return text; };
  const array = items => { take(items.length + 1); return new Arr(items); };
  const record = entries => { const rec = new Rec(); for (const [key, value] of entries) rec.map.set(key, value); take(rec.map.size + 1); return rec; };
  // プレイヤーの try/catch で受け取れる失敗
  const typeError = (message, hint) => { throw new Thrown(makeError('TypeError', message, hint), current); };
  function makeError(name, message, hint) {
    const error = new ErrorRec();
    error.map.set('name', name);
    error.map.set('message', message);
    error.hint = hint;
    return error;
  }

  // 値の変換 -----------------------------------------------------------
  const truthy = value => isObject(value) || Boolean(value);
  function toText(value, level = 0) {
    if (typeof value === 'string') return value;
    if (!isObject(value)) return String(value);
    if (level > 40) stop('LimitError', '配列の入れ子が深すぎます。');
    if (value instanceof Arr) { tick(value.items.length); return fresh(value.items.map(item => item === undefined || item === null ? '' : toText(item, level + 1)).join(',')); }
    if (value instanceof ErrorRec) return show(value);
    if (callable(value)) return `function ${value.name ?? ''}`;
    if (value instanceof DateValue || value instanceof Regex) return show(value);
    return `[object ${value.kind ?? 'Object'}]`;
  }
  const primitive = value => value instanceof DateValue ? value.time : isObject(value) ? toText(value) : value;
  const toNumber = value => Number(primitive(value));
  const keyOf = value => typeof value === 'number' ? String(value) : toText(value);
  const count = (value, fallback = 0) => { const number = value === undefined ? fallback : Math.trunc(toNumber(value)); return Number.isNaN(number) ? 0 : number; };
  function loose(left, right) {
    const empty = value => value === undefined || value === null;
    if (empty(left) || empty(right)) return empty(left) && empty(right);
    if (isObject(left) && isObject(right)) return left === right;
    const [a, b] = [left, right].map(value => value instanceof DateValue ? show(value) : primitive(value));
    return a == b; // eslint-disable-line eqeqeq
  }
  function iterate(value, why = '') {
    if (value instanceof Arr || value instanceof Iter) return value.items;
    if (typeof value === 'string') { take(value.length); return [...value]; }
    if (value instanceof Keyed) { take(value.data.size); return value.kind === 'Map' ? [...value.data].map(pair => new Arr(pair)) : [...value.data]; }
    return typeError(`${typeName(value)}は、順番に取り出せません。${why}`, value instanceof Rec ? 'Object.keys や Object.entries で配列にしてください。' : undefined);
  }

  // 関数の呼び出し -----------------------------------------------------
  function invoke(fn, args, label) {
    if (!callable(fn)) typeError(`${label ? `「${label}」は関数ではなく、` : '呼び出そうとした物は関数ではなく、'}${typeName(fn)}です。`, label ? '名前のつづりと、かっこの位置を確かめてください。' : undefined);
    tick();
    if (fn instanceof Native) { if (!fn.run) typeError(`${fn.name} は、new を付けて使います。`); if (!fn.host) return fn.run(args); try { return fn.run(args); } catch (error) { throw new Thrown(makeError('Error', error.message), current); } }
    if (++depth > limits.depth) { depth = 0; stop('LimitError', '関数の呼び出しが深すぎます。', '自分を呼ぶ関数なら、終わる条件を確かめてください。'); }
    const at = current;
    const scope = new Scope(fn.scope);
    if (fn.node.name && !fn.node.arrow && fn.node.type === 'Function') declare(scope, fn.node.name, fn);
    fn.node.params.forEach((param, i) => param.rest ? bind(param.target, array(args.slice(i)), scope)
      : bind(param.target, args[i] === undefined && param.fallback ? evaluate(param.fallback, scope) : args[i], scope));
    const result = fn.node.body.type === 'Return' ? { value: evaluate(fn.node.body.value, scope) } : runBlock(fn.node.body, new Scope(scope));
    depth--;
    current = at;
    return result?.value;
  }
  const caller = (fn, name) => {
    if (!callable(fn)) typeError(`${name} には関数を渡します。渡されたのは${typeName(fn)}です。`, `例: ${name}(item => …)`);
    return (...args) => invoke(fn, args);
  };

  // 変数 ---------------------------------------------------------------
  function declare(scope, name, value, constant = false) { scope.names.set(name, { value, constant, ready: true }); }
  function lookup(name, scope) {
    const slot = scope.find(name);
    if (!slot) {
      throw new Thrown(makeError('ReferenceError', `「${name}」という名前は、まだありません。`, Object.hasOwn(HINTS, name) ? HINTS[name] : suggest(name, scope)), current);
    }
    if (!slot.ready) throw new Thrown(makeError('ReferenceError', `「${name}」を、宣言より前で使っています。`, '宣言の行を、使う行より上に移してください。'), current);
    return slot;
  }
  function suggest(name, scope) {
    for (let at = scope; at; at = at.parent) {
      for (const other of at.names.keys()) if (other.toLowerCase() === name.toLowerCase() || near(other, name)) return `「${other}」の書き間違いではありませんか。`;
    }
    return '文字列なら、引用符で囲みます。変数なら、let か const で宣言します。';
  }
  const near = (a, b) => {
    if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 3) return false;
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    let j = 0;
    while (j < Math.min(a.length, b.length) - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
    return Math.max(a.length, b.length) - i - j <= 1;
  };
  function assign(target, value, scope) {
    if (target.type === 'Name') {
      current = target;
      const slot = lookup(target.name, scope);
      if (slot.constant) typeError(`「${target.name}」は const なので、値を変えられません。`, '後で変える変数は let で宣言します。');
      slot.value = value;
    } else if (target.type === 'Member') setMember(evaluate(target.object, scope), evaluate(target.key, scope), value, target);
    else destructure(target, value, scope, (inner, item) => assign(inner, item, scope));
  }
  function bind(target, value, scope, constant = false) {
    if (target.type === 'Name') declare(scope, target.name, value, constant);
    else destructure(target, value, scope, (inner, item) => bind(inner, item, scope, constant));
  }
  function destructure(target, value, scope, put) {
    current = target;
    if (value === undefined || value === null) typeError(`${typeName(value)}から、値を取り出そうとしました。`);
    const fill = ({ target: inner, fallback }, item) => put(inner, item === undefined && fallback ? evaluate(fallback, scope) : item);
    if (target.type === 'ArrayPattern') {
      const items = iterate(value);
      target.items.forEach((item, i) => item && (item.rest ? put(item.target, array(items.slice(i))) : fill(item, items[i])));
      return;
    }
    const used = new Set();
    for (const item of target.items) {
      if (item.rest) put(item.target, record(value instanceof Rec ? keysOf(value).filter(key => !used.has(key)).map(key => [key, value.map.get(key)]) : []));
      else { const key = keyOf(evaluate(item.key, scope)); used.add(key); fill(item, getMember(value, key)); }
    }
  }

  // 項目の読み書き -----------------------------------------------------
  const method = (name, run) => new Native(name, run);
  function getMember(object, rawKey, node) {
    if (node) current = node;
    if (object === undefined || object === null) typeError(`${typeName(object)}から「${keyOf(rawKey)}」を読もうとしました。`, '前の行で、値が見つかったかを確かめてください。なくてもよいなら ?. が使えます。');
    const key = typeof rawKey === 'number' && Number.isInteger(rawKey) && rawKey >= 0 ? rawKey : keyOf(rawKey);
    if (typeof object === 'string') {
      if (key === 'length') return object.length;
      if (typeof key === 'number' || isIndex(key)) return object[key];
      return Object.hasOwn(stringMethods, key) ? method(key, args => stringMethods[key](object, args)) : undefined;
    }
    if (object instanceof Arr) {
      if (key === 'length') return object.items.length;
      if (typeof key === 'number' || isIndex(key)) return object.items[key];
      return Object.hasOwn(arrayMethods, key) ? method(key, args => arrayMethods[key](object, args)) : undefined;
    }
    if (object instanceof Rec) {
      const name = String(key);
      if (object.map.has(name)) return object.map.get(name);
      return name === 'hasOwnProperty' ? method(name, ([item]) => object.map.has(keyOf(item))) : name === 'toString' ? method(name, () => toText(object)) : undefined;
    }
    if (object instanceof Space && Object.hasOwn(object.members, key)) return object.members[key];
    if (callable(object)) return key === 'name' ? object.name ?? '' : key === 'length' && object instanceof Fn ? object.node.params.filter(item => !item.rest && !item.fallback).length : undefined;
    if (object instanceof Keyed) {
      if (key === 'size') return object.data.size;
      return Object.hasOwn(keyedMethods, key) ? keyedMethods[key](object, key) : undefined;
    }
    if (object instanceof DateValue) return Object.hasOwn(dateMethods, key) ? method(key, args => dateMethods[key](object, args))
      : /^(?:get|set|to)/.test(key) ? typeError(`日時の ${key} は使えません。`, '時差で結果が変わらないように、getUTC… と toISOString だけが使えます。') : undefined;
    if (object instanceof Regex) return key === 'test' ? method(key, ([item]) => object.pattern.exec(toText(item), 0, tick) !== null) : key === 'source' ? object.pattern.body : undefined;
    if (typeof object === 'number') return Object.hasOwn(numberMethods, key) ? method(key, args => numberMethods[key](object, args)) : undefined;
    return key === 'toString' ? method(key, () => toText(object)) : undefined;
  }
  function setMember(object, rawKey, value, node) {
    current = node;
    if (object === undefined || object === null) typeError(`${typeName(object)}の「${keyOf(rawKey)}」に、値を入れようとしました。`);
    const key = keyOf(rawKey);
    if (object instanceof Arr) {
      if (key === 'length') {
        const size = toNumber(value);
        if (!Number.isInteger(size) || size < 0 || size > object.items.length) typeError('配列の長さは、短くすることだけができます。');
        object.items.length = size;
        return;
      }
      if (!isIndex(key)) typeError(`配列に「${key}」という項目は作れません。`, '番号は0から始まります。名前で入れるときは、オブジェクト { } を使います。');
      const index = Number(key);
      if (index > object.items.length + 10_000) stop('LimitError', '配列の番号が大きすぎます。');
      while (object.items.length < index) { object.items.push(undefined); take(1); }
      if (index === object.items.length) take(1);
      object.items[index] = value;
    } else if (object instanceof Rec) {
      if (!object.map.has(key)) take(1 + key.length);
      object.map.set(key, value);
    } else typeError(`${typeName(object)}の中身は変えられません。`, typeof object === 'string' ? '文字列は、新しい文字列を作って入れ替えます。' : undefined);
  }

  // 組み込みの関数 -----------------------------------------------------
  const regexOf = value => value instanceof Regex ? value.pattern : null;
  const expand = (template, text, index, match, groups) => template.replace(/\$([$&]|\d)/g, (all, mark) => mark === '$' ? '$' : mark === '&' ? match : Number(mark) >= 1 && Number(mark) <= groups.length ? groups[mark - 1] ?? '' : all);
  function replace(text, [from, to], all) {
    const pattern = regexOf(from);
    if (pattern && all && !pattern.global) typeError('replaceAll の正規表現には、後ろに g が要ります。');
    const many = pattern ? pattern.global : all;
    const wanted = pattern ? null : toText(from);
    const make = (match, groups, index) => callable(to) ? toText(invoke(to, [match, ...groups, index, text])) : expand(toText(to), text, index, match, groups);
    let result = '';
    let last = 0;
    for (let at = 0; at <= text.length;) {
      tick();
      const found = pattern ? pattern.exec(text, at, tick) : (index => index < 0 ? null : { index, end: index + wanted.length, groups: [wanted] })(text.indexOf(wanted, at));
      if (!found) break;
      result += text.slice(last, found.index) + make(found.groups[0], found.groups.slice(1), found.index);
      take(result.length >> 4);
      last = found.end;
      at = found.end === found.index ? found.end + 1 : found.end;
      if (!many) break;
    }
    return fresh(result + text.slice(last));
  }
  function split(text, [by, limit]) {
    const pattern = regexOf(by);
    const max = limit === undefined ? Infinity : count(limit);
    take(text.length);
    if (by === undefined) return array([text]);
    if (!pattern) return array(text.split(toText(by)).slice(0, max));
    if (text === '') return array(pattern.exec('', 0, tick) ? [] : ['']);
    const parts = [];
    let last = 0;
    for (let at = 0; at < text.length;) {
      const found = pattern.exec(text, at, tick);
      if (!found || found.index >= text.length) break;
      if (found.end === last) { at = Math.max(at, last) + 1; continue; }
      if (found.end === found.index && found.index === last) { at++; continue; }
      parts.push(text.slice(last, found.index), ...found.groups.slice(1));
      last = found.end;
      at = found.end === found.index ? found.end + 1 : found.end;
    }
    return array([...parts, text.slice(last)].slice(0, max));
  }
  const plainText = (value, name) => regexOf(value) ? typeError(`${name} に正規表現は渡せません。`) : toText(value);
  const pad = (text, [size, fill], left) => { const length = count(size); if (length > 100_000) stop('LimitError', '文字列が長すぎます。'); return fresh(left ? text.padStart(length, fill === undefined ? ' ' : toText(fill)) : text.padEnd(length, fill === undefined ? ' ' : toText(fill))); };
  const stringMethods = {
    at: (text, [i]) => text.at(count(i)), charAt: (text, [i]) => text.charAt(count(i)), charCodeAt: (text, [i]) => text.charCodeAt(count(i)), codePointAt: (text, [i]) => text.codePointAt(count(i)),
    slice: (text, [a, b]) => fresh(text.slice(count(a), b === undefined ? undefined : count(b))), substring: (text, [a, b]) => fresh(text.substring(count(a), b === undefined ? undefined : count(b))),
    indexOf: (text, [item, from]) => { tick(text.length >> 4); return text.indexOf(toText(item), count(from)); }, lastIndexOf: (text, [item]) => text.lastIndexOf(toText(item)),
    includes: (text, [item, from]) => { tick(text.length >> 4); return text.includes(plainText(item, 'includes'), count(from)); },
    startsWith: (text, [item, from]) => text.startsWith(plainText(item, 'startsWith'), count(from)), endsWith: (text, [item]) => text.endsWith(plainText(item, 'endsWith')),
    trim: text => fresh(text.trim()), trimStart: text => fresh(text.trimStart()), trimEnd: text => fresh(text.trimEnd()),
    toUpperCase: text => fresh(text.toUpperCase()), toLowerCase: text => fresh(text.toLowerCase()), normalize: (text, [form]) => {
      const kind = form === undefined ? 'NFC' : toText(form);
      if (!['NFC', 'NFD', 'NFKC', 'NFKD'].includes(kind)) typeError('normalize の種類が正しくありません。');
      return fresh(text.normalize(kind));
    },
    repeat: (text, [times]) => { const number = count(times); if (number < 0 || number * text.length > limits.memory) stop('LimitError', '文字列が長すぎるか、回数がマイナスです。'); return fresh(text.repeat(number)); },
    padStart: (text, args) => pad(text, args, true), padEnd: (text, args) => pad(text, args, false),
    concat: (text, args) => fresh(text + args.map(item => toText(item)).join('')), toString: text => text,
    localeCompare: (text, [other]) => text.localeCompare(toText(other), 'ja'),
    split, replace: (text, args) => replace(text, args, false), replaceAll: (text, args) => replace(text, args, true),
    match(text, [by]) {
      const pattern = regexOf(by) ?? typeError('match には、/ / で囲んだ正規表現を渡します。');
      if (!pattern.global) { const found = pattern.exec(text, 0, tick); return found ? array(found.groups) : null; }
      const list = [];
      for (let at = 0; at <= text.length;) { const found = pattern.exec(text, at, tick); if (!found) break; list.push(found.groups[0]); at = found.end === found.index ? found.end + 1 : found.end; }
      return list.length ? array(list) : null;
    },
  };
  const numberMethods = {
    toFixed: (value, [digits]) => { const size = count(digits); return size < 0 || size > 100 ? typeError('小数の桁数は 0 から 100 までです。') : value.toFixed(size); },
    toString: (value, [base]) => { const radix = count(base, 10); return radix < 2 || radix > 36 ? typeError('基数は 2 から 36 までです。') : value.toString(radix); },
  };
  const relative = (value, length, fallback) => { const index = count(value, fallback); return index < 0 ? Math.max(0, length + index) : Math.min(index, length); };
  function sorted(list, compare) {
    // 途中で配列を変えられても影響を受けないように、写しを並べる。undefined は最後に置く。
    const items = list.items.filter(item => item !== undefined);
    const order = compare === undefined ? (a, b) => { const [x, y] = [toText(a), toText(b)]; tick(); return x < y ? -1 : x > y ? 1 : 0; }
      : (call => (a, b) => { const result = toNumber(call(a, b)); return Number.isNaN(result) ? 0 : result; })(caller(compare, 'sort'));
    take(items.length);
    const merge = part => {
      if (part.length < 2) return part;
      const middle = part.length >> 1;
      const [left, right] = [merge(part.slice(0, middle)), merge(part.slice(middle))];
      const result = [];
      let i = 0;
      let j = 0;
      while (i < left.length && j < right.length) { tick(); result.push(order(right[j], left[i]) < 0 ? right[j++] : left[i++]); }
      return [...result, ...left.slice(i), ...right.slice(j)];
    };
    return [...merge(items), ...Array(list.items.length - items.length).fill(undefined)];
  }
  const same = (a, b) => a === b || (Number.isNaN(a) && Number.isNaN(b));
  const each = (list, fn, name, visit) => { const call = caller(fn, name); for (let i = 0; i < list.items.length; i++) { tick(); if (visit(call(list.items[i], i, list), list.items[i], i)) break; } };
  const flat = (items, level) => items.flatMap(item => { tick(); return item instanceof Arr && level > 0 ? flat(item.items, level - 1) : [item]; });
  const find = (list, [fn], name, reverse) => {
    const call = caller(fn, name);
    for (let i = reverse ? list.items.length - 1 : 0; reverse ? i >= 0 : i < list.items.length; i += reverse ? -1 : 1) { tick(); if (truthy(call(list.items[i], i, list))) return [i, list.items[i]]; }
    return [-1, undefined];
  };
  const reduce = (list, args, name, reverse) => {
    const call = caller(args[0], name);
    const order = list.items.map((_, i) => i);
    if (reverse) order.reverse();
    if (!order.length && args.length < 2) typeError(`空の配列の ${name} には、はじめの値が要ります。`, `${name}(関数, 0) のように、2つ目の引数を書きます。`);
    let total = args.length < 2 ? list.items[order.shift()] : args[1];
    for (const i of order) { tick(); total = call(total, list.items[i], i, list); }
    return total;
  };
  const arrayMethods = {
    push: (list, args) => { take(args.length); list.items.push(...args); return list.items.length; }, pop: list => list.items.pop(),
    shift: list => { tick(list.items.length >> 4); return list.items.shift(); }, unshift: (list, args) => { take(args.length); tick(list.items.length >> 4); list.items.unshift(...args); return list.items.length; },
    at: (list, [i]) => list.items.at(count(i)), slice: (list, [a, b]) => array(list.items.slice(count(a), b === undefined ? undefined : count(b))),
    splice: (list, args) => { const from = relative(args[0], list.items.length); take(args.length); return args.length ? array(list.items.splice(from, args.length === 1 ? Infinity : Math.max(0, count(args[1])), ...args.slice(2))) : array([]); },
    concat: (list, args) => array(list.items.concat(...args.map(item => item instanceof Arr ? item.items : [item]))),
    join: (list, [by]) => { tick(list.items.length); return fresh(list.items.map(item => item === undefined || item === null ? '' : toText(item)).join(by === undefined ? ',' : toText(by))); },
    reverse: list => { tick(list.items.length); list.items.reverse(); return list; }, toReversed: list => array([...list.items].reverse()),
    indexOf: (list, [item]) => { tick(list.items.length); return list.items.indexOf(item); }, lastIndexOf: (list, [item]) => { tick(list.items.length); return list.items.lastIndexOf(item); },
    includes: (list, [item]) => { tick(list.items.length); return list.items.some(other => same(other, item)); },
    find: (list, args) => find(list, args, 'find')[1], findIndex: (list, args) => find(list, args, 'findIndex')[0],
    findLast: (list, args) => find(list, args, 'findLast', true)[1], findLastIndex: (list, args) => find(list, args, 'findLastIndex', true)[0],
    filter: (list, [fn]) => { const result = []; each(list, fn, 'filter', (ok, item) => { if (truthy(ok)) result.push(item); }); return array(result); },
    map: (list, [fn]) => { const result = []; each(list, fn, 'map', value => { result.push(value); }); return array(result); },
    flatMap: (list, [fn]) => { const result = []; each(list, fn, 'flatMap', value => { if (value instanceof Arr) { take(value.items.length); for (const item of value.items) result.push(item); } else result.push(value); }); return array(result); },
    forEach: (list, [fn]) => each(list, fn, 'forEach', () => false),
    some: (list, [fn]) => { let found = false; each(list, fn, 'some', ok => found = truthy(ok)); return found; },
    every: (list, [fn]) => { let all = true; each(list, fn, 'every', ok => !(all = truthy(ok))); return all; },
    reduce: (list, args) => reduce(list, args, 'reduce'), reduceRight: (list, args) => reduce(list, args, 'reduceRight', true),
    flat: (list, [level]) => array(flat(list.items, Math.min(count(level, 1), 50))),
    sort: (list, [fn]) => { const items = sorted(list, fn); list.items.length = 0; for (const item of items) list.items.push(item); return list; }, toSorted: (list, [fn]) => array(sorted(list, fn)),
    fill: (list, [value, a, b]) => { tick(list.items.length); list.items.fill(value, count(a), b === undefined ? undefined : count(b)); return list; },
    entries: list => { take(list.items.length * 3); return new Iter(list.items.map((item, i) => new Arr([i, item]))); }, keys: list => { take(list.items.length); return new Iter(list.items.map((_, i) => i)); },
    values: list => new Iter([...list.items]), toString: list => toText(list),
  };
  const keyed = (kinds, run) => (object, key) => kinds.includes(object.kind) ? method(key, args => run(object, args)) : undefined;
  const keyedMethods = {
    get: keyed(['Map'], (object, [key]) => object.data.get(key)), set: keyed(['Map'], (object, [key, value]) => { take(2); object.data.set(key, value); return object; }),
    add: keyed(['Set'], (object, [key]) => { take(1); object.data.add(key); return object; }),
    has: keyed(['Map', 'Set'], (object, [key]) => object.data.has(key)), delete: keyed(['Map', 'Set'], (object, [key]) => object.data.delete(key)), clear: keyed(['Map', 'Set'], object => object.data.clear()),
    keys: keyed(['Map', 'Set'], object => { take(object.data.size); return new Iter([...object.data.keys()]); }), values: keyed(['Map', 'Set'], object => { take(object.data.size); return new Iter([...object.data.values()]); }),
    entries: keyed(['Map', 'Set'], object => { take(object.data.size * 3); return new Iter([...object.data.entries()].map(pair => new Arr(pair))); }),
    forEach: keyed(['Map', 'Set'], (object, [fn]) => { const call = caller(fn, 'forEach'); for (const [key, value] of [...object.data.entries()]) { tick(); call(value, key, object); } }),
  };
  const dateMethods = Object.fromEntries(['getTime', 'valueOf', 'getUTCFullYear', 'getUTCMonth', 'getUTCDate', 'getUTCDay', 'getUTCHours', 'getUTCMinutes', 'getUTCSeconds', 'getUTCMilliseconds']
    .map(name => [name, date => new Date(date.time)[name]()]));
  dateMethods.toISOString = dateMethods.toJSON = date => Number.isNaN(date.time) ? typeError('正しくない日時は、文字列にできません。', 'Number.isNaN(date.getTime()) で、先に確かめてください。') : new Date(date.time).toISOString();
  // 時差の書かれていない日時は、使う PC で意味が変わるので、正しくない日時として扱う。
  const parseTime = text => /^(?:[+-]\d{6}|\d{4})(?:-\d\d(?:-\d\d)?)?$|(?:Z|[+-]\d\d:\d\d)$/.test(text) ? Date.parse(text) : NaN;
  function fromJson(value) { take(1); return Array.isArray(value) ? array(value.map(fromJson)) : isObject(value) ? record(Object.entries(value).map(([key, item]) => [key, fromJson(item)])) : typeof value === 'string' ? fresh(value) : value; }
  function toJson(value, seen = []) {
    tick();
    if (value instanceof DateValue) return Number.isNaN(value.time) ? null : new Date(value.time).toISOString();
    if (callable(value)) return undefined;
    if (!isObject(value)) return value;
    if (seen.includes(value) || seen.length > 60) typeError('自分を含む値は、JSON にできません。');
    if (value instanceof Arr) return value.items.map(item => toJson(item, [...seen, value]));
    const result = Object.create(null);
    if (value instanceof Rec && !(value instanceof ErrorRec)) for (const key of keysOf(value)) result[key] = toJson(value.map.get(key), [...seen, value]);
    return result;
  }
  const entriesOf = (value, name) => value instanceof Rec ? keysOf(value).map(key => [key, value.map.get(key)]) : value instanceof Arr ? value.items.map((item, i) => [String(i), item])
    : typeof value === 'string' ? [...value].map((item, i) => [String(i), item]) : value === undefined || value === null ? typeError(`${name} に、${typeName(value)}が渡されました。`) : [];
  const pure = (name, run) => method(name, args => run(...args.map(toNumber)));
  const space = (name, members, run, make) => new Space(name, Object.fromEntries(Object.entries(members).map(([key, item]) => [key, typeof item === 'function' ? method(key, item) : item])), run, make);
  const maths = {};
  for (const name of ['abs', 'ceil', 'floor', 'round', 'trunc', 'sign', 'sqrt', 'cbrt', 'pow', 'min', 'max', 'log', 'log2', 'log10', 'exp', 'hypot', 'sin', 'cos', 'tan', 'atan2']) maths[name] = pure(name, Math[name]);
  const errorSpace = name => space(name, {}, ([message]) => makeError(name, message === undefined ? '' : toText(message)), ([message]) => makeError(name, message === undefined ? '' : toText(message)));
  const numeric = name => ([value]) => typeof value === 'number' && Number[name](value);
  const builtins = {
    undefined, NaN, Infinity,
    console: space('console', Object.fromEntries(['log', 'info', 'warn', 'error'].map(name => [name, args => {
      if (logs.length < limits.logs) logs.push({ line: current?.line ?? null, text: args.map(item => show(item, typeof item === 'string' ? 0 : 1)).join(' ').slice(0, 400) });
      tick(20);
    }]))),
    Math: space('Math', { ...maths, PI: Math.PI, E: Math.E, random: () => typeError('Math.random は使えません。', '試験のたびに結果が変わると、正しいか確かめられません。') }),
    JSON: space('JSON', {
      parse: ([text]) => { const source = toText(text); take(source.length); let value; try { value = JSON.parse(source); } catch { throw new Thrown(makeError('SyntaxError', 'JSON として読めない文字列です。'), current); } return fromJson(value); },
      stringify: ([value, , indent]) => { const text = JSON.stringify(toJson(value), null, typeof indent === 'number' ? indent : undefined); return text === undefined ? text : fresh(text); },
    }),
    Object: space('Object', {
      keys: ([value]) => array(entriesOf(value, 'Object.keys').map(([key]) => key)), values: ([value]) => array(entriesOf(value, 'Object.values').map(([, item]) => item)),
      entries: ([value]) => array(entriesOf(value, 'Object.entries').map(pair => array(pair))),
      fromEntries: ([value]) => record(iterate(value).map(pair => { const [key, item] = iterate(pair); return [keyOf(key), item]; })),
      assign: ([target, ...sources]) => { for (const source of sources) if (isObject(source)) for (const [key, item] of entriesOf(source, 'Object.assign')) setMember(target, key, item, current); return target; },
      hasOwn: ([value, key]) => value instanceof Arr ? Number(keyOf(key)) < value.items.length && isIndex(keyOf(key)) : value instanceof Rec && value.map.has(keyOf(key)),
      is: ([a, b]) => Object.is(a, b), freeze: () => typeError('Object.freeze は使えません。', 'const と、変えない書き方で足ります。'),
    }),
    Array: space('Array', {
      isArray: ([value]) => value instanceof Arr, of: args => array(args),
      from: ([value, fn]) => {
        const size = value instanceof Rec ? count(value.map.get('length')) : 0;
        if (size > 100_000) stop('LimitError', '配列が長すぎます。');
        const items = value instanceof Rec ? Array.from({ length: Math.max(0, size) }, (_, i) => value.map.get(String(i))) : [...iterate(value)];
        return array(fn === undefined ? items : items.map((item, i) => { tick(); return caller(fn, 'Array.from')(item, i); }));
      },
    }, undefined, args => {
      if (args.length !== 1 || typeof args[0] !== 'number') return array(args);
      if (!Number.isInteger(args[0]) || args[0] < 0 || args[0] > 100_000) stop('LimitError', '配列の長さが正しくないか、長すぎます。');
      return array(Array(args[0]).fill(undefined));
    }),
    String: space('String', { fromCharCode: args => String.fromCharCode(...args.map(toNumber)) }, args => args.length ? toText(args[0]) : ''),
    Number: space('Number', { isInteger: numeric('isInteger'), isFinite: numeric('isFinite'), isNaN: numeric('isNaN'), isSafeInteger: numeric('isSafeInteger'), MAX_SAFE_INTEGER: Number.MAX_SAFE_INTEGER, MIN_SAFE_INTEGER: Number.MIN_SAFE_INTEGER, EPSILON: Number.EPSILON,
      parseInt: ([text, base]) => parseInt(toText(text), base === undefined ? undefined : count(base)), parseFloat: ([text]) => parseFloat(toText(text)) }, args => args.length ? toNumber(args[0]) : 0),
    Boolean: space('Boolean', {}, ([value]) => truthy(value)),
    parseInt: method('parseInt', ([text, base]) => parseInt(toText(text), base === undefined ? undefined : count(base))), parseFloat: method('parseFloat', ([text]) => parseFloat(toText(text))),
    isNaN: method('isNaN', ([value]) => Number.isNaN(toNumber(value))), isFinite: method('isFinite', ([value]) => Number.isFinite(toNumber(value))),
    structuredClone: method('structuredClone', ([value]) => (function clone(item) { take(1); return item instanceof Arr ? array(item.items.map(clone)) : item?.constructor === Rec ? record([...item.map].map(([key, inner]) => [key, clone(inner)])) : isObject(item) ? typeError('配列とオブジェクトだけを写せます。') : item; })(value)),
    Map: space('Map', {}, null, ([items]) => { const made = new Keyed('Map'); if (items !== undefined && items !== null) for (const pair of iterate(items)) { take(2); const [key, value] = iterate(pair); made.data.set(key, value); } return made; }),
    Set: space('Set', {}, null, ([items]) => { const made = new Keyed('Set'); if (items !== undefined && items !== null) for (const item of iterate(items)) { take(1); made.data.add(item); } return made; }),
    Date: space('Date', { parse: ([text]) => parseTime(toText(text)), UTC: args => Date.UTC(...args.map(toNumber)), now: () => typeError('Date.now は使えません。', '今の時刻は、引数で渡されます。') }, null, args => {
      if (args.length !== 1) typeError(args.length ? 'new Date に、年と月を別々には渡せません。' : 'new Date() で今の時刻は取れません。', args.length ? 'Date.UTC(年, 月 - 1, 日) を使ってください。' : '今の時刻は、引数で渡されます。');
      const [value] = args;
      return new DateValue(value instanceof DateValue ? value.time : typeof value === 'string' ? parseTime(value) : new Date(toNumber(value)).getTime());
    }),
    RegExp: space('RegExp', {}, null, ([body, flags]) => new Regex(compilePattern(toText(body), flags === undefined ? '' : toText(flags)))),
    Error: errorSpace('Error'), TypeError: errorSpace('TypeError'), RangeError: errorSpace('RangeError'), SyntaxError: errorSpace('SyntaxError'),
  };
  const globals = new Scope(null);
  for (const [name, value] of Object.entries(builtins)) declare(globals, name, value, true);

  // 式 -----------------------------------------------------------------
  function calculate(operator, left, right) {
    switch (operator) {
      case '===': return left === right;
      case '!==': return left !== right;
      case '==': return loose(left, right);
      case '!=': return !loose(left, right);
      case '+': {
        const [a, b] = [left, right].map(value => value instanceof DateValue ? show(value) : primitive(value));
        return typeof a === 'string' || typeof b === 'string' ? fresh(String(a) + String(b)) : Number(a) + Number(b);
      }
      case '<': case '>': case '<=': case '>=': {
        const [a, b] = [primitive(left), primitive(right)];
        return operator === '<' ? a < b : operator === '>' ? a > b : operator === '<=' ? a <= b : a >= b;
      }
      case 'in': {
        if (!(right instanceof Rec || right instanceof Arr)) typeError(`in の右には、オブジェクトを書きます。${typeName(right)}があります。`);
        return right instanceof Rec ? right.map.has(keyOf(left)) : isIndex(keyOf(left)) && Number(keyOf(left)) < right.items.length;
      }
    }
    const [a, b] = [toNumber(left), toNumber(right)];
    switch (operator) {
      case '-': return a - b;
      case '*': return a * b;
      case '/': return a / b;
      case '%': return a % b;
      case '**': return a ** b;
      case '&': return a & b;
      case '|': return a | b;
      case '^': return a ^ b;
      case '<<': return a << b;
      case '>>': return a >> b;
      default: return a >>> b;
    }
  }
  const named = (value, node, target) => { if (value instanceof Fn && !value.name && node.type === 'Function' && !node.grouped) value.name = target; return value; };
  const spread = (list, scope) => { const result = []; for (const item of list) { const value = evaluate(item.value, scope); if (item.spread) { const items = iterate(value); take(items.length); for (const inner of items) result.push(inner); } else result.push(value); } return result; };
  const nameOf = node => node.type === 'Name' ? node.name : node.type === 'Member' && node.key.type === 'Literal' ? `${nameOf(node.object) ?? '…'}.${node.key.value}` : undefined;

  function evaluate(node, scope) {
    tick();
    current = node;
    switch (node.type) {
      case 'Literal': return node.value;
      case 'Name': return lookup(node.name, scope).value;
      case 'Template': return fresh(node.parts.map((part, i) => i % 2 ? toText(evaluate(part, scope)) : part).join(''));
      case 'Regex': return new Regex(compilePattern(node.body, node.flags));
      case 'Array': return array(spread(node.items, scope));
      case 'Object': {
        const rec = new Rec();
        for (const item of node.items) {
          if (item.spread) { const value = evaluate(item.value, scope); if (value !== undefined && value !== null) for (const [key, inner] of entriesOf(value, '…')) { take(2); rec.map.set(key, inner); } continue; }
          const key = keyOf(evaluate(item.key, scope));
          take(2);
          rec.map.set(key, named(evaluate(item.value, scope), item.value, key));
        }
        return rec;
      }
      case 'Function': return new Fn(node, scope, node.name ?? null);
      case 'Logical': {
        const left = evaluate(node.left, scope);
        return (node.operator === '&&' ? truthy(left) : node.operator === '||' ? !truthy(left) : left === undefined || left === null) ? evaluate(node.right, scope) : left;
      }
      case 'Binary': {
        const left = evaluate(node.left, scope);
        const right = evaluate(node.right, scope);
        current = node;
        return calculate(node.operator, left, right);
      }
      case 'Conditional': return evaluate(truthy(evaluate(node.test, scope)) ? node.yes : node.no, scope);
      case 'Unary': {
        if (node.operator === 'typeof') {
          if (node.value.type === 'Name' && !scope.find(node.value.name)) return 'undefined';
          const value = evaluate(node.value, scope);
          return callable(value) ? 'function' : value === null ? 'object' : typeof value;
        }
        if (node.operator === 'delete') {
          const object = evaluate(node.value.object, scope);
          const key = keyOf(evaluate(node.value.key, scope));
          if (!(object instanceof Rec)) typeError('delete で消せるのは、オブジェクトの項目だけです。', '配列から除くときは filter か splice を使います。');
          object.map.delete(key);
          return true;
        }
        const value = evaluate(node.value, scope);
        return node.operator === '!' ? !truthy(value) : node.operator === '-' ? -toNumber(value) : node.operator === '+' ? toNumber(value) : node.operator === '~' ? ~toNumber(value) : undefined;
      }
      case 'Update': {
        const place = reference(node.target, scope);
        const before = toNumber(place.get());
        const after = node.operator === '++' ? before + 1 : before - 1;
        current = node;
        place.set(after);
        return node.prefix ? after : before;
      }
      case 'Assign': {
        if (node.operator === '=') {
          if (node.target.type === 'Member') {
            const object = evaluate(node.target.object, scope);
            const key = evaluate(node.target.key, scope);
            const value = evaluate(node.value, scope);
            setMember(object, key, value, node.target);
            return value;
          }
          const value = named(evaluate(node.value, scope), node.value, node.target.name);
          assign(node.target, value, scope);
          return value;
        }
        const place = reference(node.target, scope);
        const before = place.get();
        const operator = node.operator.slice(0, -1);
        if (['&&', '||', '??'].includes(operator)) {
          if (!(operator === '&&' ? truthy(before) : operator === '||' ? !truthy(before) : before === undefined || before === null)) return before;
          const value = evaluate(node.value, scope);
          place.set(value);
          return value;
        }
        const right = evaluate(node.value, scope);
        current = node;
        const value = calculate(operator, before, right);
        place.set(value);
        return value;
      }
      case 'Chain': { const value = evaluate(node.value, scope); return value === SHORT ? undefined : value; }
      case 'Member': {
        const object = evaluate(node.object, scope);
        if (object === SHORT || (node.optional && (object === undefined || object === null))) return SHORT;
        return getMember(object, evaluate(node.key, scope), node);
      }
      case 'Call': {
        const fn = evaluate(node.callee, scope);
        if (fn === SHORT || (node.optional && (fn === undefined || fn === null))) return SHORT;
        const args = spread(node.args, scope);
        current = node;
        return invoke(fn, args, nameOf(node.callee));
      }
      case 'New': {
        const made = lookup(node.name, scope).value;
        const args = spread(node.args, scope);
        current = node;
        if (!(made instanceof Space) || !made.make) typeError(`new ${node.name} は使えません。`, '関数でオブジェクトを作って返してください。');
        return made.make(args);
      }
    }
    return stop('SyntaxError', 'この書き方は使えません。');
  }
  function reference(target, scope) {
    if (target.type === 'Name') return { get: () => lookup(target.name, scope).value, set: value => assign(target, value, scope) };
    const object = evaluate(target.object, scope);
    const key = evaluate(target.key, scope);
    return { get: () => getMember(object, key, target), set: value => setMember(object, key, value, target) };
  }

  // 文 -----------------------------------------------------------------
  function namesIn(target, list = []) {
    if (target.type === 'Name') list.push(target.name);
    else for (const item of target.items ?? []) if (item) namesIn(item.target, list);
    return list;
  }
  function hoist(body, scope) {
    for (const node of body) {
      if (node.type === 'Declare') {
        for (const { target } of node.list) for (const name of namesIn(target)) {
          if (scope.names.has(name)) throw new CodeError('SyntaxError', `「${name}」は、もう宣言されています。`, node, '値を変えるだけなら、let を外します。');
          scope.names.set(name, { value: undefined, constant: node.constant, ready: false });
        }
      }
      if (node.type === 'FunctionDeclaration') {
        if (scope.names.has(node.name) && !(scope.names.get(node.name).value instanceof Fn)) throw new CodeError('SyntaxError', `「${node.name}」は、もう宣言されています。`, node);
        declare(scope, node.name, new Fn(node, scope, node.name));
      }
    }
  }
  function runList(body, scope) {
    for (const node of body) { const signal = execute(node, scope); if (signal) return signal; }
  }
  function runBlock(node, scope) { hoist(node.body, scope); return runList(node.body, scope); }
  function note(node, scope) {
    if (!trace || trace.length >= 400 || ['Block', 'Empty', 'FunctionDeclaration'].includes(node.type)) return;
    const variables = [];
    const seen = new Set();
    for (let at = scope; at && at !== globals; at = at.parent) {
      for (const [name, slot] of at.names) {
        if (seen.has(name)) continue;
        seen.add(name);
        if (slot.ready && !callable(slot.value)) variables.unshift([name, show(slot.value, 1).slice(0, 160)]);
      }
    }
    trace.push({ line: node.line, variables, logs: logs.length });
  }
  function execute(node, scope) {
    tick();
    current = node;
    note(node, scope);
    switch (node.type) {
      case 'Empty': case 'FunctionDeclaration': return undefined;
      case 'Expression': evaluate(node.value, scope); return undefined;
      case 'Declare':
        for (const { target, value } of node.list) {
          const made = value ? named(evaluate(value, scope), value, target.name) : undefined;
          if (target.type === 'Name') declare(scope, target.name, made, node.constant);
          else destructure(target, made, scope, function put(inner, item) { if (inner.type === 'Name') declare(scope, inner.name, item, node.constant); else destructure(inner, item, scope, put); });
        }
        return undefined;
      case 'Return': return { value: node.value ? evaluate(node.value, scope) : undefined };
      case 'Block': return runBlock(node, new Scope(scope));
      case 'If': return truthy(evaluate(node.test, scope)) ? execute(node.yes, scope) : node.no ? execute(node.no, scope) : undefined;
      case 'For': {
        let inner = new Scope(scope);
        if (node.init) { if (node.init.type === 'Declare') hoist([node.init], inner); execute(node.init, inner); }
        for (;;) {
          tick();
          if (node.test && !truthy(evaluate(node.test, inner))) return undefined;
          const signal = execute(node.body, inner);
          if (signal === BREAK) return undefined;
          if (signal && signal !== CONTINUE) return signal;
          // 関数が、その回の変数を覚えていられるように、1回ごとに入れ物を分ける。
          const copy = new Scope(scope);
          for (const [name, slot] of inner.names) copy.names.set(name, { ...slot });
          inner = copy;
          for (const item of node.steps) evaluate(item, inner);
        }
      }
      case 'DoWhile':
        for (;;) {
          tick();
          const signal = execute(node.body, scope);
          if (signal === BREAK) return undefined;
          if (signal && signal !== CONTINUE) return signal;
          if (!truthy(evaluate(node.test, scope))) return undefined;
        }
      case 'ForEach': {
        const source = evaluate(node.source, scope);
        current = node;
        const items = node.kind === 'in' ? source === undefined || source === null ? [] : entriesOf(source, 'for...in').map(([key]) => key) : iterate(source, 'for...of');
        for (let i = 0; i < items.length; i++) {
          tick();
          const inner = new Scope(scope);
          bind(node.target, items[i], inner, node.constant);
          const signal = execute(node.body, inner);
          if (signal === BREAK) return undefined;
          if (signal && signal !== CONTINUE) return signal;
        }
        return undefined;
      }
      case 'Break': return BREAK;
      case 'Continue': return CONTINUE;
      case 'Throw': throw new Thrown(evaluate(node.value, scope), node);
      case 'Try': {
        let signal;
        let failure;
        const level = depth;
        const attempt = work => { try { signal = work(); failure = undefined; } catch (error) { if (!(error instanceof Thrown)) throw error; failure = error; depth = level; } };
        attempt(() => runBlock(node.body, new Scope(scope)));
        if (failure && node.handler) {
          const { value } = failure;
          attempt(() => { const inner = new Scope(scope); if (node.param) bind(node.param, value, inner); return runBlock(node.handler, new Scope(inner)); });
        }
        if (node.finalizer) { const last = runBlock(node.finalizer, new Scope(scope)); if (last) return last; }
        if (failure) throw failure;
        return signal;
      }
      case 'Switch': {
        const value = evaluate(node.value, scope);
        const inner = new Scope(scope);
        hoist(node.cases.flatMap(item => item.body), inner);
        let from = node.cases.findIndex(item => item.test && evaluate(item.test, inner) === value);
        if (from < 0) from = node.cases.findIndex(item => !item.test);
        for (const item of from < 0 ? [] : node.cases.slice(from)) {
          const signal = runList(item.body, inner);
          if (signal === BREAK) return undefined;
          if (signal) return signal;
        }
        return undefined;
      }
    }
    return undefined;
  }

  // 入口 ---------------------------------------------------------------
  const explain = error => {
    if (error instanceof CodeError) return { name: error.name, message: error.message, line: error.line ?? current?.line ?? null, column: error.column, hint: error.hint };
    if (error instanceof Thrown) {
      const known = error.value instanceof ErrorRec;
      return { name: known ? show(error.value.map.get('name')) : 'Error', message: known ? show(error.value.map.get('message')) : `throw された値: ${show(error.value, 1)}`, line: error.node?.line ?? null, column: error.node?.column ?? null, hint: error.value?.hint ?? null };
    }
    // 深い入れ子で、ブラウザーの呼び出しの上限に先に届いたとき
    if (error instanceof RangeError) return { name: 'LimitError', message: '処理の入れ子が深すぎます。', line: current?.line ?? null, column: null, hint: '自分を呼ぶ関数なら、終わる条件を確かめてください。' };
    throw error;
  };
  const guard = work => {
    steps = memory = depth = 0;
    try { return { code: 'OK', ...work() }; } catch (error) { return { code: 'CODE_ERROR', error: explain(error) }; }
  };
  const main = new Scope(globals);
  const ready = guard(() => { const program = parse(source); hoist(program.body, main); runList(program.body, main); return {}; });
  return {
    ready,
    has: name => main.names.get(name)?.value instanceof Fn,
    call(name, ...args) {
      if (ready.code !== 'OK') return { ...ready, logs: [...logs], steps, trace };
      logs.length = 0;
      if (trace) trace.length = 0;
      const fn = main.names.get(name)?.value;
      if (!(fn instanceof Fn)) return { code: 'CODE_ERROR', logs: [], steps: 0, trace, error: { name: 'ReferenceError', message: `「${name}」という関数がありません。`, line: null, column: null, hint: `function ${name}(input) { … } の名前は変えないでください。` } };
      const result = guard(() => { const value = invoke(fn, args); return { value: toHost(value), text: show(value, 1) }; });
      return { ...result, logs: [...logs], steps, trace };
    },
  };
}

// 教材が関数に渡す道具（模擬の DB など）。中身は教材側の普通の関数で、受け渡しは写しだけ。
export function hostTool(members) {
  const rec = new Rec();
  for (const [name, run] of Object.entries(members)) {
    const native = new Native(name, args => toGuest(run(...args.map(item => toHost(item)))));
    native.host = true; // 道具の中の失敗は、プレイヤーのコードから見えるエラーにする
    rec.map.set(name, native);
  }
  return rec;
}
