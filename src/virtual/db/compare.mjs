// 結果セットとテーブル内容の比較。

const key = value => {
  if (value === null) return 'null';
  if (value instanceof Uint8Array) return 'blob:' + [...value].join();
  return typeof value + ':' + value;
};

function sameValue(a, b, tolerance) {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= tolerance;
  return key(a) === key(b);
}
const sameRow = (a, b, tolerance) => a.length === b.length && a.every((value, i) => sameValue(value, b[i], tolerance));

// columnNames: 'exact'（大文字小文字は区別しない）| 'any_order' | 'ignore'
// rowOrder: true なら並び順も比べる。tolerance は数値の許容差。
export function compareResults(actual, expected, { columnNames = 'exact', rowOrder = false, tolerance = 0 } = {}) {
  const lower = list => list.map(name => name.toLowerCase());
  const wanted = lower(expected.columns);
  let rows = actual.rows;
  if (actual.columns.length !== wanted.length) return { equal: false, reason: 'COLUMN_COUNT' };
  if (columnNames !== 'ignore') {
    const given = lower(actual.columns);
    if (columnNames === 'any_order') {
      const order = wanted.map(name => given.indexOf(name));
      if (order.includes(-1) || new Set(order).size !== order.length) return { equal: false, reason: 'COLUMN_NAMES' };
      rows = rows.map(row => order.map(i => row[i]));
    } else if (given.join('\n') !== wanted.join('\n')) return { equal: false, reason: 'COLUMN_NAMES' };
  }
  if (actual.truncated) return { equal: false, reason: 'TOO_MANY_ROWS' };
  if (rows.length !== expected.rows.length) return { equal: false, reason: 'ROW_COUNT' };
  if (rows.every((row, i) => sameRow(row, expected.rows[i], tolerance))) return { equal: true, reason: null };
  const rest = [...expected.rows];
  for (const row of rows) {
    const at = rest.findIndex(item => sameRow(row, item, tolerance));
    if (at < 0) return { equal: false, reason: 'ROW_VALUES' };
    rest.splice(at, 1);
  }
  return rowOrder ? { equal: false, reason: 'ROW_ORDER' } : { equal: true, reason: null };
}

// 2つの contents() の差。意図しない変更（データ破壊）の検出に使う。
export function diffContents(before, after) {
  const changes = [];
  for (const table of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const [a, b] = [before[table], after[table]];
    if (!a || !b) { changes.push({ table, type: a ? 'table_dropped' : 'table_added' }); continue; }
    if (a.columns.join('\n') !== b.columns.join('\n')) changes.push({ table, type: 'columns_changed' });
    const keys = a.primaryKey.length ? a.primaryKey : a.columns;
    // 主キーのない表では同じ行が複数ありうるため、出現回数も識別に含める。
    const byKey = ({ columns, rows }) => {
      const counts = new Map();
      return new Map(rows.map(row => {
        const id = keys.map(name => key(row[columns.indexOf(name)] ?? null)).join('|');
        counts.set(id, (counts.get(id) ?? 0) + 1);
        return [id + '#' + counts.get(id), Object.fromEntries(columns.map((name, i) => [name, row[i]]))];
      }));
    };
    const [old, now] = [byKey(a), byKey(b)];
    for (const [id, row] of old) {
      const next = now.get(id);
      if (!next) { changes.push({ table, type: 'deleted', row }); continue; }
      const columns = Object.keys(row).filter(name => key(row[name]) !== key(next[name] ?? null));
      if (columns.length) changes.push({ table, type: 'updated', columns, row, next });
    }
    for (const [id, row] of now) if (!old.has(id)) changes.push({ table, type: 'inserted', row });
  }
  return changes;
}
