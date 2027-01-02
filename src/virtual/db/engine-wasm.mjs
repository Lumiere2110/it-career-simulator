// 公式 SQLite WASM のエンジン。読み込みにネットワークを使わず、メモリ上の DB だけを開く。
import { t as initSqlite } from './vendor/sqlite3.mjs';

export const ENGINE_LIMITS = { memoryBytes: 64 * 1024 * 1024, milliseconds: 1000, valueBytes: 1_000_000, resultBytes: 1024 * 1024 };

const PAGE = 65536;
// quick_check は、CHECK や NOT NULL の付いた列を ALTER TABLE で足すとき、SQLite 自身が内部で使う。利用者が直接使うことは statements.mjs が断る。
const READ_PRAGMAS = ['quick_check', 'table_info', 'table_xinfo', 'index_list', 'index_info', 'foreign_key_list', 'foreign_key_check', 'integrity_check'];
const DENIED_FUNCTIONS = ['load_extension', 'readfile', 'writefile', 'edit', 'randomblob', 'zeroblob', 'fts3_tokenizer'];

// 大きな整数は、値が変わらないように文字列で返す。
// プレイヤーの SQL を動かす接続の制限。初期データを入れた後に seal() で掛け、外すことはできない。
// 1つの関数の中では時間の制限が働かないので、値の長さを先に抑える。
export const SEALED_LIMITS = { checks: 2_500_000, milliseconds: 1500, valueBytes: 8000, resultBytes: 256 * 1024, pages: 2048, checkEvery: 20 };
const SEALED_FUNCTIONS = new Set(('count sum avg min max total coalesce ifnull nullif iif abs round length lower upper trim ltrim rtrim substr substring replace instr like quote changes typeof '
  + 'date time datetime julianday strftime group_concat string_agg printf row_number rank dense_rank percent_rank cume_dist ntile glob lag lead first_value last_value nth_value').split(' '));
