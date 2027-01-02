// awk の部分集合。パターン { 処理 }、BEGIN・END、変数、連想配列、if・for・while、print・printf と主な関数に対応する。
// 自作の関数、getline、ファイルへの出力、system() はない。
import { charge, sized } from './budget.mjs';
import { complain, formatText, inputs, options, splitLines, unescape, usage } from './options.mjs';
import { compile, replaceAll } from './regex.mjs';

const STEPS = 500_000;
const KEYWORDS = new Set(['BEGIN', 'END', 'if', 'else', 'while', 'for', 'in', 'do', 'next', 'exit', 'print', 'printf', 'delete', 'break', 'continue']);
const FUNCTIONS = new Set(['length', 'substr', 'index', 'split', 'sub', 'gsub', 'match', 'sprintf', 'toupper', 'tolower', 'int', 'sqrt']);

function tokenize(source) {
  const tokens = [];
  let i = 0;
  const regexAllowed = () => { const last = tokens.at(-1); return !last || !(['number', 'string', 'name'].includes(last.t) || [')', ']', '$'].includes(last.v)); };
  while (i < source.length) {
    const c = source[i];
    const rest = source.slice(i);
    if (c === '#') { while (i < source.length && source[i] !== '\n') i += 1; continue; }
    if (c === '\\' && source[i + 1] === '\n') { i += 2; continue; }
    if (/[ \t\r]/.test(c)) { i += 1; continue; }
    if (c === '\n') { tokens.push({ t: 'op', v: '\n' }); i += 1; continue; }
    let found = /^(\d+\.?\d*([eE][-+]?\d+)?|\.\d+)/.exec(rest);
    if (found) { tokens.push({ t: 'number', v: Number(found[0]) }); i += found[0].length; continue; }
    found = /^[A-Za-z_]\w*/.exec(rest);
    if (found) { tokens.push({ t: KEYWORDS.has(found[0]) ? 'key' : 'name', v: found[0], call: rest[found[0].length] === '(' }); i += found[0].length; continue; }
    if (c === '"') {
      let end = i + 1;
      while (end < source.length && source[end] !== '"') end += source[end] === '\\' ? 2 : 1;
      if (end >= source.length) throw new Error('文字列の " が閉じていません');
      tokens.push({ t: 'string', v: unescape(source.slice(i + 1, end).replaceAll('\\"', '"').replaceAll('\\/', '/')) });
      i = end + 1;
      continue;
    }
    if (c === '/' && regexAllowed()) {
      let end = i + 1;
      while (end < source.length && source[end] !== '/') end += source[end] === '\\' ? 2 : 1;
      if (end >= source.length) throw new Error('正規表現の / が閉じていません');
      tokens.push({ t: 'regex', v: source.slice(i + 1, end).replaceAll('\\/', '/') });
      i = end + 1;
      continue;
    }
    found = /^(\+\+|--|\+=|-=|\*=|\/=|%=|==|<=|>=|!=|!~|&&|\|\||[-+*/%^<>!~?:=,;(){}[\]$|])/.exec(rest);
    if (!found) throw new Error(`syntax error near ${c}`);
    tokens.push({ t: 'op', v: found[0] });
    i += found[0].length;
  }
  return tokens;
}

