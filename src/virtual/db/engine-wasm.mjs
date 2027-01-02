// 公式 SQLite WASM のエンジン。読み込みにネットワークを使わず、メモリ上の DB だけを開く。
import { t as initSqlite } from './vendor/sqlite3.mjs';

export const ENGINE_LIMITS = { memoryBytes: 64 * 1024 * 1024, milliseconds: 1000, valueBytes: 1_000_000, resultBytes: 1024 * 1024 };

const PAGE = 65536;
// quick_check は、CHECK や NOT NULL の付いた列を ALTER TABLE で足すとき、SQLite 自身が内部で使う。利用者が直接使うことは statements.mjs が断る。
const READ_PRAGMAS = ['quick_check', 'table_info', 'table_xinfo', 'index_list', 'index_info', 'foreign_key_list', 'foreign_key_check', 'integrity_check'];
const DENIED_FUNCTIONS = ['load_extension', 'readfile', 'writefile', 'edit', 'randomblob', 'zeroblob', 'fts3_tokenizer'];

// 大きな整数は、値が変わらないように文字列で返す。
const readable = value => typeof value === 'bigint'
  ? (Number.isSafeInteger(Number(value)) ? Number(value) : String(value)) : value;
const encoder = new TextEncoder();
const sizeOf = value => typeof value === 'string' ? encoder.encode(value).length : value?.byteLength ?? 8;

// SQL の時間制限に使う時計。端末が眠る・タブが凍結するなどで計算が止まっていた時間は数えない。
export function createClock(read) {
  let [last, total] = [read(), 0];
  return () => { const now = read(); total += Math.min(now - last, 200); last = now; return total; };
}

// wasm は sqlite3.wasm の中身。now は単調に増えるミリ秒の時計。
export async function createWasmEngine({ wasm, now, limits = ENGINE_LIMITS }) {
  // ホストの保存領域を使う部品と、補助 Worker を読み込ませない。
  globalThis.sqlite3ApiConfig = { disable: { vfs: {
    kvvfs: true, opfs: true, 'opfs-vfs': true, 'opfs-wl': true, 'opfs-sahpool': true,
  } } };
  const sqlite3 = await initSqlite({
    wasmMemory: new WebAssembly.Memory({ initial: 8 * 1024 * 1024 / PAGE, maximum: limits.memoryBytes / PAGE }),
    instantiateWasm: (imports, done) => { WebAssembly.instantiate(wasm, imports).then(({ instance }) => done(instance)); },
    print: () => {}, printErr: () => {},
  });
  const { capi, oo1 } = sqlite3;
  sqlite3.config.warn = sqlite3.config.error = sqlite3.config.log = () => {};

  return {
    version: sqlite3.version.libVersion,
    open() {
      const db = new oo1.DB(':memory:', 'c');
      let internal = true;
      let deadline = Infinity;
      let remainingResultBytes = limits.resultBytes;
      capi.sqlite3_progress_handler(db.pointer, 1000, () => (now() > deadline ? 1 : 0), 0);
      capi.sqlite3_limit(db.pointer, capi.SQLITE_LIMIT_ATTACHED, 0);
      capi.sqlite3_limit(db.pointer, capi.SQLITE_LIMIT_LENGTH, limits.valueBytes);
      // 文の種類は statements.mjs でも調べる。ここは、そこをすり抜けた操作を SQLite 自身に断らせる二重の確認。
      capi.sqlite3_set_authorizer(db.pointer, (_, action, first, second) => {
        if (action === capi.SQLITE_ATTACH || action === capi.SQLITE_DETACH || action === capi.SQLITE_CREATE_VTABLE) return capi.SQLITE_DENY;
        if (action === capi.SQLITE_PRAGMA && !internal && !READ_PRAGMAS.includes(first?.toLowerCase())) return capi.SQLITE_DENY;
        if (action === capi.SQLITE_FUNCTION && DENIED_FUNCTIONS.includes(second?.toLowerCase())) return capi.SQLITE_DENY;
        return capi.SQLITE_OK;
      }, 0);
      const foreignKeys = on => {
        internal = true;
        try { db.exec('PRAGMA foreign_keys = ' + (on ? 'ON' : 'OFF')); } finally { internal = false; }
      };
      foreignKeys(true);

      return {
        foreignKeys,
        // 次に呼ぶまでの run 全体に使える時間。null なら制限しない。
        limitTime(milliseconds = limits.milliseconds) {
          deadline = milliseconds === null ? Infinity : now() + milliseconds;
          if (milliseconds !== null) remainingResultBytes = limits.resultBytes;
        },
        run(sql, params, maxRows) {
          let statement;
          try {
            statement = db.prepare(sql);
            if (params.length) statement.bind(params);
            const columns = statement.columnCount ? statement.getColumnNames() : [];
            const rows = [];
            let truncated = false;
            let bytes = 0;
            while (statement.step()) {
              if (columns.length === 0) continue;
              if (rows.length >= maxRows || (maxRows !== Infinity && remainingResultBytes === 0)) { truncated = true; continue; }
              const row = statement.get([]).map(readable);
              if (maxRows !== Infinity) {
                const bytes = row.reduce((sum, value) => sum + sizeOf(value), 0);
                if (bytes > remainingResultBytes) {
                  remainingResultBytes = 0;
                  truncated = true;
                  continue;
                }
                remainingResultBytes -= bytes;
              }
              rows.push(row);
            }
            // SQLite の仮想機械が進めた命令の数。速さの目安で、端末の性能に左右されない。
            const steps = capi.sqlite3_stmt_status(statement.pointer, capi.SQLITE_STMTSTATUS_VM_STEP, 0);
            return { columns, rows, truncated, steps };
          } catch (error) {
            throw new Error(String(error?.message ?? error).replace(/^SQLITE_\w+: sqlite3 result code \d+: /, ''));
          } finally {
            statement?.finalize();
          }
        },
        inTransaction: () => capi.sqlite3_get_autocommit(db.pointer) === 0,
        close: () => db.close(),
      };
    },
  };
}
