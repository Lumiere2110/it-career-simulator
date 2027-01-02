// 表の設計を確かめる道具。正規形、関数従属、テーブル定義書、ER 図の配置と差分、索引の見直し。表示はせず、データだけを返す。
// 正規形は、列の意味（どの列が決まれば、どの列が決まるか）を人が決めて渡したときだけ判定できる。今のデータからは「従属していないこと」しか分からない。
import { erModel } from './er.mjs';

const has = (set, list) => list.every(item => set.has(item));
const same = (a, b) => a.length === b.length && a.every(item => b.includes(item));

// left の列が決まると、決まる列の全部。
export function closure(left, dependencies) {
  const found = new Set(left);
  for (let size = -1; size !== found.size;) {
    size = found.size;
    for (const [from, to] of dependencies) if (has(found, from)) to.forEach(item => found.add(item));
  }
  return [...found];
}

const MAX_COLUMNS = 16;
// 行を1つに決められる、むだのない列の組の全部（候補キー）。
export function candidateKeys(columns, dependencies) {
  if (columns.length > MAX_COLUMNS) return [];
  const decided = new Set(dependencies.flatMap(([, to]) => to));
  const core = columns.filter(name => !decided.has(name)); // どこからも決まらない列は、必ずキーに入る
  const rest = columns.filter(name => decided.has(name));
  const keys = [];
  const sets = Array.from({ length: 2 ** rest.length }, (_, bits) => rest.filter((__, i) => bits & (1 << i))).sort((a, b) => a.length - b.length);
  for (const extra of sets) {
    const key = [...core, ...extra];
    if (!keys.some(small => small.every(name => key.includes(name))) && closure(key, dependencies).length >= columns.length && has(new Set(closure(key, dependencies)), columns)) keys.push(key);
  }
  return keys;
}

// dependencies は [[決める列], [決まる列]] の配列。戻り値の form は 1・2・3・'BCNF'。violations は、上の形を妨げている従属。
// 1つの欄に1つの値（第1正規形）は、列の中身の意味なので、ここでは満たしているものとして扱う。
export function normalForm(columns, dependencies) {
  const known = new Set(columns);
  const odd = dependencies.flat(2).find(name => !known.has(name));
  if (odd !== undefined) return { code: 'UNKNOWN_COLUMN', subject: odd };
  if (columns.length > MAX_COLUMNS) return { code: 'LIMIT_EXCEEDED' };
  const keys = candidateKeys(columns, dependencies);
  const prime = new Set(keys.flat());
  const violations = [];
  for (const [from, to] of dependencies) {
    for (const name of to.filter(item => !from.includes(item))) {
      if (has(new Set(closure(from, dependencies)), columns)) continue;
      const partial = keys.some(key => from.length < key.length && from.every(item => key.includes(item)));
      const form = prime.has(name) ? 'BCNF' : partial ? 2 : 3;
      violations.push({ form, from, to: name, reason: { 2: `${name} は、主キーの一部（${from.join('、')}）だけで決まります。`, 3: `${name} は、主キーではなく ${from.join('、')} で決まります。`, BCNF: `${from.join('、')} は候補キーではないのに、${name} を決めています。` }[form] });
    }
  }
  const broken = form => violations.some(item => item.form === form);
  return { code: 'OK', form: broken(2) ? 1 : broken(3) ? 2 : broken('BCNF') ? 3 : 'BCNF', keys, violations };
}

// 第3正規形への分割の案。最小の従属を作り、同じ列で決まるものを1つの表にまとめる。
export function decompose(columns, dependencies) {
  if (normalForm(columns, dependencies).code !== 'OK') return [];
  let list = dependencies.flatMap(([from, to]) => to.filter(name => !from.includes(name)).map(name => [[...new Set(from)], name]));
  const asPairs = items => items.map(([from, to]) => [from, [to]]);
  list = list.map(([from, to]) => { let left = from; for (const name of from) { const less = left.filter(item => item !== name); if (less.length && closure(less, asPairs(list)).includes(to)) left = less; } return [left, to]; });
  for (let i = list.length - 1; i >= 0; i -= 1) { const others = list.filter((_, at) => at !== i); if (closure(list[i][0], asPairs(others)).includes(list[i][1])) list = others; }
  const tables = [];
  for (const [from, to] of list) {
    const found = tables.find(table => same(table.key, from));
    if (found) { if (!found.columns.includes(to)) found.columns.push(to); } else tables.push({ key: from, columns: [...from, to] });
  }
  const keys = candidateKeys(columns, dependencies);
  // どの表にも元の行を決める列の組がなければ、つなぐ表を足す。
  if (!tables.some(table => keys.some(key => key.every(name => table.columns.includes(name))))) tables.push({ key: keys[0], columns: [...keys[0]] });
  return tables.filter((table, i) => !tables.some((other, at) => at !== i && table.columns.every(name => other.columns.includes(name)) && (other.columns.length > table.columns.length || at < i)));
}