function parse(source) {
  const tokens = tokenize(source);
  let i = 0;
  const at = v => tokens[i]?.v === v && tokens[i].t !== 'string' && tokens[i].t !== 'regex';
  const bad = () => { throw new Error(`syntax error near ${tokens[i] ? JSON.stringify(tokens[i].v) : 'end of program'}`); };
  const eat = v => { if (!at(v)) return false; i += 1; return true; };
  const need = v => { if (!eat(v)) bad(); };
  const lines = () => { while (at('\n') || at(';')) i += 1; };
  const breaks = () => { while (at('\n')) i += 1; };
  let noIn = 0;
  let noGreater = 0;

  const binary = (next, ops) => () => { let left = next(); while (tokens[i]?.t === 'op' && ops.includes(tokens[i].v)) { const op = tokens[i].v; i += 1; left = { k: 'binary', op, left, right: next() }; } return left; };
  function primary() {
    const token = tokens[i];
    if (!token) bad();
    i += 1;
    if (token.t === 'number' || token.t === 'string') return { k: 'value', v: token.v };
    if (token.t === 'regex') return { k: 'regex', v: compile(token.v, { extended: true }) ?? bad() };
    if (token.v === '(') {
      const kept = [noIn, noGreater];
      [noIn, noGreater] = [0, 0];
      const first = expression();
      const list = [first];
      while (eat(',')) list.push(expression());
      need(')');
      [noIn, noGreater] = kept;
      if (list.length > 1) { if (!eat('in')) return { k: 'tuple', list }; return { k: 'in', keys: list, name: tokens[i++].v }; }
      return { k: 'group', value: first };
    }
    if (token.v === '$') return { k: 'field', index: at('++') || at('--') ? unary() : primary() };
    if (token.v === '-' ) return { k: 'negate', value: power() };
    if (token.v === '+') return { k: 'number', value: power() };
    if (token.v === '!') return { k: 'not', value: unary() };
    if (token.v === '++' || token.v === '--') return { k: 'step', by: token.v === '++' ? 1 : -1, target: primary(), before: true };
    if (token.t !== 'name') { i -= 1; bad(); }
    if (FUNCTIONS.has(token.v)) {
      if (!eat('(')) { if (token.v !== 'length') bad(); return { k: 'call', name: 'length', args: [] }; }
      const args = [];
      if (!at(')')) do { breaks(); args.push(expression()); } while (eat(','));
      need(')');
      return { k: 'call', name: token.v, args };
    }
    if (token.call) throw new Error(`function ${token.v} はこの環境の awk にありません`);
    if (eat('[')) { const keys = [expression()]; while (eat(',')) keys.push(expression()); need(']'); return { k: 'item', name: token.v, keys }; }
    return { k: 'name', name: token.v };
  }
  const postfix = () => { const value = primary(); if (['name', 'item', 'field'].includes(value.k) && (at('++') || at('--'))) { const by = at('++') ? 1 : -1; i += 1; return { k: 'step', by, target: value, before: false }; } return value; };
  const power = () => { const left = postfix(); return eat('^') ? { k: 'binary', op: '^', left, right: unary() } : left; };
  const unary = () => power();
  const product = binary(unary, ['*', '/', '%']);
  const sum = binary(product, ['+', '-']);
  // 続けて書いた式は、文字としてつなぐ。
  function concat() {
    let left = sum();
    while (tokens[i] && (['number', 'string', 'name'].includes(tokens[i].t) || ['$', '(', '!', '++', '--'].includes(tokens[i].v)) && !(tokens[i].t === 'key')) left = { k: 'binary', op: ' ', left, right: sum() };
    return left;
  }
  function comparison() {
    const left = concat();
    const token = tokens[i];
    if (token?.t === 'op' && ['<', '<=', '==', '!=', '>=', '>'].includes(token.v) && !(token.v === '>' && noGreater)) { i += 1; return { k: 'compare', op: token.v, left, right: concat() }; }
    return left;
  }
  const matching = () => { let left = comparison(); while (at('~') || at('!~')) { const not = at('!~'); i += 1; left = { k: 'match', left, right: comparison(), not }; } return left; };
  const member = () => { let left = matching(); while (!noIn && at('in')) { i += 1; left = { k: 'in', keys: [left], name: tokens[i++].v }; } return left; };
  const both = () => { let left = member(); while (eat('&&')) { breaks(); left = { k: 'and', left, right: member() }; } return left; };
  const either = () => { let left = both(); while (eat('||')) { breaks(); left = { k: 'or', left, right: both() }; } return left; };
  function expression() {
    const left = either();
    if (eat('?')) { const yes = expression(); need(':'); return { k: 'choose', test: left, yes, no: expression() }; }
    const op = ['=', '+=', '-=', '*=', '/=', '%='].find(at);
    if (!op) return left;
    if (!['name', 'item', 'field'].includes(left.k)) bad();
    i += 1;
    breaks();
    return { k: 'assign', op: op[0], target: left, value: expression() };
  }

  function simple() {
    if (at('print') || at('printf')) {
      const kind = tokens[i].v;
      i += 1;
      const args = [];
      noGreater += 1;
      if (!at(';') && !at('\n') && !at('}') && tokens[i]) {
        const first = expression();
        args.push(...(first.k === 'tuple' ? first.list : [first]));
        while (eat(',')) { breaks(); args.push(expression()); }
      }
      noGreater -= 1;
      if (at('>') || at('|')) throw new Error('ファイルやコマンドへの出力は、この環境の awk では使えません。シェルの > や | を使ってください');
      return { k: kind, args };
    }
    if (eat('delete')) { const name = tokens[i++].v; if (!eat('[')) return { k: 'delete', name }; const keys = [expression()]; while (eat(',')) keys.push(expression()); need(']'); return { k: 'delete', name, keys }; }
    return { k: 'expression', value: expression() };
  }
  const body = () => { breaks(); if (eat(';')) return { k: 'block', list: [] }; return statement(); };
  function statement() {
    if (eat('{')) return block();
    if (eat('if')) {
      need('(');
      const test = expression();
      need(')');
      const yes = body();
      const kept = i;
      lines();
      if (eat('else')) return { k: 'if', test, yes, no: body() };
      i = kept;
      return { k: 'if', test, yes };
    }
    if (eat('while')) { need('('); const test = expression(); need(')'); return { k: 'loop', test, body: body() }; }
    if (eat('do')) { const inside = body(); lines(); need('while'); need('('); const test = expression(); need(')'); return { k: 'loop', test, body: inside, after: true }; }
    if (eat('for')) {
      need('(');
      if (tokens[i]?.t === 'name' && tokens[i + 1]?.v === 'in' && tokens[i + 3]?.v === ')') { const [name, , array] = tokens.slice(i, i + 3).map(token => token.v); i += 4; return { k: 'each', name, array, body: body() }; }
      const first = at(';') ? null : simple();
      need(';');
      const test = at(';') ? null : expression();
      need(';');
      const step = at(')') ? null : simple();
      need(')');
      return { k: 'for', first, test, step, body: body() };
    }
    let node;
    if (eat('next')) node = { k: 'next' };
    else if (eat('break')) node = { k: 'break' };
    else if (eat('continue')) node = { k: 'continue' };
    else if (eat('exit')) node = { k: 'exit', value: at(';') || at('\n') || at('}') || !tokens[i] ? null : expression() };
    else node = simple();
    if (!at('}') && tokens[i] && !eat(';') && !eat('\n')) bad();
    return node;
  }
  function block() { const list = []; lines(); while (!eat('}')) { if (!tokens[i]) bad(); list.push(statement()); lines(); } return { k: 'block', list }; }

  const rules = [];
  lines();
  while (tokens[i]) {
    const rule = { kind: 'line' };
    if (eat('BEGIN')) rule.kind = 'begin';
    else if (eat('END')) rule.kind = 'end';
    else if (!at('{')) { rule.test = expression(); if (eat(',')) rule.until = expression(); }
    if (eat('{')) rule.body = block();
    else if (rule.kind !== 'line') bad();
    rules.push(rule);
    lines();
  }
  return rules;
}

