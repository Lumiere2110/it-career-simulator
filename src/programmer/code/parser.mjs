// JavaScript の一部を読む構文解析。eval も Function も使わない。使える書き方は docs/CODE-RUNNER.md。
export class CodeError extends Error {
  constructor(name, message, at, hint) {
    super(message);
    this.name = name;
    this.line = at?.line ?? null;
    this.column = at?.column ?? null;
    this.hint = hint ?? null;
  }
}

const PUNCTUATORS = ['>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.',
  '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '**', '{', '}', '(', ')', '[', ']', ';', ',', '<', '>', '+', '-', '*', '/', '%',
  '&', '|', '^', '!', '~', '?', ':', '=', '.'];
const KEYWORDS = new Set(['let', 'const', 'function', 'return', 'if', 'else', 'for', 'while', 'do', 'break', 'continue', 'switch', 'case', 'default',
  'throw', 'try', 'catch', 'finally', 'true', 'false', 'null', 'typeof', 'new', 'delete', 'in', 'of', 'void']);
const REFUSED = {
  var: 'let か const を使ってください。', class: 'この練習環境では、オブジェクトと関数で書いてください。', this: '引数で受け取った値を使ってください。',
  async: '結果はそのまま受け取れます。async と await は要りません。', await: '結果はそのまま受け取れます。await を消してください。',
  import: '必要な物は引数で渡されます。', export: '関数を書くだけで使われます。', yield: '配列を作って返してください。',
  with: '', super: '', enum: '', instanceof: 'typeof か Array.isArray を使ってください。', debugger: '「1行ずつ動かす」を使ってください。',
};
const FULL_WIDTH = /[（）｛｝［］；：，．＝＋－＊／＜＞！？＂＇｀“”‘’　]/;
const ESCAPES = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' };

