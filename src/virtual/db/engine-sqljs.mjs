// sql.js（SQLite の WASM 版、MIT）用のアダプター。初期化済みの SQL を受け取る。
//   const SQL = await initSqlJs({ locateFile }); const engine = createSqlJsEngine(SQL);
// sql.js の公開 API に沿って書いた未検証の実装。採用と検証は ADR 001 の判断を待つ。

export function createSqlJsEngine(SQL) {
  return {
    open() {
      const db = new SQL.Database();
      db.run('PRAGMA foreign_keys = ON');
      const connection = {
        run(sql, params, maxRows) {
          const statement = db.prepare(sql);
          try {
            if (params.length) statement.bind(params);
            const rows = [];
            let truncated = false;
            while (statement.step()) {
              if (rows.length < maxRows) rows.push(statement.get());
              else truncated = true;
            }
            return { columns: statement.getColumnNames(), rows, truncated };
          } finally {
            statement.free();
          }
        },
        // sql.js に取引状態の取得はない。取引中だけ失敗する BEGIN で調べる。
        inTransaction() {
          try { db.run('BEGIN'); } catch { return true; }
          db.run('ROLLBACK');
          return false;
        },
        close: () => db.close(),
      };
      return connection;
    },
  };
}
