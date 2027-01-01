// database.schema() を、ER 図を描くためのデータにする。
export function erModel({ tables }) {
  const entities = tables.map(table => ({
    name: table.name,
    attributes: table.columns.map(column => ({
      name: column.name, type: column.type, required: column.notNull || column.primaryKey > 0, primaryKey: column.primaryKey > 0,
      foreignKey: table.foreignKeys.some(key => key.from === column.name),
      unique: table.indexes.some(index => index.unique && index.columns.length === 1 && index.columns[0] === column.name),
    })),
  }));
  const relations = tables.flatMap(table => {
    const groups = Map.groupBy(table.foreignKeys, key => key.id);
    return [...groups.values()].map(keys => {
      const columns = keys.map(key => key.from);
      // 参照先の列を省いた外部キーは、相手の主キーを指す。
      const parentKey = tables.find(item => item.name.toLowerCase() === keys[0].table.toLowerCase())
        ?.columns.filter(column => column.primaryKey).sort((a, b) => a.primaryKey - b.primaryKey).map(column => column.name) ?? [];
      const sameColumns = list => list.length === columns.length && columns.every(name => list.includes(name));
      const unique = sameColumns(table.columns.filter(column => column.primaryKey).map(column => column.name))
        || table.indexes.some(index => index.unique && sameColumns(index.columns));
      return {
        from: table.name, columns, to: keys[0].table, toColumns: keys.map((key, i) => key.to ?? parentKey[i]),
        cardinality: unique ? 'one-to-one' : 'many-to-one',
        required: columns.every(name => table.columns.find(column => column.name === name)?.notNull),
      };
    });
  });
  return { entities, relations };
}
