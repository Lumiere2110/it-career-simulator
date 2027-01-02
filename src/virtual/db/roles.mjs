// PostgreSQL のロールと権限の決まりの教材用モデル。本物の PostgreSQL ではない。
// GRANT・REVOKE・ロールの設定を読んで権限の表を作り、「このロールで、この SQL を実行できるか」だけを答える。データは持たない。
//
//   const server = createRoleServer();
//   await server.exec('CREATE TABLE …; CREATE ROLE app; GRANT SELECT ON orders TO app;');
//   await server.exec('BEGIN'); await server.exec('SET LOCAL ROLE app'); await server.exec('DELETE FROM orders');   → SQLSTATE 42501 の例外
//
// evaluate-postgres.mjs の open() にそのまま渡せる。同じ提出物を、あとから本物の PostgreSQL でも確かめられる。
// 扱わないもの: パスワードと接続元（pg_hba.conf）、行単位の権限（RLS）、既定の権限、ビューと関数の権限、データベースをまたぐ権限、GRANTED BY。
import { tokenize } from './statements.mjs';

const TABLE = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN'];
const BY_COLUMN = ['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'];
const SCHEMA = ['USAGE', 'CREATE'];
const ATTRIBUTES = ['SUPERUSER', 'CREATEDB', 'CREATEROLE', 'INHERIT', 'LOGIN', 'REPLICATION', 'BYPASSRLS'];
const RESERVED = new Set('INSERT UPDATE DELETE SELECT FROM WHERE AND OR NOT NULL IS IN ON JOIN LEFT RIGHT FULL INNER OUTER CROSS USING GROUP ORDER BY HAVING LIMIT OFFSET AS DISTINCT CASE WHEN THEN ELSE END UNION ALL EXCEPT INTERSECT LIKE BETWEEN ASC DESC SET VALUES INTO DEFAULT RETURNING EXISTS WITH TRUE FALSE'.split(' '));
const sqlError = (code, message) => Object.assign(new Error(message), { code });
const unsupported = what => sqlError('0A000', `${what} は、この教材用のモデルでは扱いません（本物の PostgreSQL では使えることがあります）`);

// 文に分ける。$$ で囲んだ本体の中では区切らない。
function statementsOf(sql) {
  const parts = [];
  let body = null;
  const masked = sql.replace(/\$\$([^]*?)\$\$/g, (_, text) => { body = text; return " '$$' "; });
  let words = [];
  for (const token of tokenize(masked)) {
    if (token.type === 'space') continue;
    if (token.text === ';') { if (words.length) parts.push({ tokens: words, body }); words = []; } else words.push(token);
  }
  if (words.length) parts.push({ tokens: words, body });
  return parts;
}

