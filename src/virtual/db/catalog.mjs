// 構造の一覧と差分。画面は持たず、表示に使うデータだけを返す。
import { tokenize } from './statements.mjs';

const bare = text => text.replace(/^["`[]|["`\]]$/g, '');

// CREATE TABLE の文から CHECK の式を取り出す。SQLite には一覧を返す機能がない。
export function checksOf(sql) {
  const tokens = tokenize(sql);
  const found = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i].upper !== 'CHECK' || tokens[i].type !== 'word') continue;
    let at = i + 1;
    while (tokens[at]?.type === 'space') at += 1;
    if (tokens[at]?.text !== '(') continue;
    let depth = 0;
    let end = at;
    for (; end < tokens.length; end += 1) {
      if (tokens[end].text === '(') depth += 1;
      if (tokens[end].text === ')') { depth -= 1; if (!depth) break; }
    }
    const before = tokens.slice(0, i).filter(token => token.type !== 'space').slice(-2);
    found.push({ name: before[0]?.upper === 'CONSTRAINT' ? bare(before[1].text) : null, expression: sql.slice(tokens[at].at + 1, tokens[end]?.at).trim() });
  }
  return found;
}

// 宣言した型の名前から、SQLite が実際に使う型の親和性を求める。
export function affinityOf(type) {
  const name = type.toUpperCase();
  if (name.includes('INT')) return 'INTEGER';
  if (/CHAR|CLOB|TEXT/.test(name)) return 'TEXT';
  if (name === '' || name.includes('BLOB')) return 'BLOB';
  return /REAL|FLOA|DOUB/.test(name) ? 'REAL' : 'NUMERIC';
}

// 表・列・制約・索引・VIEW・トリガーの一覧。
export function catalogOf(database) {
  const schema = database.schema();
  const triggers = database.execute("SELECT name, tbl_name, sql FROM sqlite_schema WHERE type = 'trigger' ORDER BY name").results[0].rows;
  const tables = schema.tables.map(table => {
    const key = table.columns.filter(column => column.primaryKey).sort((a, b) => a.primaryKey - b.primaryKey).map(column => column.name);
    const references = [...Map.groupBy(table.foreignKeys, item => item.id).values()];
    return {
      name: table.name, rowCount: table.rowCount, sql: table.sql,
      columns: table.columns.map(column => ({ ...column, affinity: affinityOf(column.type) })),
      constraints: [
        ...(key.length ? [{ type: 'PRIMARY KEY', name: null, columns: key }] : []),
        ...table.columns.filter(column => column.notNull).map(column => ({ type: 'NOT NULL', name: null, columns: [column.name] })),
        ...table.indexes.filter(index => index.origin === 'u').map(index => ({ type: 'UNIQUE', name: null, columns: index.columns })),
        ...references.map(keys => ({ type: 'FOREIGN KEY', name: null, columns: keys.map(item => item.from), references: { table: keys[0].table, columns: keys.map(item => item.to) }, onUpdate: keys[0].onUpdate, onDelete: keys[0].onDelete })),
        ...checksOf(table.sql).map(check => ({ type: 'CHECK', name: check.name, columns: [], expression: check.expression })),
      ],
      indexes: table.indexes.map(index => ({ ...index, automatic: index.origin !== 'c' })),
      triggers: triggers.filter(([, name]) => name.toLowerCase() === table.name.toLowerCase()).map(([name, , sql]) => ({ name, sql })),
    };
  });
  return { tables, views: schema.views };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const byName = list => new Map(list.map(item => [item.name.toLowerCase(), item]));

// 2つの catalogOf() の差。type は added・removed・changed。
export function diffCatalogs(before, after) {
  const changes = [];
  const compare = (object, old, now, table, view) => {
    for (const [name, item] of old) if (!now.has(name)) changes.push({ type: 'removed', object, table, name: item.name, before: view(item) });
    for (const [name, item] of now) {
      const other = old.get(name);
      if (!other) changes.push({ type: 'added', object, table, name: item.name, after: view(item) });
      else if (!same(view(other), view(item))) changes.push({ type: 'changed', object, table, name: item.name, before: view(other), after: view(item) });
    }
  };
  const [old, now] = [byName(before.tables), byName(after.tables)];
  compare('table', old, now, null, table => table.name);
  for (const [name, table] of now) {
    const other = old.get(name);
    if (!other) continue;
    compare('column', byName(other.columns), byName(table.columns), table.name, ({ type, notNull, defaultValue, primaryKey }) => ({ type, notNull, defaultValue, primaryKey }));
    const made = list => byName(list.filter(index => !index.automatic));
    compare('index', made(other.indexes), made(table.indexes), table.name, ({ columns, unique }) => ({ columns, unique }));
    compare('trigger', byName(other.triggers), byName(table.triggers), table.name, ({ sql }) => sql);
    // 名前のない制約は、内容そのもので対応を取る。
    const keyed = list => byName(list.filter(item => item.type !== 'NOT NULL' && item.type !== 'PRIMARY KEY').map(item => ({ ...item, name: item.name ?? `${item.type} ${JSON.stringify([item.columns, item.references, item.expression, item.onDelete, item.onUpdate])}` })));
    compare('constraint', keyed(other.constraints), keyed(table.constraints), table.name, ({ type, columns, references, expression, onDelete }) => ({ type, columns, references, expression, onDelete }));
  }
  compare('view', byName(before.views), byName(after.views), null, ({ sql }) => sql);
  return changes;
}
