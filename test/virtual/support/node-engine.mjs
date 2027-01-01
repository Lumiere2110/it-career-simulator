// 比較用の SQLite エンジン（Node.js 内蔵の node:sqlite）。:memory: だけを開く。時間の制限はない。
import { DatabaseSync } from 'node:sqlite';

const simplify = value => typeof value === 'bigint'
  ? (Number.isSafeInteger(Number(value)) ? Number(value) : String(value)) : value;

export const nodeEngine = {
  open() {
    const db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: true });
    return {
      foreignKeys: on => db.exec('PRAGMA foreign_keys = ' + (on ? 'ON' : 'OFF')),
      limitTime: () => {},
      run(sql, params, maxRows) {
        const statement = db.prepare(sql);
        statement.setReadBigInts(true);
        statement.setReturnArrays(true);
        const columns = statement.columns().map(column => column.name);
        const rows = [];
        let truncated = false;
        for (const row of statement.iterate(...params)) {
          if (rows.length < maxRows) rows.push(row.map(simplify));
          else truncated = true;
        }
        return { columns, rows, truncated };
      },
      inTransaction: () => db.isTransaction,
      close: () => db.close(),
    };
  },
};