const looksNumeric = text => /^\s*[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?\s*$/.test(text);
// 入力から来た文字は、数に見えれば数として比べる（strnum）。
class Input { constructor(text) { this.text = text; } }
const isNumber = value => typeof value === 'number' || (value instanceof Input && looksNumeric(value.text));
const toNumber = value => typeof value === 'number' ? value : value === undefined ? 0 : Number.parseFloat(/^\s*[-+]?(\d+\.?\d*|\.\d+)?([eE][-+]?\d+)?/.exec(value instanceof Input ? value.text : value)[0]) || 0;
const toText = value => value === undefined ? '' : value instanceof Input ? value.text : typeof value === 'string' ? value
  : Number.isInteger(value) ? String(value + 0) : String(Number(value.toPrecision(6)));
const isTrue = value => value instanceof Input ? (looksNumeric(value.text) ? Number(value.text) !== 0 : value.text !== '') : typeof value === 'number' ? value !== 0 : Boolean(value);
class Signal { constructor(kind, code = 0) { this.kind = kind; this.code = code; } }

function execute(rules, files, variables, write) {
  const scalars = { NR: 0, FNR: 0, NF: 0, FS: ' ', OFS: ' ', ORS: '\n', RS: '\n', FILENAME: '', SUBSEP: '\x1c', ...variables };
  const arrays = {};
  let fields = [''];
  let steps = 0;
  const spend = () => { if ((steps += 1) > STEPS) throw new Error('処理の量が多すぎます。終わらない繰り返しがないか確かめてください'); charge(50); };
  const full = value => { const text = toText(value); charge(text.length * 5); return text; };
  const array = name => (arrays[name] ??= new Map());
  const key = keys => keys.map(item => full(evaluate(item))).join(toText(scalars.SUBSEP));
  const cache = new Map();
  const regexOf = value => { const text = toText(value); if (!cache.has(text)) cache.set(text, compile(text, { extended: true })); const regex = cache.get(text); if (!regex) throw new Error(`正規表現を読めません: ${text}`); return regex; };
  const splitBy = (text, separator) => {
    if (separator === ' ') return text.trim() === '' ? [] : text.trim().split(/[ \t\n]+/);
    if (text === '') return [];
    if (separator.length === 1 && separator !== '\\') return text.split(separator);
    const regex = regexOf(separator);
    const chars = [...text];
    const list = [];
    let from = 0;
    for (let found = regex.exec(chars, 0); found; found = regex.exec(chars, from)) { if (found.end === found.index) break; list.push(chars.slice(from, found.index).join('')); from = found.end; }
    return [...list, chars.slice(from).join('')];
  };
  const load = line => { charge(line.length * 5); const list = splitBy(line, toText(scalars.FS)).map(item => new Input(item)); fields = [new Input(line), ...list]; scalars.NF = list.length; };
  const rebuild = () => { charge(fields.length * 50); fields[0] = sized(fields.slice(1).map(toText).join(toText(scalars.OFS))); };
  const read = node => node.k === 'name' ? scalars[node.name] : node.k === 'item' ? array(node.name).get(key(node.keys)) : fields[toNumber(evaluate(node.index))];
  const assign = (node, value) => {
    if (node.k === 'name') {
      scalars[node.name] = value;
      if (node.name === 'NF') { const count = Math.min(Math.max(0, toNumber(value)), 1000); while (fields.length <= count) fields.push(''); fields.length = count + 1; rebuild(); }
    } else if (node.k === 'item') array(node.name).set(key(node.keys), value);
    else {
      const index = toNumber(evaluate(node.index));
      if (index < 0 || index > 1000) throw new Error('列の番号が範囲の外です');
      if (index === 0) load(toText(value));
      else { while (fields.length <= index) fields.push(''); fields[index] = value; scalars.NF = fields.length - 1; rebuild(); }
    }
    return value;
  };
  const calculate = (op, a, b) => {
    if ((op === '/' || op === '%') && b === 0) throw new Error('division by zero');
    return op === '+' ? a + b : op === '-' ? a - b : op === '*' ? a * b : op === '/' ? a / b : op === '%' ? a % b : a ** b;
  };
  const compare = (op, a, b) => {
    const numeric = (isNumber(a) || a === undefined) && (isNumber(b) || b === undefined);
    const [x, y] = numeric ? [toNumber(a), toNumber(b)] : [toText(a), toText(b)];
    return ({ '<': x < y, '<=': x <= y, '==': x === y, '!=': x !== y, '>': x > y, '>=': x >= y })[op] ? 1 : 0;
  };
  const regexArgument = node => node.k === 'regex' ? node.v : regexOf(evaluate(node));
  const functions = {
    length: ([node]) => node?.k === 'name' && arrays[node.name] ? arrays[node.name].size : [...toText(node ? evaluate(node) : fields[0])].length,
    substr: ([text, from, count]) => { const start = Math.round(toNumber(evaluate(from))); const end = count ? start + Math.round(toNumber(evaluate(count))) : Infinity; return [...full(evaluate(text))].filter((_, n) => n + 1 >= start && n + 1 < end).join(''); },
    index: ([text, part]) => full(evaluate(text)).indexOf(full(evaluate(part))) + 1,
    split: ([text, target, separator]) => {
      const list = splitBy(full(evaluate(text)), separator ? (separator.k === 'regex' ? (() => { throw new Error('split の区切りは " " で書いてください'); })() : full(evaluate(separator))) : toText(scalars.FS));
      arrays[target.name] = new Map(list.map((item, n) => [String(n + 1), new Input(item)]));
      return list.length;
    },
    match: ([text, pattern]) => { const found = regexArgument(pattern).exec(full(evaluate(text))); scalars.RSTART = found ? found.index + 1 : 0; scalars.RLENGTH = found ? found.end - found.index : -1; return scalars.RSTART; },
    sprintf: ([format, ...args]) => formatText(full(evaluate(format)), args.map(arg => plain(evaluate(arg))), { repeat: false }).text,
    toupper: ([text]) => full(evaluate(text)).toUpperCase(),
    tolower: ([text]) => full(evaluate(text)).toLowerCase(),
    int: ([value]) => Math.trunc(toNumber(evaluate(value))),
    sqrt: ([value]) => Math.sqrt(toNumber(evaluate(value))),
  };
  const substitute = all => ([pattern, replacement, target = { k: 'field', index: { k: 'value', v: 0 } }]) => {
    const template = full(evaluate(replacement));
    const done = replaceAll(regexArgument(pattern), full(read(target)), match => template.replace(/\\\\|\\&|&/g, item => item === '&' ? match.groups[0] : item.slice(1)), { all });
    if (done.count) assign(target, done.text);
    return done.count;
  };
  functions.sub = substitute(false);
  functions.gsub = substitute(true);
  const plain = value => typeof value === 'number' ? value : toText(value);

  function evaluate(node) {
    spend();
    switch (node.k) {
      case 'value': return node.v;
      case 'group': return evaluate(node.value);
      case 'regex': return node.v.test(toText(fields[0])) ? 1 : 0;
      case 'name': case 'item': case 'field': return read(node);
      case 'negate': return -toNumber(evaluate(node.value));
      case 'number': return toNumber(evaluate(node.value));
      case 'not': return isTrue(evaluate(node.value)) ? 0 : 1;
      case 'and': return isTrue(evaluate(node.left)) && isTrue(evaluate(node.right)) ? 1 : 0;
      case 'or': return isTrue(evaluate(node.left)) || isTrue(evaluate(node.right)) ? 1 : 0;
      case 'choose': return evaluate(isTrue(evaluate(node.test)) ? node.yes : node.no);
      case 'compare': return compare(node.op, evaluate(node.left), evaluate(node.right));
      case 'match': return (node.right.k === 'regex' ? node.right.v : regexOf(evaluate(node.right))).test(full(evaluate(node.left))) !== node.not ? 1 : 0;
      case 'in': return array(node.name).has(key(node.keys)) ? 1 : 0;
      case 'binary': { const left = evaluate(node.left); const right = evaluate(node.right); return node.op === ' ' ? sized(toText(left) + toText(right)) : calculate(node.op, toNumber(left), toNumber(right)); }
      case 'assign': { const value = evaluate(node.value); return assign(node.target, node.op === '=' ? value : calculate(node.op, toNumber(read(node.target)), toNumber(value))); }
      case 'step': { const old = toNumber(read(node.target)); assign(node.target, old + node.by); return node.before ? old + node.by : old; }
      case 'call': return functions[node.name](node.args);
      default: throw new Error('式の書き方に誤りがあります');
    }
  }
  const loop = body => { try { run(body); } catch (signal) { if (!(signal instanceof Signal) || !['break', 'continue'].includes(signal.kind)) throw signal; return signal.kind === 'continue'; } return true; };
  function run(node) {
    spend();
    switch (node.k) {
      case 'block': node.list.forEach(run); break;
      case 'expression': evaluate(node.value); break;
      case 'print': write((node.args.length ? node.args.map(arg => full(evaluate(arg))).join(toText(scalars.OFS)) : toText(fields[0])) + toText(scalars.ORS)); break;
      case 'printf': write(functions.sprintf(node.args)); break;
      case 'if': if (isTrue(evaluate(node.test))) run(node.yes); else if (node.no) run(node.no); break;
      case 'loop': if (node.after && !loop(node.body)) break; while (isTrue(evaluate(node.test))) if (!loop(node.body)) break; break;
      case 'for': if (node.first) run(node.first); while (!node.test || isTrue(evaluate(node.test))) { if (!loop(node.body)) break; if (node.step) run(node.step); } break;
      case 'each': for (const item of [...array(node.array).keys()]) { scalars[node.name] = new Input(item); if (!loop(node.body)) break; } break;
      case 'delete': if (node.keys) array(node.name).delete(key(node.keys)); else array(node.name).clear(); break;
      case 'exit': throw new Signal('exit', node.value ? toNumber(evaluate(node.value)) : 0);
      default: throw new Signal(node.k);
    }
  }
  let code = 0;
  const phase = action => { try { action(); return true; } catch (signal) { if (!(signal instanceof Signal)) throw signal; if (signal.kind === 'exit') { code = signal.code; return false; } return true; } };
  const active = new Set();
  const main = () => {
    for (const file of files()) {
      scalars.FNR = 0;
      scalars.FILENAME = file.name === '-' ? '' : file.name;
      for (const line of splitLines(file.text)) {
        scalars.NR += 1;
        scalars.FNR += 1;
        load(line);
        const going = phase(() => {
          for (const rule of rules.filter(item => item.kind === 'line')) {
            let hit = active.has(rule) || !rule.test || isTrue(evaluate(rule.test));
            if (rule.until && hit) { if (isTrue(evaluate(rule.until))) active.delete(rule); else active.add(rule); hit = true; }
            if (!hit) continue;
            if (rule.body) run(rule.body); else write(toText(fields[0]) + toText(scalars.ORS));
          }
        });
        if (!going) return false;
      }
    }
    return true;
  };
  const begun = phase(() => rules.filter(rule => rule.kind === 'begin').forEach(rule => run(rule.body)));
  if (begun && rules.some(rule => rule.kind !== 'begin')) main();
  if (begun) phase(() => rules.filter(rule => rule.kind === 'end').forEach(rule => run(rule.body)));
  return code;
}

export function awk(ctx, args, io) {
  // プログラムより後ろの引数は、- で始まってもオプションではない。
  const { opts, values, rest, bad } = options(args, 'F:v:f:', { 'field-separator': 'F', assign: 'v', file: 'f' });
  if (bad) return usage(io, 'awk', bad);
  const variables = {};
  if (opts.F !== undefined) variables.FS = opts.F === 't' ? '\t' : unescape(opts.F);
  for (const item of values.v ?? []) { const [, name, value] = /^([A-Za-z_]\w*)=([^]*)$/.exec(item) ?? []; if (!name) return usage(io, 'awk', `-v ${item}`); variables[name] = new Input(unescape(value)); }
  let source = rest.shift();
  if (opts.f) { if (source !== undefined) rest.unshift(source); const read = inputs(ctx, io, 'awk', [opts.f]); if (read.code) return 2; source = read.files[0].text; }
  if (source === undefined) return usage(io, 'awk', 'プログラムがありません');
  let trouble = 0;
  try {
    const code = execute(parse(source), () => { const read = inputs(ctx, io, 'awk', rest); trouble = read.code; return read.files; }, variables, text => io.out.write(text));
    return code || (trouble ? 2 : 0);
  } catch (error) {
    if (!(error instanceof Error) || error.constructor !== Error || error.shellMessage) throw error;
    return complain(io, 'awk', error.message, 2);
  }
}
