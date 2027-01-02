// 仮想 Linux のシェルの構文解析。bash の部分集合を構文木にする。実行は shell.mjs。
//
// 木: { k: 'simple', assigns, words, redirs } | 'pipe' | 'and' | 'or' | 'list' | 'if' | 'while' | 'for' | 'case'
//     | 'group' | 'subshell' | 'function'
// 語は部品の配列: { t: 'text', v, q } | { t: 'param', name, op, arg, length, q } | { t: 'command', body, q }
//     | { t: 'math', word, q } | { t: 'tilde', user }     q は引用符の中かどうか

export class SyntaxFault extends Error {}

const RESERVED = new Set(['if', 'then', 'elif', 'else', 'fi', 'while', 'until', 'do', 'done', 'for', 'in', 'case', 'esac', '{', '}', '!', 'function']);
const OPERATORS = ['&&', '||', ';;', '&>>', '&>', '>>', '<<', '>&', '<&', '|', ';', '&', '(', ')', '<', '>'];
const META = new Set([...' \t\n|&;()<>']);
const NAME = /^[A-Za-z_][A-Za-z0-9_]*/;
const MAX_NEST = 50;

export function parseScript(source) {
  const s = source;
  let i = 0;
  let depth = 0;
  const heredocs = [];
  const fault = token => { throw new SyntaxFault(token === undefined || token === '' ? 'syntax error: unexpected end of file' : `syntax error near unexpected token \`${token === '\n' ? 'newline' : token}'`); };
  const unsupported = what => { throw new SyntaxFault(`この研修用シェルでは ${what} を使えません`); };

  function skipBlank() {
    for (;;) {
      if (s[i] === ' ' || s[i] === '\t') i += 1;
      else if (s[i] === '\\' && s[i + 1] === '\n') i += 2;
      else if (s[i] === '#') while (i < s.length && s[i] !== '\n') i += 1;
      else return;
    }
  }
  const readLine = () => { const end = s.indexOf('\n', i); const line = s.slice(i, end < 0 ? s.length : end); i = end < 0 ? s.length : end + 1; return line; };
  function newline() {
    i += 1;
    while (heredocs.length) {
      const { redirect, strip } = heredocs.shift();
      const end = redirect.word.map(part => part.v ?? '').join('');
      const literal = redirect.word.some(part => part.q);
      let body = '';
      for (;;) {
        if (i >= s.length) break;
        let line = readLine();
        if (strip) line = line.replace(/^\t+/, '');
        if (line === end) break;
        body += line + '\n';
      }
      redirect.word = literal ? [{ t: 'text', v: body, q: true }] : parseQuoted(body, true);
    }
  }
  function skipLines() { for (;;) { skipBlank(); if (s[i] === '\n') newline(); else return; } }

  // 次の演算子を読む（取り出すのは eat）。
  const peek = () => { skipBlank(); return i >= s.length ? '' : s[i] === '\n' ? '\n' : OPERATORS.find(op => s.startsWith(op, i)) ?? null; };
  const eat = op => { if (peek() !== op) return false; i += op.length; return true; };
  const peekWord = () => { skipBlank(); const found = /^[^\s|&;()<>"'\\$`]+/.exec(s.slice(i, i + 64)); const after = s[i + (found?.[0].length ?? 0)]; return found && (after === undefined || META.has(after)) ? found[0] : null; };
  const eatWord = word => { if (peekWord() !== word) return false; i += word.length; return true; };
  const expectWord = word => { if (!eatWord(word)) fault(peek() ?? peekWord() ?? s[i]); };
  const nested = run => { if ((depth += 1) > MAX_NEST) unsupported('深すぎる入れ子'); const value = run(); depth -= 1; return value; };

  function dollar(q) {
    i += 1;
    const c = s[i];
    if (c === '(' && s[i + 1] === '(') {
      i += 2;
      const from = i;
      for (let open = 2; open > 0; i += 1) { if (i >= s.length) fault(''); if (s[i] === '(') open += 1; else if (s[i] === ')') open -= 1; }
      if (s[i - 2] !== ')') fault(')');
      return { t: 'math', word: parseQuoted(s.slice(from, i - 2)), q };
    }
    if (c === '(') {
      i += 1;
      const body = nested(() => list([')']));
      if (!eat(')')) fault(peek() ?? '');
      return { t: 'command', body, q };
    }
    if (c === '{') {
      i += 1;
      const length = s[i] === '#' && s[i + 1] !== '}';
      if (length) i += 1;
      const name = (NAME.exec(s.slice(i)) ?? /^(\d+|[@*#?$!])/.exec(s.slice(i)))?.[0];
      if (!name) unsupported('この形の ${...}');
      i += name.length;
      if (s[i] === '}') { i += 1; return { t: 'param', name, length, q }; }
      const op = [':-', ':=', ':+', ':?', '%%', '##', '%', '#', '-', '+', '=', '//', '/', '^^', '^', ',,', ',', ':'].find(item => s.startsWith(item, i));
      if (!op || length) unsupported('この形の ${...}');
      i += op.length;
      // 使えない形（一致の場所の指定、変換する文字の指定など）は、別の意味で動かさずに断る。
      if (op === '/' && '#%'.includes(s[i])) unsupported('${変数/#...} と ${変数/%...}');
      if ('^,'.includes(op[0]) && s[i] !== '}') unsupported('${変数^文字}');
      const split = op === ':' ? ':' : op[0] === '/' ? '/' : null;
      const arg = word(x => x === '}' || x === split, q && !'%#/'.includes(op[0]));
      let other;
      if (split && s[i] === split) { i += 1; other = word(x => x === '}', q) ?? []; }
      if (s[i] !== '}') fault('');
      if ((op === ':' || op[0] === '/') && !arg) unsupported('この形の ${...}');
      i += 1;
      return { t: 'param', name, op, arg, q, ...(other && { other }) };
    }
    const name = (NAME.exec(s.slice(i, i + 256)) ?? /^[0-9@*#?$!]/.exec(s.slice(i, i + 1)))?.[0];
    if (!name) return { t: 'text', v: '$', q };
    i += name.length;
    return { t: 'param', name, q, bare: true };
  }

  // " " の中、または $(( )) とヒアドキュメントの中身。
  function quoted(end) {
    const parts = [];
    let plain = '';
    const flush = () => { if (plain) parts.push({ t: 'text', v: plain, q: true }); plain = ''; };
    for (;;) {
      if (i >= s.length) fault('');
      const c = s[i];
      if (c === end) break;
      if (c === '\\' && ['$', '`', '"', '\\', '\n'].includes(s[i + 1])) { if (s[i + 1] !== '\n') plain += s[i + 1]; i += 2; }
      else if (c === '$') { flush(); parts.push(dollar(true)); }
      else if (c === '`') unsupported('` `（$( ) を使ってください）');
      else { plain += c; i += 1; }
    }
    flush();
    return parts;
  }

  function word(stop, inQuote = false) {
    const parts = [];
    let plain = '';
    let any = false;
    const flush = () => { if (plain) parts.push({ t: 'text', v: plain, q: inQuote }); plain = ''; };
    for (; i < s.length && !stop(s[i]);) {
      const c = s[i];
      any = true;
      if (c === '\\') {
        if (s[i + 1] === '\n') { i += 2; continue; }
        flush();
        parts.push({ t: 'text', v: s[i + 1] ?? '\\', q: true });
        i += 2;
      } else if (c === "'" && !inQuote) {
        const end = s.indexOf("'", i + 1);
        if (end < 0) fault('');
        flush();
        parts.push({ t: 'text', v: s.slice(i + 1, end), q: true });
        i = end + 1;
      } else if (c === '"') {
        flush();
        i += 1;
        const found = quoted('"');
        i += 1;
        parts.push(...(found.length ? found : [{ t: 'text', v: '', q: true }]));
      } else if (c === '$') { flush(); parts.push(dollar(inQuote)); }
      else if (c === '`') unsupported('` `（$( ) を使ってください）');
      else if (c === '~' && parts.length === 0 && plain === '' && !inQuote) {
        const user = /^~([a-z_][a-z0-9_-]*)?(?=$|[/\s|&;()<>:])/.exec(s.slice(i, i + 64));
        if (user) { parts.push({ t: 'tilde', user: user[1] ?? null }); i += user[0].length; } else { plain += c; i += 1; }
      } else { plain += c; i += 1; }
    }
    flush();
    return any ? parts : null;
  }
  const readWord = () => { skipBlank(); return word(c => META.has(c)); };

  function redirect(target) {
    skipBlank();
    const found = /^(\d?)(&>>|&>|>>|<<-|<<|>&|<&|>|<)/.exec(s.slice(i, i + 5));
    if (!found) return false;
    i += found[0].length;
    const [, number, op] = found;
    if (op === '<&' || (number && !'012'.includes(number))) unsupported(found[0]);
    const value = readWord();
    if (!value) fault(peek() ?? s[i]);
    const item = { fd: number === '' ? (op.startsWith('<') ? 0 : 1) : Number(number), op: op === '<<-' ? '<<' : op, word: value };
    if (op.startsWith('<<')) heredocs.push({ redirect: item, strip: op === '<<-' });
    target.push(item);
    return true;
  }

  function simple() {
    const node = { k: 'simple', assigns: [], words: [], redirs: [] };
    for (;;) {
      if (redirect(node.redirs)) continue;
      const op = peek();
      if (op !== null) {
        if (op === '(' && node.words.length === 1 && node.assigns.length === 0) {
          i += 1;
          if (!eat(')')) fault(peek() ?? s[i]);
          const name = node.words[0].map(part => part.v ?? '').join('');
          if (!/^[A-Za-z_][\w-]*$/.test(name)) fault('(');
          skipLines();
          return { k: 'function', name, body: command() };
        }
        break;
      }
      const from = i;
      const assign = node.words.length === 0 && /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(s.slice(i, i + 256));
      if (assign) {
        i += assign[0].length;
        if (s[i] === '(') unsupported('配列');
        node.assigns.push({ name: assign[1], word: word(c => META.has(c)) ?? [] });
        continue;
      }
      const value = readWord();
      if (!value) fault(s[i]);
      if (node.words.length === 0 && s.slice(from, i) === '[[') unsupported('[[ ]]（[ ] を使ってください）');
      node.words.push(value);
    }
    if (!node.words.length && !node.assigns.length && !node.redirs.length) fault(peek() ?? s[i]);
    return node;
  }

  const body = ends => { const node = list([], ends); if (!node.items.length) fault(peekWord() ?? peek()); return node; };
  const withRedirects = node => { node.redirs = []; while (redirect(node.redirs)); return node; };

  function command() {
    return nested(() => {
      if (eat('(')) { const inside = list([')']); if (!eat(')')) fault(peek() ?? ''); return withRedirects({ k: 'subshell', body: inside }); }
      const next = peekWord();
      if (eatWord('{')) { const inside = body(['}']); expectWord('}'); return withRedirects({ k: 'group', body: inside }); }
      if (eatWord('if')) {
        const clauses = [];
        let otherwise = null;
        do { const test = body(['then']); expectWord('then'); clauses.push({ test, body: body(['elif', 'else', 'fi']) }); } while (eatWord('elif'));
        if (eatWord('else')) otherwise = body(['fi']);
        expectWord('fi');
        return withRedirects({ k: 'if', clauses, otherwise });
      }
      if (next === 'while' || next === 'until') {
        eatWord(next);
        const test = body(['do']);
        expectWord('do');
        const inside = body(['done']);
        expectWord('done');
        return withRedirects({ k: 'while', until: next === 'until', test, body: inside });
      }
      if (eatWord('for')) {
        const name = peekWord();
        if (!name || !/^[A-Za-z_]\w*$/.test(name)) fault(name ?? peek());
        eatWord(name);
        skipLines();
        let words = null;
        if (eatWord('in')) { words = []; while (peek() === null) words.push(readWord()); }
        if (!eat(';') && peek() !== '\n') { if (words) fault(peek()); }
        skipLines();
        expectWord('do');
        const inside = body(['done']);
        expectWord('done');
        return withRedirects({ k: 'for', name, words, body: inside });
      }
      if (eatWord('case')) {
        const value = readWord();
        if (!value) fault(peek());
        skipLines();
        expectWord('in');
        skipLines();
        const clauses = [];
        while (!eatWord('esac')) {
          eat('(');
          const patterns = [];
          do { const pattern = readWord(); if (!pattern) fault(peek()); patterns.push(pattern); } while (eat('|'));
          if (!eat(')')) fault(peek() ?? s[i]);
          clauses.push({ patterns, body: list([';;'], ['esac']) });
          eat(';;');
          skipLines();
        }
        return withRedirects({ k: 'case', word: value, clauses });
      }
      if (eatWord('function')) unsupported('function（name() { ... } を使ってください）');
      if (next && RESERVED.has(next) && next !== '!') fault(next);
      return simple();
    });
  }

  function pipeline() {
    const negate = eatWord('!');
    const items = [command()];
    while (eat('|')) { skipLines(); items.push(command()); }
    return items.length === 1 && !negate ? items[0] : { k: 'pipe', items, negate };
  }

  function chain() {
    let node = pipeline();
    for (;;) {
      const op = peek();
      if (op !== '&&' && op !== '||') return node;
      i += 2;
      skipLines();
      node = { k: op === '&&' ? 'and' : 'or', left: node, right: pipeline() };
    }
  }

  function list(stops, words = []) {
    const items = [];
    for (;;) {
      skipLines();
      const op = peek();
      if (op === '' || stops.includes(op) || words.includes(peekWord())) return { k: 'list', items };
      items.push(chain());
      const after = peek();
      if (after === '&') unsupported('&（常に動かすプログラムは systemctl で起動します）');
      if (after === ';') { i += 1; continue; }
      if (after === '\n' || after === '' || stops.includes(after)) continue;
      if (!words.includes(peekWord())) fault(after ?? s[i]);
    }
  }

  const root = list([]);
  if (i < s.length) fault(peek() ?? s[i]);
  return root;
}

// 引用符の中と同じ規則で、文字列だけを部品に分ける。
function parseQuoted(text, heredoc = false) {
  const escaped = heredoc ? text.replaceAll('"', '\\"') : text.replaceAll('"', '');
  const tree = parseScript(`: "${escaped}"`);
  return tree.items[0].words[1];
}
