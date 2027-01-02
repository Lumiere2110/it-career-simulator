// 業務のコードに渡す、模擬の道具。入力ごとに作り直す。observe は、コードが道具をどう使ったかを返す。
// SQL は本物のデータベースでは動かさない。SELECT … FROM … WHERE の一部だけを、文字のまま解釈する。
const refuse = message => { throw new Error(message); };

function readSql(sql) {
  const tokens = [];
  const pattern = /\s+|--[^\n]*|'((?:[^']|'')*)'|(\d+)|([A-Za-z_]\w*)|(<>|!=|<=|>=|[=<>(),*?;])/gy;
  while (pattern.lastIndex < sql.length) {
    const from = pattern.lastIndex;
    const match = pattern.exec(sql);
    if (!match) refuse(`SQL の文法エラーです: ${sql.slice(from, from + 12)} の近く`);
    if (match[1] !== undefined) tokens.push({ type: 'text', value: match[1].replaceAll("''", "'") });
    else if (match[2]) tokens.push({ type: 'number', value: Number(match[2]) });
    else if (match[3]) tokens.push({ type: 'word', value: match[3].toLowerCase() });
    else if (match[4]) tokens.push({ type: 'mark', value: match[4] });
  }
  return tokens;
}

export function selectRows(tables, sql, params = []) {
  if (typeof sql !== 'string' || sql.length > 2000) refuse('SQL は、2,000 文字までの文字列で渡します。');
  if (!Array.isArray(params)) refuse('値は、配列で渡します。例: db.query(sql, [name])');
  const tokens = readSql(sql);
  let at = 0;
  let used = 0;
  const next = () => tokens[at++] ?? refuse('SQL が途中で終わっています。');
  const word = value => tokens[at]?.type === 'word' && tokens[at].value === value && Boolean(++at);
  const mark = value => tokens[at]?.type === 'mark' && tokens[at].value === value && Boolean(++at);
  const need = (ok, what) => ok || refuse(`SQL の文法エラーです: ${what} が要ります。`);
  need(word('select'), 'SELECT');
  const columns = [];
  do columns.push(mark('*') ? '*' : next().value); while (mark(','));
  need(word('from'), 'FROM');
  const table = tables[next().value] ?? refuse('その表はありません。');
  const columnNames = Object.keys(table.columns ?? table[0] ?? {});
  const rows = table.rows ?? table;
  const value = () => {
    const token = next();
    if (token.type === 'mark' && token.value === '?') {
      if (used >= params.length) refuse('「?」の数より、渡した値が少ないです。');
      const given = params[used++];
      return () => given;
    }
    if (token.type === 'text' || token.type === 'number') return () => token.value;
    if (token.type === 'word' && columnNames.includes(token.value)) return row => row[token.value];
    return refuse(`SQL の文法エラーです: ${token.value} の近く`);
  };
  const compare = { '=': (a, b) => a === b, '<>': (a, b) => a !== b, '!=': (a, b) => a !== b, '<': (a, b) => a < b, '>': (a, b) => a > b, '<=': (a, b) => a <= b, '>=': (a, b) => a >= b };
  function single() {
    if (mark('(')) { const inner = either(); need(mark(')'), '「)」'); return inner; }
    const left = value();
    if (word('in')) {
      need(mark('('), '「(」');
      const list = [value()];
      while (mark(',')) list.push(value());
      need(mark(')'), '「)」');
      return row => list.some(item => item(row) === left(row));
    }
    const operator = next();
    if (operator.type !== 'mark' || !Object.hasOwn(compare, operator.value)) refuse('SQL の文法エラーです: 比較の記号が要ります。');
    const right = value();
    return row => compare[operator.value](left(row), right(row));
  }
  const both = () => { let test = single(); while (word('and')) { const [a, b] = [test, single()]; test = row => a(row) && b(row); } return test; };
  function either() { let test = both(); while (word('or')) { const [a, b] = [test, both()]; test = row => a(row) || b(row); } return test; }
  const test = word('where') ? either() : () => true;
  mark(';');
  if (at < tokens.length) refuse('SQL の文法エラーです: 1回に実行できるのは、SELECT 1つだけです。');
  if (used < params.length) refuse('「?」の数より、渡した値が多いです。');
  const names = columns.flatMap(name => name === '*' ? columnNames : columnNames.includes(name) ? [name] : refuse(`${name} という列はありません。`));
  return rows.filter(test).map(row => Object.fromEntries(names.map(name => [name, row[name]])));
}

export const TOOLS = {
  // 利用者の表。password_hash は、画面に出してはいけない列。
  users(input) {
    const calls = [];
    const rows = input.users.map(user => ({ ...user, password_hash: `hash-${user.id}` }));
    return {
      name: 'db',
      members: { query: (sql, params) => { calls.push([sql, params]); return selectRows({ users: rows }, sql, params); } },
      observe: () => ({ queries: calls.length }),
    };
  },
  // 注文と顧客の表。検索の回数を数える。
  orders(input) {
    let queries = 0;
    const tables = { orders: { columns: { id: 1, customer_id: 1 }, rows: input.orders }, customers: { columns: { id: 1, name: 1 }, rows: input.customers } };
    return {
      name: 'db',
      members: { query: (sql, params) => { queries += 1; return selectRows(tables, sql, params); } },
      observe: () => ({ queries }),
    };
  },
  // 注文 API。届いた注文を、そのまま登録する（同じ注文が2回届けば、2件になる）。
  shop(input) {
    const waiting = new Map(Object.entries(input.replies));
    const registered = [];
    let calls = 0;
    return {
      name: 'api',
      members: {
        send(key) {
          calls += 1;
          const replies = waiting.get(String(key)) ?? [201];
          const status = replies.length > 1 ? replies.shift() : replies[0];
          if (status >= 200 && status < 300) registered.push(key);
          return { status };
        },
      },
      observe: () => ({ calls, registered }),
    };
  },
  // 大きな記録。1度に多く読むと、メモリ不足になる。
  records(input) {
    let position = 0;
    let largest = 0;
    const read = size => {
      if (!Number.isInteger(size) || size < 1) refuse('読む件数は、1以上の整数です。');
      if (Math.min(size, input.rows.length - position) > input.limit) refuse(`メモリ不足: 1度に読めるのは ${input.limit} 件までです。`);
      const rows = input.rows.slice(position, position + size);
      position += rows.length;
      largest = Math.max(largest, rows.length);
      return rows;
    };
    return { name: 'file', members: { readAll: () => read(Number.MAX_SAFE_INTEGER), read }, observe: () => ({ rest: input.rows.length - position, largest }) };
  },
};