// 今のデータが、その従属に反していないか。反する例があれば、従属ではないと言い切れる。なくても、正しいとは言い切れない。
export function checkDependency(database, table, from, to) {
  const catalog = database.schema().tables.find(item => item.name.toLowerCase() === String(table).toLowerCase());
  if (!catalog) return { code: 'UNKNOWN_TABLE' };
  const odd = [...from, ...to].find(name => !catalog.columns.some(column => column.name === name));
  if (!from.length || !to.length || odd !== undefined) return { code: 'UNKNOWN_COLUMN', subject: odd ?? '' };
  const quote = name => '"' + name.replaceAll('"', '""') + '"';
  const left = from.map(quote).join(', ');
  const sql = `SELECT ${left}, count(*) AS variations FROM (SELECT DISTINCT ${left}, ${to.map(quote).join(', ')} FROM ${quote(catalog.name)} WHERE ${from.map(name => `${quote(name)} IS NOT NULL`).join(' AND ')}) GROUP BY ${left} HAVING count(*) > 1 ORDER BY ${left} LIMIT 20`;
  const { code, results } = database.execute(sql);
  return code === 'OK' ? { code, holds: results[0].rows.length === 0, examples: results[0].rows } : { code };
}

// ER 図 --------------------------------------------------------------

// 線の両端の数。parent は参照される側、child は参照する側。
export function erDiagram(schema) {
  const { entities, relations } = erModel(schema);
  const lines = relations.map(relation => {
    const key = entities.find(item => item.name === relation.from).attributes.filter(item => item.primaryKey).map(item => item.name);
    return {
      ...relation, id: `${relation.from}(${relation.columns.join(',')})->${relation.to}`,
      parent: { min: relation.required ? 1 : 0, max: 1 }, child: { min: 0, max: relation.cardinality === 'one-to-one' ? 1 : null },
      // 参照する列が自分の主キーに含まれるか（親がないと存在できない表）。
      identifying: relation.columns.every(name => key.includes(name)), self: relation.from.toLowerCase() === relation.to.toLowerCase(),
    };
  });
  // 2つの外部キーだけが主キーの表は、多対多をつなぐ表。
  const bridges = entities.filter(entity => {
    const own = lines.filter(line => line.from === entity.name && line.identifying);
    const key = entity.attributes.filter(item => item.primaryKey).map(item => item.name);
    return own.length >= 2 && same([...new Set(own.flatMap(line => line.columns))], key);
  }).map(entity => entity.name);
  return { entities, relations: lines, bridges };
}

const SIZE = { width: 220, head: 32, row: 22, gapX: 90, gapY: 40 };
// 画面に置く場所の案。参照される表を左、参照する表を右に置く。同じ構造なら、いつも同じ配置になる。
export function layoutEr({ entities, relations }) {
  const level = new Map(entities.map(item => [item.name.toLowerCase(), 0]));
  for (let round = 0; round < entities.length; round += 1) for (const { from, to, self } of relations) {
    const [child, parent] = [from.toLowerCase(), to.toLowerCase()];
    if (!self && level.has(parent) && level.get(child) <= level.get(parent) && level.get(parent) + 1 < entities.length) level.set(child, level.get(parent) + 1);
  }
  const bottoms = new Map();
  const boxes = entities.map(({ name, attributes }) => {
    const column = level.get(name.toLowerCase());
    const y = bottoms.get(column) ?? 0;
    const height = SIZE.head + attributes.length * SIZE.row;
    bottoms.set(column, y + height + SIZE.gapY);
    return { name, x: column * (SIZE.width + SIZE.gapX), y, width: SIZE.width, height };
  });
  const box = name => boxes.find(item => item.name.toLowerCase() === name.toLowerCase());
  const at = (name, column) => { const place = box(name); const row = entities.find(item => item.name === place.name).attributes.findIndex(item => item.name.toLowerCase() === String(column).toLowerCase()); return place.y + SIZE.head + (Math.max(row, 0) + 0.5) * SIZE.row; };
  const lines = relations.filter(item => box(item.to)).map(item => {
    const [child, parent] = [box(item.from), box(item.to)];
    const leftward = child.x > parent.x;
    return { id: item.id, from: { x: leftward ? child.x : child.x + child.width, y: at(item.from, item.columns[0]) }, to: { x: parent.x + parent.width, y: at(item.to, item.toColumns[0]) } };
  });
  return { width: Math.max(0, ...boxes.map(item => item.x + item.width)), height: Math.max(0, ...boxes.map(item => item.y + item.height)), boxes, lines };
}

// 2つの erDiagram() の差。図で色を分けるために使う。
export function diffEr(before, after) {
  const marks = (old, now, id, view) => {
    const [a, b] = [new Map(old.map(item => [id(item), item])), new Map(now.map(item => [id(item), item]))];
    return [...new Set([...a.keys(), ...b.keys()])].sort().map(name => ({ id: name, change: !a.has(name) ? 'added' : !b.has(name) ? 'removed' : JSON.stringify(view(a.get(name))) === JSON.stringify(view(b.get(name))) ? 'same' : 'changed' }));
  };
  const attributes = after.entities.flatMap(entity => {
    const old = before.entities.find(item => item.name.toLowerCase() === entity.name.toLowerCase());
    return old ? marks(old.attributes, entity.attributes, item => item.name.toLowerCase(), item => item).filter(item => item.change !== 'same').map(item => ({ ...item, entity: entity.name })) : [];
  });
  return {
    entities: marks(before.entities, after.entities, item => item.name.toLowerCase(), item => item.attributes), attributes,
    relations: marks(before.relations, after.relations, item => item.id.toLowerCase(), ({ parent, child, identifying }) => ({ parent, child, identifying })),
  };
}