export function createRoleServer() {
  const OWNER = 'postgres';
  let state = {
    roles: new Map([[OWNER, { attributes: new Set(ATTRIBUTES), members: new Map() }]]), // members は、所属するロール → 権限を引き継ぐか
    tables: new Map(),                                  // 名前 → { columns, owner }
    grants: new Map(),                                  // 'ロール|表|権限|列' → grant option の有無
  };
  state.grants.set('public||USAGE|', false);
  let saved = null;      // 取引の前の状態
  let failed = false;
  let current = OWNER;
  let before = OWNER;
  const copy = ({ roles, tables, grants }) => ({ roles: new Map([...roles].map(([name, role]) => [name, { attributes: new Set(role.attributes), members: new Map(role.members) }])), tables: new Map(tables), grants: new Map(grants) });

  const nameOf = token => { if (!token || !['word', 'quoted'].includes(token.type) || token.text.startsWith("'")) throw sqlError('42601', `syntax error at or near "${token?.text ?? 'end of input'}"`); return token.type === 'quoted' ? token.text.slice(1, -1) : token.text.toLowerCase(); };
  const roleOf = name => { if (!state.roles.has(name)) throw sqlError('42704', `role "${name}" does not exist`); return state.roles.get(name); };
  const tableOf = name => { const found = state.tables.get(name); if (!found) throw sqlError('42P01', `relation "${name}" does not exist`); return found; };
  const superuser = name => state.roles.get(name).attributes.has('SUPERUSER');
  // 自分と、所属をたどったロール、それに PUBLIC。引き継ぐかどうかは、所属させたときの INHERIT で決まり、後から ALTER ROLE しても変わらない（PostgreSQL 16 から）。
  const identities = (name, all = false) => { const found = new Set([name]); for (const item of found) for (const [other, role] of state.roles) if (all ? role.members.has(item) : role.members.get(item)) found.add(other); return [...found, 'public']; };
  const held = (name, table, privilege, column = '') => identities(name).some(item => state.grants.has(`${item}|${table}|${privilege}|${column}`));
  const owns = (name, table) => superuser(name) || identities(name).includes(state.tables.get(table)?.owner);
  const may = (table, privilege, column) => owns(current, table) || held(current, table, privilege) || (column !== undefined && held(current, table, privilege, column));
  const deny = what => sqlError('42501', `permission denied for ${what}`);

  // 名前の並び「a, b, c」を読む。
  function list(tokens, at) {
    const names = [nameOf(tokens[at])];
    let next = at + 1;
    while (tokens[next]?.text === ',') { names.push(nameOf(tokens[next + 1])); next += 2; }
    return [names, next];
  }
  // 表の名前。public. は省いたのと同じ。
  function tableNames(tokens, at) {
    const names = [];
    let next = at;
    do { if (names.length) next += 1; if (tokens[next]?.upper === 'PUBLIC' && tokens[next + 1]?.text === '.') next += 2; names.push(nameOf(tokens[next])); next += 1; } while (tokens[next]?.text === ',');
    return [names, next];
  }

  function attributes(tokens, role) {
    for (let i = tokens[0]?.upper === 'WITH' ? 1 : 0; i < tokens.length; i += 1) {
      const word = tokens[i].upper;
      const off = word.startsWith('NO') && ATTRIBUTES.includes(word.slice(2));
      if (off) role.attributes.delete(word.slice(2));
      else if (ATTRIBUTES.includes(word)) role.attributes.add(word);
      else if (['PASSWORD', 'VALID', 'CONNECTION', 'IN', 'ROLE', 'ADMIN', 'USER', 'SYSID'].includes(word)) throw unsupported(`ロールの ${word}`);
      else throw sqlError('42601', `syntax error at or near "${tokens[i].text}"`);
    }
  }

  // GRANT と REVOKE。give が true なら GRANT。
  function privileges(tokens, give) {
    let at = 1;
    const onlyOption = !give && tokens[1]?.upper === 'GRANT' && tokens[2]?.upper === 'OPTION';
    if (onlyOption) at = 4;
    const on = tokens.findIndex((token, i) => i >= at && token.upper === 'ON');
    const toWord = give ? 'TO' : 'FROM';
    if (on < 0) {
      // ロールに、ほかのロールを与える。
      const [given, next] = list(tokens, at);
      if (tokens[next]?.upper !== toWord) throw sqlError('42601', `syntax error at or near "${tokens[next]?.text ?? 'end of input'}"`);
      const [members, end] = list(tokens, next + 1);
      if (tokens[end]) throw unsupported('GRANT ロール の追加の指定');
      for (const name of given) for (const member of members) {
        const role = roleOf(name); roleOf(member);
        if (!superuser(current) && !(state.roles.get(current).attributes.has('CREATEROLE') && !superuser(name))) throw deny(`role "${name}"`);
        if (give && (name === member || identities(name, true).includes(member))) throw sqlError('0LP01', `role "${member}" is a member of role "${name}"`);
        if (give) role.members.set(member, role.members.get(member) ?? state.roles.get(member).attributes.has('INHERIT')); else role.members.delete(member);
      }
      return;
    }
    // 権限の並び。SELECT (列, 列) の形もある。
    const wanted = [];
    for (let i = at; i < on;) {
      const word = tokens[i].upper;
      i += 1;
      let columns = null;
      if (tokens[i]?.upper === 'PRIVILEGES') i += 1;
      if (tokens[i]?.text === '(') { [columns, i] = list(tokens, i + 1); if (tokens[i]?.text !== ')') throw sqlError('42601', 'syntax error in the column list'); i += 1; }
      wanted.push({ word, columns });
      if (i < on && tokens[i].text !== ',') throw sqlError('42601', `syntax error at or near "${tokens[i].text}"`);
      i += 1;
    }
    let next = on + 1;
    let targets;
    let kinds = TABLE;
    if (tokens[next]?.upper === 'SCHEMA') { kinds = SCHEMA; const [names, end] = list(tokens, next + 1); const odd = names.find(name => name !== 'public'); if (odd) throw sqlError('3F000', `schema "${odd}" does not exist`); targets = ['']; next = end; }
    else if (tokens[next]?.upper === 'ALL' && tokens[next + 1]?.upper === 'TABLES') { if (tokens.slice(next + 2, next + 5).map(item => item.upper).join(' ') !== 'IN SCHEMA PUBLIC') throw unsupported('public 以外のスキーマ'); targets = [...state.tables.keys()]; next += 5; }
    else if (['DATABASE', 'SEQUENCE', 'FUNCTION', 'TABLESPACE', 'ALL', 'TYPE', 'LANGUAGE'].includes(tokens[next]?.upper)) throw unsupported(`${tokens[next].upper} の権限`);
    else { if (tokens[next]?.upper === 'TABLE') next += 1; [targets, next] = tableNames(tokens, next); targets.forEach(tableOf); }
    if (tokens[next]?.upper !== toWord) throw sqlError('42601', `syntax error at or near "${tokens[next]?.text ?? 'end of input'}"`);
    const [people, end] = list(tokens, next + 1);
    people.filter(name => name !== 'public').forEach(roleOf);
    const tail = tokens.slice(end).map(item => item.upper).join(' ');
    const option = give && tail === 'WITH GRANT OPTION';
    if (tail && !option && !(!give && ['CASCADE', 'RESTRICT'].includes(tail))) throw unsupported(tail);
    if (option && people.includes('public')) throw sqlError('0LP01', 'grant options can only be granted to roles');

    for (const table of targets) {
      const known = table === '' ? [] : tableOf(table).columns;
      const entries = wanted.flatMap(({ word, columns }) => {
        const words = word === 'ALL' ? columns ? BY_COLUMN : kinds : [word];
        if (word !== 'ALL' && !kinds.includes(word)) throw sqlError(TABLE.includes(word) || SCHEMA.includes(word) ? '0LP01' : '42601', `invalid privilege type ${word}`);
        if (columns) { const odd = columns.find(name => !known.includes(name)); if (odd) throw sqlError('42703', `column "${odd}" of relation "${table}" does not exist`); if (!words.every(item => BY_COLUMN.includes(item))) throw sqlError('0LP01', `invalid privilege type ${word} for column`); }
        return words.flatMap(item => (columns ?? ['']).map(column => ({ word: item, column })));
      });
      // 持ち主か、付与の権利（GRANT OPTION）を持つロールだけが、渡したり外したりできる。
      const can = ({ word, column }) => (table === '' ? superuser(current) : owns(current, table)) || identities(current).some(name => state.grants.get(`${name}|${table}|${word}|${column}`) || state.grants.get(`${name}|${table}|${word}|`));
      const allowed = entries.filter(can);
      if (!allowed.length) {
        // 何かの権限を持っていれば、本物は警告だけを出して何も変えない。まったく持っていなければ、断る。
        if (identities(current).some(name => entries.some(({ column }) => (column ? BY_COLUMN : kinds).some(word => state.grants.has(`${name}|${table}|${word}|`) || (column && state.grants.has(`${name}|${table}|${word}|${column}`)))))) continue;
        throw deny(table === '' ? 'schema public' : `table ${table}`);
      }
      for (const { word, column } of allowed) for (const name of people) {
        const key = `${name}|${table}|${word}|${column}`;
        if (give) { state.grants.set(key, option || state.grants.get(key) === true); continue; }
        if (onlyOption) { if (state.grants.has(key)) state.grants.set(key, false); continue; }
        state.grants.delete(key);
        // 表の権限を外すと、同じ種類の列の権限も外れる。列の権限だけを外しても、表の権限は残る。
        if (!column) for (const item of known) state.grants.delete(`${name}|${table}|${word}|${item}`);
      }
    }
  }

  // 文の中で使っている表と列。別名と、列の名前の持ち主を調べる。
  function uses(tokens) {
    const tables = new Map();
    for (let i = 0; i < tokens.length; i += 1) {
      if (!['FROM', 'JOIN', 'INTO', 'UPDATE', 'USING'].includes(tokens[i].upper) && !(tokens[i].text === ',' && tables.size && state.tables.has(tokens[i + 1]?.text.toLowerCase()) && !tokens.slice(0, i).some(token => ['WHERE', 'SET'].includes(token.upper)))) continue;
      if (tokens[i].upper === 'USING' && tokens[i + 1]?.text === '(') continue;
      let at = i + 1;
      if (tokens[at]?.upper === 'PUBLIC' && tokens[at + 1]?.text === '.') at += 2;
      if (!tokens[at] || tokens[at].text === '(') continue;
      const name = nameOf(tokens[at]);
      tableOf(name);
      const alias = tokens[at + 1]?.upper === 'AS' ? tokens[at + 2] : tokens[at + 1];
      tables.set(alias?.type === 'word' && !RESERVED.has(alias.upper) ? alias.text.toLowerCase() : name, name);
    }
    const columns = new Map([...tables.values()].map(name => [name, new Set()]));
    tokens.forEach((token, i) => {
      if (token.text === '*' && tokens[i - 1]?.text !== '(' && (['SELECT', ',', '.', 'RETURNING', 'DISTINCT'].includes(tokens[i - 1]?.upper))) {
        const only = tokens[i - 1].text === '.' ? [tables.get(tokens[i - 2].text.toLowerCase())] : tables.values();
        for (const name of only) tableOf(name).columns.forEach(column => columns.get(name).add(column));
        return;
      }
      if (token.type !== 'word' || RESERVED.has(token.upper) || tokens[i + 1]?.text === '(' || tokens[i + 1]?.text === '.') return;
      const name = token.text.toLowerCase();
      const owner = tokens[i - 1]?.text === '.' ? tables.get(tokens[i - 2]?.text.toLowerCase()) : undefined;
      // 存在しない列は、権限より先に見つかる。別名（AS の後、式の直後）は列ではない。
      const previous = tokens[i - 1];
      const alias = previous?.upper === 'AS' || [')', '*'].includes(previous?.text) || previous?.type === 'number' || (['word', 'quoted'].includes(previous?.type) && !RESERVED.has(previous.upper));
      const named = tables.has(name) || [...tables.values()].includes(name) || tokens.some((item, at) => item.upper === 'AS' && tokens[at + 1]?.text.toLowerCase() === name);
      if (tables.size && !alias && !named && !(owner ? [owner] : [...tables.values()]).some(table => tableOf(table).columns.includes(name))) throw sqlError('42703', `column "${name}" does not exist`);
      for (const table of owner ? [owner] : columns.keys()) if (tableOf(table).columns.includes(name)) columns.get(table).add(name);
    });
    return { tables: [...new Set(tables.values())], columns };
  }
  const readAll = (names, columns) => {
    for (const table of names) {
      const used = [...columns.get(table)];
      // 列を1つも使わない検索（count(*) など）には、どれか1つの列の権限が要る。
      if (used.length ? !used.every(column => may(table, 'SELECT', column)) : !tableOf(table).columns.some(column => may(table, 'SELECT', column))) throw deny(`table ${table}`);
    }
  };

  function run({ tokens, body }) {
    const [first, second] = tokens.map(token => token.upper);
    if (first === 'BEGIN' || (first === 'START' && second === 'TRANSACTION')) { if (!saved) { saved = copy(state); before = current; } return; }
    if (['COMMIT', 'END', 'ROLLBACK'].includes(first)) {
      if (tokens.some(token => token.upper === 'TO')) throw unsupported('SAVEPOINT');
      if (saved && (first === 'ROLLBACK' || failed)) { state = saved; }
      if (saved) current = localRole || first === 'ROLLBACK' || failed ? before : current;
      [saved, failed, localRole] = [null, false, false];
      return;
    }
    if (failed) throw sqlError('25P02', 'current transaction is aborted, commands ignored until end of transaction block');
    if (first === 'RESET' && second === 'ROLE') { current = OWNER; return; }
    if (first === 'SET') {
      const at = tokens.findIndex(token => token.upper === 'ROLE');
      if (at < 0) throw unsupported('SET');
      const name = nameOf(tokens[at + 1]);
      if (name === 'none') { current = OWNER; return; }
      roleOf(name);
      localRole = second === 'LOCAL';
      current = name;
      return;
    }
    if (first === 'GRANT' || first === 'REVOKE') return privileges(tokens, first === 'GRANT');
    if (first === 'DO') {
      // 評価で使う「付与を試す」形だけを読む。付与しても増えなかったときは、断られたのと同じ。
      const inner = /EXECUTE '(GRANT [^']+)'/i.exec(body ?? '');
      if (!inner) throw unsupported('DO');
      const size = state.grants.size;
      run(statementsOf(inner[1])[0]);
      if (state.grants.size === size) throw sqlError('42501', 'insufficient_privilege');
      return;
    }
    const role = state.roles.get(current);
    if (['CREATE', 'ALTER', 'DROP'].includes(first) && ['ROLE', 'USER', 'GROUP'].includes(second)) {
      const exists = first === 'DROP' && tokens[2]?.upper === 'IF';
      const [names, next] = list(tokens, exists ? 4 : 2);
      if (!role.attributes.has('CREATEROLE') && !superuser(current)) throw sqlError('42501', 'permission denied to create role');
      if (first === 'CREATE') {
        if (state.roles.has(names[0])) throw sqlError('42710', `role "${names[0]}" already exists`);
        if (/^pg_/.test(names[0]) || names[0] === 'public') throw sqlError('42939', `role name "${names[0]}" is reserved`);
        const made = { attributes: new Set(['INHERIT', ...(second === 'USER' ? ['LOGIN'] : [])]), members: new Map() };
        attributes(tokens.slice(next), made);
        if (made.attributes.has('SUPERUSER') && !superuser(current)) throw sqlError('42501', 'permission denied to create role');
        state.roles.set(names[0], made);
      } else if (first === 'ALTER') attributes(tokens.slice(next), roleOf(names[0]));
      else for (const name of names) {
        if (exists && !state.roles.has(name)) continue;
        roleOf(name);
        if ([...state.grants.keys()].some(key => key.startsWith(name + '|')) || [...state.tables.values()].some(table => table.owner === name)) throw sqlError('2BP01', `role "${name}" cannot be dropped because some objects depend on it`);
        state.roles.delete(name);
        for (const other of state.roles.values()) other.members.delete(name);
      }
      return;
    }
    if (first === 'CREATE' && second === 'TABLE') {
      if (!superuser(current) && !held(current, '', 'CREATE')) throw deny('schema public');
      const name = nameOf(tokens[2]);
      if (state.tables.has(name)) throw sqlError('42P07', `relation "${name}" already exists`);
      const columns = [];
      let depth = 0;
      tokens.slice(3).forEach((token, i, rest) => {
        if (depth === 1 && ['(', ','].includes(rest[i - 1]?.text) && !['PRIMARY', 'FOREIGN', 'UNIQUE', 'CHECK', 'CONSTRAINT'].includes(token.upper)) columns.push(nameOf(token));
        if (token.text === '(') depth += 1;
        if (token.text === ')') depth -= 1;
      });
      state.tables.set(name, { columns, owner: current });
      return;
    }
    if (['DROP', 'ALTER'].includes(first) && second === 'TABLE') {
      const [[name]] = tableNames(tokens, 2);
      tableOf(name);
      if (!owns(current, name)) throw sqlError('42501', `must be owner of table ${name}`);
      if (first === 'ALTER') throw unsupported('ALTER TABLE');
      state.tables.delete(name);
      for (const key of [...state.grants.keys()]) if (key.split('|')[1] === name) state.grants.delete(key);
      return;
    }
    if (!['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'].includes(first)) throw unsupported(tokens[0].text);
    if (!superuser(current) && !held(current, '', 'USAGE')) throw deny('schema public');
    if (first === 'TRUNCATE') { const [[name]] = tableNames(tokens, second === 'TABLE' ? 2 : 1); tableOf(name); if (!may(name, 'TRUNCATE')) throw deny(`table ${name}`); return; }
    if (first === 'SELECT') { const { tables, columns } = uses(tokens); readAll(tables, columns); return; }
    const [[target]] = tableNames(tokens, first === 'UPDATE' ? 1 : 2);
    tableOf(target);
    const returning = tokens.findIndex(token => token.upper === 'RETURNING');
    if (first === 'INSERT') {
      let given = tableOf(target).columns;
      if (tokens[3]?.text === '(') [given] = list(tokens, 4);
      const odd = given.find(name => !tableOf(target).columns.includes(name));
      if (odd) throw sqlError('42703', `column "${odd}" of relation "${target}" does not exist`);
      if (!given.every(column => may(target, 'INSERT', column))) throw deny(`table ${target}`);
      const from = tokens.findIndex(token => token.upper === 'SELECT');
      if (from > 0) { const { tables, columns } = uses(tokens.slice(from)); readAll(tables, columns); }
    } else if (first === 'DELETE') {
      if (!may(target, 'DELETE')) throw deny(`table ${target}`);
    } else {
      const set = tokens.findIndex(token => token.upper === 'SET');
      const where = tokens.findIndex(token => token.upper === 'WHERE');
      const changed = tokens.slice(set + 1, where < 0 ? undefined : where).filter((token, i, all) => all[i + 1]?.text === '=' && (i === 0 || all[i - 1].text === ',')).map(nameOf);
      if (!changed.every(column => may(target, 'UPDATE', column))) throw deny(`table ${target}`);
      // 右辺で読む列にも、検索の権限が要る。
      const right = tokens.slice(set + 1, where < 0 ? undefined : where).filter((token, i, all) => token.type === 'word' && all[i + 1]?.text !== '=' && tableOf(target).columns.includes(token.text.toLowerCase()));
      if (!right.every(token => may(target, 'SELECT', token.text.toLowerCase()))) throw deny(`table ${target}`);
    }
    // 条件や RETURNING で値を読むと、検索の権限も要る。
    const reading = [tokens.findIndex(token => token.upper === 'WHERE'), returning].filter(i => i > 0);
    if (reading.length && first !== 'INSERT') { const used = uses([...tokens.slice(0, 3), ...tokens.slice(Math.min(...reading))]); const names = [...used.columns.get(target) ?? []]; if (!names.every(column => may(target, 'SELECT', column))) throw deny(`table ${target}`); }
    if (first === 'INSERT' && returning > 0) { const names = tokens.slice(returning).filter(token => tableOf(target).columns.includes(token.text.toLowerCase())).map(token => token.text.toLowerCase()); if (tokens.at(-1).text === '*' ? !tableOf(target).columns.every(column => may(target, 'SELECT', column)) : !names.every(column => may(target, 'SELECT', column))) throw deny(`table ${target}`); }
  }
  let localRole = false;

  return {
    // 取引の外では、複数の文を1つの取引として扱う（PostgreSQL の簡易問い合わせと同じ）。
    async exec(sql) {
      const outside = saved === null;
      const undo = outside ? copy(state) : null;
      const who = current;
      try { for (const statement of statementsOf(String(sql))) run(statement); } catch (error) {
        if (saved === null && outside) { state = undo; current = who; } else failed = true;
        if (error?.code === undefined) throw sqlError('XX000', String(error?.message ?? error));
        throw error;
      }
    },
    async close() {},
    // 権限の一覧表。画面で、だれが何をできるかを見せるために使う。
    matrix: () => [...state.roles.keys()].filter(name => name !== OWNER).map(name => ({
      role: name, attributes: [...state.roles.get(name).attributes].filter(item => item !== 'INHERIT'),
      tables: [...state.tables].map(([table, { columns }]) => ({ table, privileges: Object.fromEntries(TABLE.map(word => [word, owns(name, table) || held(name, table, word) ? 'all' : BY_COLUMN.includes(word) ? columns.filter(column => held(name, table, word, column)) : []]).map(([word, value]) => [word, value.length || value === 'all' ? value : false])) })),
    })),
  };
}