function tokenize(source) {
  const tokens = [];
  let index = 0;
  let line = 1;
  let start = 0;
  let newline = false;
  const here = (at = index) => ({ line, column: at - start + 1 });
  const fail = (message, hint, at = here()) => { throw new CodeError('SyntaxError', message, at, hint); };
  const add = (type, value, at, extra) => { tokens.push({ type, value, ...at, newline, end: index, ...extra }); newline = false; };
  const regexAllowed = () => {
    const last = tokens.at(-1);
    return !last || (last.type === 'punct' ? ![')', ']', '}'].includes(last.value) : last.type === 'keyword' && !['true', 'false', 'null'].includes(last.value));
  };
  function escape() {
    const at = here();
    const char = source[index++];
    if (char === 'u') {
      const match = /^(?:\{([0-9a-fA-F]{1,6})\}|([0-9a-fA-F]{4}))/.exec(source.slice(index, index + 8));
      const code = match && parseInt(match[1] ?? match[2], 16);
      if (!match || code > 0x10ffff) fail('\\u の後の文字コードが正しくありません。', undefined, at);
      index += match[0].length;
      return String.fromCodePoint(code);
    }
    if (char === 'x') {
      const code = source.slice(index, index + 2);
      if (!/^[0-9a-fA-F]{2}$/.test(code)) fail('\\x の後の文字コードが正しくありません。', undefined, at);
      index += 2;
      return String.fromCharCode(parseInt(code, 16));
    }
    if (char === '\n') { line++; start = index; return ''; }
    return ESCAPES[char] ?? char ?? '';
  }
  // テンプレート文字列。${ } の中は、対応する } までをもう一度読む。
  function template(at) {
    const parts = [];
    let text = '';
    index++;
    for (;;) {
      const char = source[index];
      if (char === undefined) fail('` で始まる文字列が閉じていません。', '終わりにも ` を付けます。', at);
      if (char === '`') { index++; break; }
      if (char === '\\') { index++; text += escape(); continue; }
      if (char === '$' && source[index + 1] === '{') {
        const open = here();
        index += 2;
        const from = tokens.length;
        const outer = newline;
        newline = false;
        scan('}');
        if (source[index] !== '}') fail('${ が } で閉じていません。', undefined, open);
        const inner = tokens.splice(from);
        inner.push({ type: 'end', value: '', ...here(), newline: false, end: index });
        newline = outer;
        index++;
        parts.push(text, inner);
        text = '';
        continue;
      }
      if (char === '\n') { line++; start = index + 1; }
      text += char;
      index++;
    }
    parts.push(text);
    add('template', parts, at);
  }
  function scan(until) {
    let depth = 0;
    while (index < source.length) {
      const char = source[index];
      if (char === '\n') { index++; line++; start = index; newline = true; continue; }
      if (char === ' ' || char === '\t' || char === '\r') { index++; continue; }
      if (char === '/' && source[index + 1] === '/') { while (index < source.length && source[index] !== '\n') index++; continue; }
      if (char === '/' && source[index + 1] === '*') {
        const at = here();
        const close = source.indexOf('*/', index + 2);
        if (close < 0) fail('/* で始まるコメントが閉じていません。', '終わりに */ を付けます。', at);
        for (; index < close + 2; index++) if (source[index] === '\n') { line++; start = index + 1; newline = true; }
        continue;
      }
      if (until && char === until && depth === 0) return;
      const at = here();
      if (/[0-9]/.test(char) || (char === '.' && /[0-9]/.test(source[index + 1] ?? ''))) {
        const match = /^(?:0[xX][0-9a-fA-F]+|0[bB][01]+|(?:\d[\d_]*\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/.exec(source.slice(index, index + 64));
        index += match[0].length;
        if (/[A-Za-z0-9_$]/.test(source[index] ?? '') || /_$|__|^0\d/.test(match[0])) fail('数の書き方が正しくありません。', '変数の名前は、数字で始められません。', at);
        add('number', Number(match[0].replaceAll('_', '')), at);
        continue;
      }
      if (/[\p{L}_$]/u.test(char)) {
        const match = /^[\p{L}\p{N}_$]+/u.exec(source.slice(index));
        index += match[0].length;
        add(KEYWORDS.has(match[0]) ? 'keyword' : 'name', match[0], at);
        continue;
      }
      if (char === '"' || char === "'") {
        let text = '';
        index++;
        while (source[index] !== char) {
          if (source[index] === undefined || source[index] === '\n') fail(`${char} で始まる文字列が閉じていません。`, `行の終わりまでに、もう1つ ${char} を付けます。`, at);
          if (source[index] === '\\') { index++; text += escape(); } else text += source[index++];
        }
        index++;
        add('string', text, at);
        continue;
      }
      if (char === '`') { template(at); continue; }
      if (char === '/' && regexAllowed()) {
        let body = '';
        let inClass = false;
        index++;
        for (;;) {
          const next = source[index];
          if (next === undefined || next === '\n') fail('/ で始まる正規表現が閉じていません。', undefined, at);
          if (next === '/' && !inClass) break;
          if (next === '[') inClass = true;
          if (next === ']') inClass = false;
          if (next === '\\') body += source[index++];
          body += source[index++];
        }
        index++;
        const flags = /^[a-z]*/.exec(source.slice(index))[0];
        index += flags.length;
        add('regex', { body, flags }, at);
        continue;
      }
      const found = PUNCTUATORS.find(item => source.startsWith(item, index));
      // a?.5:1 は、条件演算子と小数。
      const value = found === '?.' && /[0-9]/.test(source[index + 2] ?? '') ? '?' : found;
      if (!value) {
        fail(`「${char}」は、ここでは使えない文字です。`, FULL_WIDTH.test(char) ? '全角の記号か空白が混ざっています。半角に直してください。' : undefined, at);
      }
      if (value === '{') depth++;
      if (value === '}') depth--;
      index += value.length;
      add('punct', value, at);
    }
  }
  scan(null);
  add('end', '', here());
  return tokens;
}

const BINARY = { '??': 1, '||': 2, '&&': 3, '|': 4, '^': 5, '&': 6, '==': 7, '!=': 7, '===': 7, '!==': 7, '<': 8, '>': 8, '<=': 8, '>=': 8, in: 8, '<<': 9, '>>': 9, '>>>': 9,
  '+': 10, '-': 10, '*': 11, '/': 11, '%': 11, '**': 12 };
const ASSIGN = new Set(['=', '+=', '-=', '*=', '/=', '%=', '**=', '&&=', '||=', '??=', '&=', '|=', '^=', '<<=', '>>=', '>>>=']);

export function parse(source) {
  if (typeof source !== 'string' || source.length > 32768) throw new CodeError('SyntaxError', 'コードは 32,768 文字までです。');
  let tokens = tokenize(source);
  let position = 0;
  let depth = 0;
  let loops = 0;
  let switches = 0;
  let functions = 0;
  let noIn = false;
  let stepping = false; // for の3つ目の所では、カンマで続けられる
  const peek = (offset = 0) => tokens[Math.min(position + offset, tokens.length - 1)];
  const next = () => { const token = peek(); if (position < tokens.length - 1) position++; return token; };
  const at = token => ({ line: token.line, column: token.column });
  const is = (value, offset = 0) => { const token = peek(offset); return (token.type === 'punct' || token.type === 'keyword') && token.value === value; };
  const eat = value => is(value) && next();
  const describe = token => token.type === 'end' ? 'コードの終わり' : `「${token.type === 'string' ? '文字列' : token.type === 'template' ? '文字列' : token.type === 'regex' ? '正規表現' : token.value}」`;
  const fail = (message, token = peek(), hint) => { throw new CodeError('SyntaxError', message, at(token), hint); };
  const expect = (value, why) => eat(value) || fail(`${why ?? ''}「${value}」が要りますが、${describe(peek())}があります。`, peek(),
    [')', '}', ']'].includes(value) ? 'かっこの数がそろっているか、確かめてください。' : undefined);
  const nest = work => {
    if (++depth > 120) fail('入れ子が深すぎます。関数に分けてください。');
    try { return work(); } finally { depth--; }
  };
  const refuse = token => {
    if (token.type === 'name' && Object.hasOwn(REFUSED, token.value)) fail(`「${token.value}」は、この練習環境では使えません。`, token, REFUSED[token.value] || undefined);
  };
  const identifier = why => {
    const token = next();
    refuse(token);
    if (token.type !== 'name') fail(`${why}の名前が要りますが、${describe(token)}があります。`, token, token.type === 'keyword' ? `「${token.value}」は特別な言葉なので、名前には使えません。` : undefined);
    return token.value;
  };
  function endStatement() {
    if (eat(';') || is('}') || peek().type === 'end' || peek().newline) return;
    const token = peek();
    fail(`文の区切りがありません。${describe(token)}の前を確かめてください。`, token, 'セミコロン（;）や演算子、カンマを書き忘れていないかを見てください。');
  }

  // 分割代入を含む、値の受け取り方
  function pattern(why = '変数') {
    return nest(() => {
      const start = peek();
      if (eat('[')) {
        const items = [];
        while (!is(']')) {
          if (is(',')) { next(); items.push(null); continue; }
          if (eat('...')) { items.push({ rest: true, target: pattern(why) }); break; }
          items.push(withDefault(why));
          if (!is(']')) expect(',');
        }
        expect(']');
        return { type: 'ArrayPattern', items, ...at(start) };
      }
      if (eat('{')) {
        const items = [];
        while (!is('}')) {
          if (eat('...')) { items.push({ rest: true, target: pattern(why) }); break; }
          const { key, name } = propertyKey();
          if (eat(':')) items.push({ key, ...withDefault(why) });
          else {
            if (!name) fail('「:」が要ります。');
            items.push({ key, target: { type: 'Name', name, ...at(start) }, fallback: eat('=') ? assignment() : null });
          }
          if (!is('}')) expect(',');
        }
        expect('}');
        return { type: 'ObjectPattern', items, ...at(start) };
      }
      return { type: 'Name', name: identifier(why), ...at(start) };
    });
  }
  const withDefault = why => ({ target: pattern(why), fallback: eat('=') ? assignment() : null });

  function propertyKey() {
    const token = next();
    if (token.type === 'punct' && token.value === '[') {
      const key = allowIn(assignment);
      expect(']');
      return { key };
    }
    if (token.type === 'string' || token.type === 'number') return { key: { type: 'Literal', value: String(token.value), ...at(token) } };
    if (token.type === 'name' || token.type === 'keyword') {
      return { key: { type: 'Literal', value: token.value, ...at(token) }, name: token.type === 'name' ? (refusable(token), token.value) : null };
    }
    return fail(`項目の名前が要りますが、${describe(token)}があります。`, token);
  }
  const refusable = token => { if (Object.hasOwn(REFUSED, token.value) && !is(':') && !is('(')) refuse(token); };
  const allowIn = work => { const before = noIn; noIn = false; try { return work(); } finally { noIn = before; } };

  function parameters() {
    const params = [];
    expect('(');
    while (!is(')')) {
      if (eat('...')) { params.push({ rest: true, target: pattern('引数') }); break; }
      params.push(withDefault('引数'));
      if (!is(')')) expect(',');
    }
    expect(')');
    return params;
  }
  function functionBody() {
    const before = [loops, switches];
    loops = switches = 0;
    functions++;
    try { return allowIn(block); } finally { functions--; [loops, switches] = before; }
  }

  function block() {
    const start = expect('{');
    const body = [];
    while (!is('}')) {
      if (peek().type === 'end') fail('「{」が閉じていません。', start, '対応する「}」を書いてください。');
      body.push(statement());
    }
    next();
    return { type: 'Block', body, ...at(start) };
  }

  function declaration(needsValue) {
    const start = next();
    const list = [];
    do {
      const target = pattern();
      const value = eat('=') ? assignment() : null;
      if (needsValue && !value && (start.value === 'const' || target.type !== 'Name')) fail(start.value === 'const' ? 'const には、はじめの値が要ります。' : '分割代入には、元の値が要ります。', peek(), start.value === 'const' ? '後で値を入れるときは let を使います。' : undefined);
      list.push({ target, value });
    } while (eat(','));
    return { type: 'Declare', constant: start.value === 'const', list, ...at(start) };
  }

  function statement() {
    return nest(() => {
      const start = peek();
      const where = at(start);
      if (start.type === 'name') refuse(start);
      if (is('{')) return block();
      if (eat(';')) return { type: 'Empty', ...where };
      if (is('let') || is('const')) { const node = declaration(true); endStatement(); return node; }
      if (is('function')) {
        next();
        const name = identifier('関数');
        return { type: 'FunctionDeclaration', name, params: parameters(), body: functionBody(), ...where };
      }
      if (eat('return')) {
        if (!functions) fail('return は、関数の中だけで使えます。', start);
        const value = is(';') || is('}') || peek().type === 'end' || peek().newline ? null : expression();
        endStatement();
        return { type: 'Return', value, ...where };
      }
      if (eat('if')) {
        expect('(', 'if の後に');
        const test = expression();
        expect(')');
        const yes = statement();
        return { type: 'If', test, yes, no: eat('else') ? statement() : null, ...where };
      }
      if (eat('while')) {
        expect('(', 'while の後に');
        const test = expression();
        expect(')');
        return { type: 'For', init: null, test, steps: [], body: loop(), ...where };
      }
      if (eat('do')) {
        const body = loop();
        expect('while', 'do の終わりに');
        expect('(');
        const test = expression();
        expect(')');
        eat(';');
        return { type: 'DoWhile', test, body, ...where };
      }
      if (eat('for')) return forStatement(where);
      if (eat('break')) {
        if (!loops && !switches) fail('break は、繰り返しか switch の中だけで使えます。', start);
        endStatement();
        return { type: 'Break', ...where };
      }
      if (eat('continue')) {
        if (!loops) fail('continue は、繰り返しの中だけで使えます。', start);
        endStatement();
        return { type: 'Continue', ...where };
      }
      if (eat('throw')) {
        if (peek().newline) fail('throw と同じ行に、投げる値を書いてください。', start);
        const value = expression();
        endStatement();
        return { type: 'Throw', value, ...where };
      }
      if (eat('try')) {
        const body = block();
        let param = null;
        let handler = null;
        if (eat('catch')) {
          if (eat('(')) { param = pattern(); expect(')'); }
          handler = block();
        }
        const finalizer = eat('finally') ? block() : null;
        if (!handler && !finalizer) fail('try の後には、catch か finally が要ります。');
        return { type: 'Try', body, param, handler, finalizer, ...where };
      }
      if (eat('switch')) {
        expect('(');
        const value = expression();
        expect(')');
        expect('{');
        const cases = [];
        switches++;
        while (!eat('}')) {
          const test = eat('default') ? null : (expect('case', 'switch の中に'), expression());
          if (!test && cases.some(item => !item.test)) fail('default は1つだけです。');
          expect(':');
          const body = [];
          while (!is('case') && !is('default') && !is('}')) {
            if (peek().type === 'end') fail('switch が閉じていません。', start);
            body.push(statement());
          }
          cases.push({ test, body });
        }
        switches--;
        return { type: 'Switch', value, cases, ...where };
      }
      if (is('else')) fail('else に対応する if がありません。', start, 'その前の「}」の数を確かめてください。');
      const value = expression();
      endStatement();
      return { type: 'Expression', value, ...where };
    });
  }
  function loop() {
    loops++;
    try {
      if (is('let') || is('const') || is('function')) fail('繰り返しの中身は { } で囲んでください。');
      return statement();
    } finally { loops--; }
  }
  function forStatement(where) {
    expect('(', 'for の後に');
    let init = null;
    if (is('let') || is('const')) {
      const start = peek();
      noIn = true;
      init = declaration(false);
      noIn = false;
      if (is('of') || is('in')) {
        const kind = next().value;
        if (init.list.length !== 1 || init.list[0].value) fail(`for...${kind} の変数は1つで、はじめの値は書きません。`, start);
        const source = expression();
        expect(')');
        return { type: 'ForEach', kind, constant: init.constant, target: init.list[0].target, source, body: loop(), ...where };
      }
      if (init.list.some(item => !item.value && (init.constant || item.target.type !== 'Name'))) fail('const には、はじめの値が要ります。', start);
    } else if (!is(';')) {
      refuse(peek());
      noIn = true;
      init = { type: 'Expression', value: expression(), ...where };
      noIn = false;
      if (is('of') || is('in')) fail('for の変数には let か const を付けてください。');
    }
    expect(';', 'for の中に');
    const test = is(';') ? null : expression();
    expect(';', 'for の中に');
    stepping = true;
    const steps = is(')') ? [] : [expression()];
    while (eat(',')) steps.push(expression());
    stepping = false;
    expect(')');
    return { type: 'For', init, test, steps, body: loop(), ...where };
  }

  function expression() {
    const value = assignment();
    if (is(',') && !noIn && !stepping) fail('ここにカンマは書けません。', peek(), '引数や配列の区切りなら、かっこの位置を確かめてください。');
    return value;
  }
  // かっこの中が、矢印関数の引数かどうか
  function arrowAhead() {
    if (peek().type === 'name' && is('=>', 1)) return true;
    if (!is('(')) return false;
    let level = 0;
    for (let offset = 0; ; offset++) {
      const token = peek(offset);
      if (token.type === 'end') return false;
      if (token.type !== 'punct') continue;
      if ('([{'.includes(token.value)) level++;
      else if (')]}'.includes(token.value) && --level === 0) return is('=>', offset + 1);
    }
  }
  function assignment() {
    return nest(() => {
      const start = peek();
      if (arrowAhead()) {
        const params = is('(') ? parameters() : [{ target: pattern('引数'), fallback: null }];
        expect('=>');
        if (is('{')) return { type: 'Function', arrow: true, params, body: functionBody(), ...at(start) };
        const from = peek();
        return { type: 'Function', arrow: true, params, body: { type: 'Return', value: assignment(), ...at(from) }, ...at(start) };
      }
      const left = conditional();
      const token = peek();
      if (token.type !== 'punct' || !ASSIGN.has(token.value)) return left;
      next();
      const target = token.value === '=' && ['Array', 'Object'].includes(left.type) ? toPattern(left) : left;
      if (!['Name', 'Member', 'ArrayPattern', 'ObjectPattern'].includes(target.type) || target.optional || target.chain) {
        fail('「=」の左には、変数か項目を書きます。', token, '等しいかどうかを調べるときは === を使います。');
      }
      return { type: 'Assign', operator: token.value, target, value: assignment(), ...at(token) };
    });
  }
  function toPattern(node) {
    const convert = item => item.type === 'Assign' && item.operator === '=' ? { target: toPattern(item.target), fallback: item.value } : { target: toPattern(item), fallback: null };
    if (node.type === 'Array') return { type: 'ArrayPattern', line: node.line, column: node.column, items: node.items.map(item => item.spread ? { rest: true, target: toPattern(item.value) } : convert(item.value)) };
    if (node.type === 'Object') return { type: 'ObjectPattern', line: node.line, column: node.column, items: node.items.map(item => item.spread ? { rest: true, target: toPattern(item.value) } : { key: item.key, ...convert(item.value) }) };
    if (['Name', 'Member', 'ArrayPattern', 'ObjectPattern'].includes(node.type)) return node;
    return fail('分割代入の書き方が正しくありません。', node);
  }
  function conditional() {
    const test = binary(0);
    if (!is('?')) return test;
    const start = next();
    const yes = allowIn(assignment);
    expect(':', '条件演算子（? :）には');
    return { type: 'Conditional', test, yes, no: assignment(), ...at(start) };
  }
  function binary(minimum) {
    let left = unary();
    for (;;) {
      const token = peek();
      refuse(token);
      const level = (token.type === 'punct' || token.type === 'keyword') && Object.hasOwn(BINARY, token.value) ? BINARY[token.value] : 0;
      if (!level || level <= minimum || (token.value === 'in' && noIn)) return left;
      next();
      if (token.value === '**' && left.type === 'Unary' && !left.grouped) fail('「**」の左の符号は、かっこで囲んでください。', token);
      const right = nest(() => binary(token.value === '**' ? level - 1 : level));
      const mixes = node => node.type === 'Logical' && !node.grouped && (token.value === '??' ? node.operator !== '??' : ['||', '&&'].includes(token.value) && node.operator === '??');
      if (mixes(left) || mixes(right)) fail('?? と、&& や || を続けるときは、かっこで囲んでください。', token);
      left = { type: ['&&', '||', '??'].includes(token.value) ? 'Logical' : 'Binary', operator: token.value, left, right, ...at(token) };
    }
  }
  function unary() {
    return nest(() => {
      const token = peek();
      if (token.type === 'punct' ? ['!', '-', '+', '~'].includes(token.value) : token.type === 'keyword' && ['typeof', 'delete', 'void'].includes(token.value)) {
        next();
        const value = unary();
        if (token.value === 'delete' && value.type !== 'Member') fail('delete の後には、オブジェクトの項目を書きます。', token);
        return { type: 'Unary', operator: token.value, value, ...at(token) };
      }
      if (is('++') || is('--')) {
        next();
        return update(token, unary(), true);
      }
      const value = postfix();
      if ((is('++') || is('--')) && !peek().newline) return update(next(), value, false);
      return value;
    });
  }
  function update(token, target, prefix) {
    if (!['Name', 'Member'].includes(target.type) || target.optional || target.chain) fail(`「${token.value}」は、変数か項目にだけ使えます。`, token);
    return { type: 'Update', operator: token.value, target, prefix, ...at(token) };
  }
  function args() {
    const list = [];
    expect('(');
    while (!is(')')) {
      if (peek().type === 'end') fail('関数の「(」が閉じていません。');
      const spread = Boolean(eat('...'));
      list.push({ spread, value: allowIn(assignment) });
      if (!is(')')) expect(',', '引数の区切りに');
    }
    next();
    return list;
  }
  function postfix() {
    let node = is('new') ? construct() : primary();
    let chain = false;
    for (;;) {
      const token = peek();
      if (is('(')) node = { type: 'Call', callee: node, args: args(), ...at(token), chain };
      else if (eat('.')) node = member(node, token, false, chain);
      else if (eat('?.')) {
        chain = true;
        if (is('(')) node = { type: 'Call', callee: node, args: args(), optional: true, ...at(token), chain };
        else if (eat('[')) { const key = allowIn(expression); expect(']'); node = { type: 'Member', object: node, key, optional: true, ...at(token), chain }; } else node = member(node, token, true, chain);
      } else if (eat('[')) {
        const key = allowIn(expression);
        expect(']');
        node = { type: 'Member', object: node, key, ...at(token), chain };
      } else break;
    }
    return chain ? { type: 'Chain', value: node, line: node.line, column: node.column } : node;
  }
  function member(object, token, optional, chain) {
    const name = next();
    if (name.type !== 'name' && name.type !== 'keyword') fail(`「${token.value}」の後には、項目の名前が要ります。`, name);
    return { type: 'Member', object, key: { type: 'Literal', value: name.value, ...at(name) }, optional, ...at(name), chain };
  }
  function construct() {
    const start = next();
    const token = peek();
    const name = identifier('new の後に、作る物');
    return { type: 'New', name, args: is('(') ? args() : [], line: token.line ?? start.line, column: token.column };
  }
  function primary() {
    const token = next();
    const where = at(token);
    refuse(token);
    switch (token.type) {
      case 'number': case 'string': return { type: 'Literal', value: token.value, ...where };
      case 'regex': return { type: 'Regex', ...token.value, ...where };
      case 'template': return { type: 'Template', parts: token.value.map((part, i) => i % 2 ? inner(part) : part), ...where };
      case 'name': return { type: 'Name', name: token.value, ...where };
      case 'keyword':
        if (token.value === 'true' || token.value === 'false') return { type: 'Literal', value: token.value === 'true', ...where };
        if (token.value === 'null') return { type: 'Literal', value: null, ...where };
        if (token.value === 'function') {
          const name = peek().type === 'name' ? identifier('関数') : null;
          return { type: 'Function', name, params: parameters(), body: functionBody(), ...where };
        }
        break;
      case 'punct':
        if (token.value === '(') {
          const value = allowIn(expression);
          expect(')');
          return { ...value, grouped: true };
        }
        if (token.value === '[') {
          const items = [];
          while (!is(']')) {
            if (is(',')) fail('配列の中に、値のない所があります。');
            if (peek().type === 'end') fail('「[」が閉じていません。', token);
            const spread = Boolean(eat('...'));
            items.push({ spread, value: allowIn(assignment) });
            if (!is(']')) expect(',', '配列の区切りに');
          }
          next();
          return { type: 'Array', items, ...where };
        }
        if (token.value === '{') return allowIn(() => object(token));
        break;
    }
    return fail(token.type === 'end' ? 'コードが途中で終わっています。' : `ここに${describe(token)}は書けません。`, token,
      token.type === 'end' ? 'かっこの数と、式の続きを確かめてください。' : token.value === '=' ? '=== や >= の書き間違いではありませんか。' : undefined);
  }
  function object(start) {
    const items = [];
    while (!is('}')) {
      if (peek().type === 'end') fail('「{」が閉じていません。', start);
      if (eat('...')) items.push({ spread: true, value: assignment() });
      else {
        const first = peek();
        const { key, name } = propertyKey();
        if (is('(')) items.push({ key, value: { type: 'Function', name: name ?? null, params: parameters(), body: functionBody(), ...at(first) } });
        else if (eat(':')) items.push({ key, value: assignment() });
        else if (name) {
          const value = { type: 'Name', name, ...at(first) };
          items.push({ key, value: is('=') ? { type: 'Assign', operator: next().value, target: value, value: assignment(), ...at(first) } : value });
        } else fail('項目の名前の後に「:」が要ります。');
      }
      if (!is('}')) expect(',', '項目の区切りに');
    }
    next();
    return { type: 'Object', items, ...at(start) };
  }
  function inner(list) {
    const before = [tokens, position];
    [tokens, position] = [list, 0];
    const value = allowIn(expression);
    if (peek().type !== 'end') fail(`\${ } の中に、余分な${describe(peek())}があります。`);
    [tokens, position] = before;
    return value;
  }

  const body = [];
  while (peek().type !== 'end') {
    if (is('}')) fail('対応する「{」のない「}」があります。', peek(), 'その前の「}」が多すぎないか、確かめてください。');
    body.push(statement());
  }
  return { type: 'Program', body };
}