// テーブル定義書 ------------------------------------------------------

// catalog は catalogOf() の結果。notes は { 表: { summary, columns: { 列: 説明 } } }。
export function tableDefinitions(catalog, notes = {}) {
  // 参照先の列を省いた外部キーは、参照先の主キーを指す。
  const target = ({ columns, references }, name) => references.columns[columns.indexOf(name)]
    ?? catalog.tables.find(table => table.name.toLowerCase() === references.table.toLowerCase())?.constraints.find(item => item.type === 'PRIMARY KEY')?.columns[columns.indexOf(name)] ?? '主キー';
  const tables = catalog.tables.map(table => {
    const note = Object.entries(notes).find(([name]) => name.toLowerCase() === table.name.toLowerCase())?.[1] ?? {};
    const inside = (type, name) => table.constraints.some(item => item.type === type && item.columns.includes(name));
    return {
      name: table.name, summary: note.summary ?? '', rowCount: table.rowCount,
      columns: table.columns.map((column, i) => {
        const key = table.constraints.find(item => item.type === 'FOREIGN KEY' && item.columns.includes(column.name));
        return {
          no: i + 1, name: column.name, type: column.type, required: column.notNull || column.primaryKey > 0, key: column.primaryKey || null, defaultValue: column.defaultValue,
          unique: inside('UNIQUE', column.name), references: key ? `${key.references.table}.${target(key, column.name)}` : null, note: note.columns?.[column.name] ?? '',
        };
      }),
      checks: table.constraints.filter(item => item.type === 'CHECK').map(item => item.expression),
      references: table.constraints.filter(item => item.type === 'FOREIGN KEY').map(({ columns, references, onUpdate, onDelete }) => ({ columns, ...references, onUpdate, onDelete })),
      indexes: table.indexes.map(({ name, columns, unique, automatic }) => ({ name, columns, unique, automatic })),
    };
  });
  // 説明の抜け。定義書として渡す前に、人が書く所。
  const missing = tables.flatMap(table => [...(table.summary ? [] : [table.name]), ...table.columns.filter(column => !column.note).map(column => `${table.name}.${column.name}`)]);
  return { tables, missing };
}

const cell = value => String(value ?? '').replaceAll('|', '\\|').replaceAll('\n', ' ');
export const definitionsText = ({ tables }) => tables.map(table => `## ${table.name}\n\n${table.summary ? table.summary + '\n\n' : ''}| No | 列 | 型 | 必須 | 主キー | 既定値 | 参照 | 説明 |\n| --- | --- | --- | --- | --- | --- | --- | --- |\n${
  table.columns.map(item => `| ${[item.no, item.name, item.type, item.required ? '○' : '', item.key ?? '', item.defaultValue, item.references, item.note].map(cell).join(' | ')} |`).join('\n')}\n${
  table.checks.length ? `\n条件: ${table.checks.map(item => `\`${item}\``).join('、')}\n` : ''}${table.indexes.length ? `\n索引: ${table.indexes.map(item => `${item.name}（${item.columns.map(name => name ?? '式').join('、')}${item.unique ? '、重複禁止' : ''}）`).join('、')}\n` : ''}`).join('\n');

// 索引の見直し。今の構造だけから言えること。効果は実行計画で確かめる。
export function reviewIndexes(catalog) {
  return catalog.tables.flatMap(table => {
    const found = [];
    const key = table.constraints.find(item => item.type === 'PRIMARY KEY')?.columns ?? [];
    const starts = (list, columns) => columns.length <= list.length && columns.every((name, i) => name !== null && name === list[i]);
    for (const index of table.indexes.filter(item => !item.automatic)) {
      const other = table.indexes.find(item => item !== index && starts(item.columns, index.columns) && (!index.unique || item.unique) && (item.columns.length > index.columns.length || item.automatic || table.indexes.indexOf(item) < table.indexes.indexOf(index)));
      if (other) found.push({ kind: 'REDUNDANT', table: table.name, index: index.name, by: other.name, text: `${index.name} は ${other.name} と先頭の列が同じです。部分索引でなければ、消しても検索は遅くなりません。` });
    }
    for (const item of table.constraints.filter(entry => entry.type === 'FOREIGN KEY')) {
      if (!starts(key, item.columns) && !table.indexes.some(index => starts(index.columns, item.columns))) found.push({ kind: 'FOREIGN_KEY_WITHOUT_INDEX', table: table.name, columns: item.columns, text: `${item.columns.join('、')} に索引がありません。${item.references.table} の行を消すたびに、${table.name} を全部調べます。` });
    }
    return found;
  });
}