// ALTER TABLE が SQLite の中で使う関数。利用者は直接呼べない。
const ALTER_FUNCTIONS = /^sqlite_(rename|drop|fail|add|find)/;
// 表のように使える関数（json_each など）と、DB の内部を見せる表。
// pragma_quick_check は、データのある表に制約付きの列を足すとき、SQLite が中で使う。
const HIDDEN_TABLES = /^(json|pragma_(?!quick_check$)|dbstat|sqlite_(?!schema$|master$|sequence$|temp)|generate_series|bytecode|tables_used)/i;
// 標準の LIKE は、% が多いと急に遅くなる。1度ずつしか戻らない方法に替える。英字の大文字と小文字は区別しない（SQLite と同じ）。
const fold = text => text.replace(/[A-Z]/g, letter => letter.toLowerCase());
export const likeMatch = (pattern, value) => pattern === null || value === null ? null : match(fold(String(pattern)), fold(String(value)), '%', '_');
export function globMatch(pattern, value) {
  if (pattern === null || value === null) return null;
  return match(globParts(String(pattern)), String(value), '*', '?');
}
// [a-z] や [^0-9] を、文字の範囲の一覧にする。閉じていない [ は、何にも合わない。
function globParts(pattern) {
  const p = Array.from(pattern);
  const parts = [];
  for (let i = 0; i < p.length; i += 1) {
    if (p[i] !== '[') { parts.push(p[i]); continue; }
    const set = { not: p[i + 1] === '^', ranges: [] };
    i += set.not ? 2 : 1;
    if (p[i] === ']') { set.ranges.push([']', ']']); i += 1; }
    let before = null;
    for (; i < p.length && p[i] !== ']'; i += 1) {
      if (p[i] === '-' && before !== null && i + 1 < p.length && p[i + 1] !== ']') { set.ranges.push([before, p[i + 1]]); before = null; i += 1; } else { set.ranges.push([p[i], p[i]]); before = p[i]; }
    }
    parts.push(i < p.length ? { not: set.not, ranges: set.ranges.map(pair => pair.map(char => char.codePointAt(0))) } : { not: false, ranges: [] });
  }
  return parts;
}
const fits = ({ not, ranges }, char) => { const code = char.codePointAt(0); return ranges.some(([from, to]) => from <= code && code <= to) !== not; };
function match(pattern, value, many, one) {
  const p = typeof pattern === 'string' ? Array.from(pattern) : pattern;
  const v = Array.from(value);
  let [i, j, star, mark] = [0, 0, -1, 0];
  while (j < v.length) {
    if (p[i] === many) { star = i; mark = j; i += 1; } else if (i < p.length && (p[i] === one || p[i] === v[j] || (typeof p[i] === 'object' && fits(p[i], v[j])))) { i += 1; j += 1; } else if (star >= 0) { i = star + 1; mark += 1; j = mark; } else return 0;
  }
  while (p[i] === many) i += 1;
  return i === p.length ? 1 : 0;
}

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
      let sealed = false;
      let deadline = Infinity;
      let checks = Infinity; // 残りの処理量。端末の速さで、正しい SQL が時間切れにならないように、時間より先にこれで止める
      let remainingResultBytes = limits.resultBytes;
      capi.sqlite3_progress_handler(db.pointer, 1000, () => (now() > deadline ? 1 : 0), 0);
      capi.sqlite3_limit(db.pointer, capi.SQLITE_LIMIT_ATTACHED, 0);
      capi.sqlite3_limit(db.pointer, capi.SQLITE_LIMIT_LENGTH, limits.valueBytes);
      // 文の種類は statements.mjs でも調べる。ここは、そこをすり抜けた操作を SQLite 自身に断らせる二重の確認。
      capi.sqlite3_set_authorizer(db.pointer, (_, action, first, second) => {
        if (action === capi.SQLITE_ATTACH || action === capi.SQLITE_DETACH || action === capi.SQLITE_CREATE_VTABLE) return capi.SQLITE_DENY;
        if (action === capi.SQLITE_PRAGMA && !internal && !READ_PRAGMAS.includes(first?.toLowerCase())) return capi.SQLITE_DENY;
        if (sealed && action === capi.SQLITE_RECURSIVE) return capi.SQLITE_DENY;
        if (sealed && action === capi.SQLITE_FUNCTION && !SEALED_FUNCTIONS.has(second?.toLowerCase()) && !ALTER_FUNCTIONS.test(second ?? '')) return capi.SQLITE_DENY;
        if (sealed && action === capi.SQLITE_READ && HIDDEN_TABLES.test(first ?? '')) return capi.SQLITE_DENY;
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
        // プレイヤーの SQL を動かす前に呼ぶ。この接続では、以後ずっと制限が掛かる。
        seal() {
          if (sealed) return;
          internal = true;
          try { db.exec('PRAGMA max_page_count = ' + SEALED_LIMITS.pages); } finally { internal = false; }
          db.createFunction('like', (_, pattern, value) => likeMatch(pattern, value), { arity: 2, deterministic: true });
          db.createFunction('glob', (_, pattern, value) => globMatch(pattern, value), { arity: 2, deterministic: true });
          for (const [name, value] of [['LENGTH', SEALED_LIMITS.valueBytes], ['SQL_LENGTH', 64 * 1024], ['COLUMN', 100], ['EXPR_DEPTH', 100], ['COMPOUND_SELECT', 20], ['FUNCTION_ARG', 20], ['TRIGGER_DEPTH', 10]]) capi.sqlite3_limit(db.pointer, capi['SQLITE_LIMIT_' + name], value);
          capi.sqlite3_progress_handler(db.pointer, SEALED_LIMITS.checkEvery, () => ((checks -= 1) < 0 || now() > deadline ? 1 : 0), 0);
          sealed = true;
        },
        // 次に呼ぶまでの run 全体に使える時間。null なら制限しない。
        limitTime(milliseconds = sealed ? SEALED_LIMITS.milliseconds : limits.milliseconds) {
          deadline = milliseconds === null ? Infinity : now() + milliseconds;
          checks = milliseconds === null ? Infinity : SEALED_LIMITS.checks;
          if (milliseconds !== null) remainingResultBytes = sealed ? SEALED_LIMITS.resultBytes : limits.resultBytes;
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
