// 複数の利用者が同時に使うときの、行ロックと見え方の教材用モデル。PostgreSQL の READ COMMITTED と REPEATABLE READ の決まりを、1文ずつ進めて見せる。
// 本物の同時実行ではない。SQL を読んで動かすのは SQLite で、どの版を見せるか、だれが待つかをここで決めている。
//
//   const lab = createSessions(engine, { setup, names: ['a', 'b'] });
//   lab.step('a', 'BEGIN');                          → { code, status: 'done' | 'waiting' | 'failed', result, woken }
//   lab.step('b', 'UPDATE …');                       待つときは status が waiting。相手が終わると、woken に続きの結果が入る
//   lab.view();                                      だれが、どの行をロックし、だれを待っているか
//   lab.save() / createSessions(engine, 設定, 保存)   操作の記録だけを保存し、同じ順で動かし直す
//
// 本物の PostgreSQL との違い:
//   ・SERIALIZABLE、SAVEPOINT、SKIP LOCKED、FOR SHARE、表のロック、DDL は扱わない（実行すると断る）
//   ・ロックは主キーで行を区別する。主キー以外の重複禁止の待ちと、外部キーの親の行のロックは扱わない
//   ・READ COMMITTED で待った後は、文の全体を新しい版でやり直す。本物は、待った行だけを見直す
//   ・デッドロックで失敗させる取引は、最後に待ち始めたもの。本物では、どちらになるか決まっていない
import { createDatabase } from './database.mjs';
import { splitStatements } from './statements.mjs';

export const SESSION_LIMITS = { sessions: 4, steps: 200, rows: 500 };
const MESSAGES = {
  DEADLOCK: 'deadlock detected', SERIALIZATION_FAILURE: 'could not serialize access due to concurrent update', LOCK_NOT_AVAILABLE: 'could not obtain lock on row',
  IN_FAILED_TRANSACTION: 'current transaction is aborted, commands ignored until end of transaction block', TRANSACTION_ERROR: 'there is no transaction in progress',
};
const STATES = { DEADLOCK: '40P01', SERIALIZATION_FAILURE: '40001', LOCK_NOT_AVAILABLE: '55P03', IN_FAILED_TRANSACTION: '25P02' };
const unquote = text => text.replace(/^["`[]|["`\]]$/g, '');

export function createSessions(engine, { setup, names, isolation = 'READ COMMITTED' }, saved = null) {
  if (!Array.isArray(names) || !names.length || names.length > SESSION_LIMITS.sessions || new Set(names).size !== names.length) throw new Error('names');
  const base = createDatabase(engine);
  const ready = base.execute(setup);
  const first = ready.code === 'OK' ? base.dump() : ready;
  const keys = new Map(base.schema().tables.map(table => [table.name, table.columns.filter(column => column.primaryKey).sort((a, b) => a.primaryKey - b.primaryKey).map(column => column.name)]));
  base.close();
  if (first.code !== 'OK') throw new Error('cannot prepare the sessions: ' + first.code);
  if ([...keys.values()].some(key => !key.length)) throw new Error('every table needs a primary key');
  if (first.dump.tables.some(table => table.rows.length > SESSION_LIMITS.rows)) throw new Error('too many rows');

  let committed = first.dump; // 確定した最新の版
  const empty = () => ({ open: false, isolation, snapshot: null, writes: new Map(), locks: new Set(), waiting: null, failed: false });
  const sessions = new Map(names.map(name => [name, empty()]));
  const log = [];
  let clock = 0;

  const idOf = (table, row) => `${table.name}#${keys.get(table.name).map(name => row[table.columns.indexOf(name)]).join(',')}`;
  const rowsOf = dump => new Map(dump.tables.flatMap(table => table.rows.map(row => [idOf(table, row), row])));
  const same = (a, b) => a === b || (a && b && a.length === b.length && a.every((value, i) => value === b[i]));
  // ある版に、その取引の変更を重ねる。
  const overlay = (dump, writes) => ({ ...dump, tables: dump.tables.map(table => {
    const rows = table.rows.filter(row => !writes.has(idOf(table, row)));
    for (const [id, { name, row }] of writes) if (name === table.name && row) rows.push(row), void id;
    return { ...table, rows };
  }) });
  const clear = session => Object.assign(session, { open: false, snapshot: null, writes: new Map(), locks: new Set(), waiting: null, failed: false, isolation });
  const abort = (session, code, extra = {}) => {
    // 失敗した取引は、その時点でロックを手放す。利用者が ROLLBACK するまで、ほかの文は受け付けない。
    const wasOpen = session.open;
    clear(session);
    if (wasOpen) Object.assign(session, { open: true, failed: true });
    return { status: 'failed', code, sqlstate: STATES[code] ?? null, message: extra.message ?? MESSAGES[code] ?? code, ...(extra.cycle && { cycle: extra.cycle }) };
  };
  const ownerOf = (id, me) => names.find(name => name !== me && sessions.get(name).locks.has(id));

  // 1文を、その取引から見える版で動かす。ロックが取れなければ、待つ相手を返す。
  function run(name, statement) {
    const session = sessions.get(name);
    const seen = session.isolation === 'REPEATABLE READ' ? (session.snapshot ??= committed) : committed;
    const scratch = createDatabase(engine);
    try {
      if (scratch.restore(overlay(seen, session.writes)).code !== 'OK') return abort(session, 'MODEL_LIMIT', { message: 'この組み合わせは、教材用のモデルでは再現できません（外部キーの親の行が、別の取引で変わっています）' });
      const { tokens, text } = statement;
      const at = tokens.findIndex((token, i) => token.upper === 'FOR' && tokens[i + 1]?.upper === 'UPDATE');
      const locking = tokens[0].upper === 'SELECT' && at > 0;
      const nowait = locking && tokens[at + 2]?.upper === 'NOWAIT';
      const body = locking ? text.slice(0, tokens[at].at - tokens[0].at) : text;
      const word = tokens[0].upper;
      // 対象の行を、変える前の版で調べる。
      const wanted = [];
      const place = word === 'UPDATE' ? 1 : tokens.findIndex(token => token.upper === 'FROM') + 1;
      const table = word === 'INSERT' ? null : seen.tables.find(item => item.name.toLowerCase() === unquote(tokens[place]?.text ?? '').toLowerCase());
      if (locking || word === 'UPDATE' || word === 'DELETE') {
        let depth = 0;
        const where = tokens.find(token => { if (token.text === '(') depth += 1; if (token.text === ')') depth -= 1; return depth === 0 && ['WHERE', 'ORDER', 'LIMIT'].includes(token.upper); });
        const key = table && keys.get(table.name).map(column => `quote("${column}")`).join(', ');
        const end = locking ? tokens[at].at : Infinity;
        if (table) {
          const tail = where && (!locking || where.at < end) ? text.slice(where.at - tokens[0].at, end - tokens[0].at) : '';
          const sorted = tokens.some(token => token.upper === 'ORDER') ? '' : ` ORDER BY ${keys.get(table.name).map(column => `"${column}"`).join(', ')}`;
          const found = scratch.execute(`SELECT ${key} FROM "${table.name}" ${tail}${sorted}`);
          if (found.code === 'OK') wanted.push(...found.results[0].rows.map(row => `${table.name}#${row.join(',')}`));
        }
      }
      const before = scratch.dump().dump;
      const result = scratch.execute(body);
      const after = result.code === 'OK' && !['SELECT', 'WITH', 'VALUES'].includes(word) ? scratch.dump().dump : before;
      const [old, now] = [rowsOf(before), rowsOf(after)];
      const changed = [...new Set([...old.keys(), ...now.keys()])].filter(id => !same(old.get(id), now.get(id)));
      const latest = rowsOf(committed);
      const original = rowsOf(seen);
      for (const id of [...wanted, ...changed.filter(item => !wanted.includes(item))]) {
        const holder = ownerOf(id, name);
        if (holder) return nowait ? abort(session, 'LOCK_NOT_AVAILABLE') : { status: 'waiting', code: 'OK', row: id, holder };
        session.locks.add(id);
        // REPEATABLE READ では、自分の見ている版より後に変わった行は、変えられない。
        if (session.isolation === 'REPEATABLE READ' && !session.writes.has(id) && !same(latest.get(id), original.get(id))) return original.has(id) ? abort(session, 'SERIALIZATION_FAILURE') : abort(session, 'UNIQUE_VIOLATION', { message: 'duplicate key value violates unique constraint' });
      }
      if (result.code !== 'OK') return abort(session, result.code, { message: result.results.at(-1)?.message ?? result.code });
      // 同じ主キーを、ほかの取引が追加して、まだ確定していないとき（SQLite の結果では分からない）
      for (const id of changed) session.writes.set(id, { name: id.slice(0, id.indexOf('#')), row: now.get(id) ?? null });
      const { kind, columns, rows, changes } = result.results[0];
      return { status: 'done', code: 'OK', result: { kind, columns, rows, changes } };
    } finally { scratch.close(); }
  }

  function commit(session) {
    const next = overlay(committed, session.writes);
    const probe = createDatabase(engine);
    const valid = probe.restore(next).code === 'OK';
    probe.close();
    if (!valid) return abort(session, 'MODEL_LIMIT', { message: 'この組み合わせは、教材用のモデルでは再現できません（確定すると、ほかの取引の変更と合わせて制約に反します）' });
    committed = next;
    clear(session);
    return { status: 'done', code: 'OK' };
  }

  // 待ち始めた取引から相手をたどり、自分に戻ればデッドロック。
  function cycleFrom(name) {
    const path = [name];
    for (let at = sessions.get(name).waiting?.holder; at; at = sessions.get(at).waiting?.holder) { if (at === name) return path; if (path.includes(at)) return null; path.push(at); }
    return null;
  }
  function attempt(name, statement) {
    const session = sessions.get(name);
    const outcome = run(name, statement);
    if (outcome.status === 'waiting') {
      session.waiting = { ...outcome, statement, since: session.waiting?.since ?? clock };
      const cycle = cycleFrom(name);
      return cycle ? abort(session, 'DEADLOCK', { cycle }) : outcome;
    }
    session.waiting = null;
    // 取引の外の1文は、それだけで1つの取引。
    if (outcome.status === 'done' && !session.open) { const ended = commit(session); if (ended.status === 'failed') return ended; }
    return outcome;
  }
  // ロックが外れたら、待っていた順に続きを動かす。
  function wake() {
    const woken = [];
    for (let moved = true; moved;) {
      moved = false;
      for (const name of [...names].filter(item => sessions.get(item).waiting).sort((a, b) => sessions.get(a).waiting.since - sessions.get(b).waiting.since)) {
        const { statement, row } = sessions.get(name).waiting;
        if (ownerOf(row, name)) continue;
        const outcome = attempt(name, statement);
        if (outcome.status === 'waiting') continue;
        woken.push({ session: name, sql: statement.text, ...outcome });
        moved = true;
      }
    }
    return woken;
  }

  function control(session, { tokens, text }) {
    const words = tokens.map(token => token.upper);
    const level = /ISOLATION LEVEL (.+?)$/.exec(words.join(' '))?.[1];
    const unsupported = message => ({ status: 'refused', code: 'UNSUPPORTED_SQL', message });
    const begin = words[0] === 'BEGIN' || (words[0] === 'START' && words[1] === 'TRANSACTION');
    if (begin || (words[0] === 'SET' && words[1] === 'TRANSACTION')) {
      if (level && !['READ COMMITTED', 'READ UNCOMMITTED', 'REPEATABLE READ'].includes(level)) return unsupported(level === 'SERIALIZABLE' ? 'SERIALIZABLE は、この教材用のモデルでは扱いません' : '分離レベルの名前を読めません');
      if (begin && session.open) return { status: 'refused', code: 'TRANSACTION_ERROR', message: 'there is already a transaction in progress' };
      if (!begin && (!session.open || session.snapshot || session.writes.size)) return { status: 'refused', code: 'TRANSACTION_ERROR', message: '取引の最初の文より前に指定してください' };
      session.open = true;
      if (level) session.isolation = level === 'READ UNCOMMITTED' ? 'READ COMMITTED' : level; // PostgreSQL も、確定前の値は見せない
      return { status: 'done', code: 'OK' };
    }
    if (words[0] === 'ROLLBACK' && words.includes('TO')) return unsupported('SAVEPOINT は、この教材用のモデルでは扱いません');
    if (['COMMIT', 'END', 'ROLLBACK'].includes(words[0])) {
      if (!session.open) return { status: 'refused', code: 'TRANSACTION_ERROR', message: MESSAGES.TRANSACTION_ERROR };
      if (words[0] === 'ROLLBACK' || session.failed) { clear(session); return { status: 'done', code: 'OK', rolledBack: true }; }
      return commit(session);
    }
    return ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'WITH', 'VALUES'].includes(words[0]) && !/SKIP LOCKED|FOR (SHARE|KEY|NO KEY)/.test(words.join(' ')) ? null : unsupported(`この教材用のモデルでは扱いません: ${text.slice(0, 40)}`);
  }

  function step(name, sql) {
    const session = sessions.get(name);
    if (!session) return { code: 'UNKNOWN_SESSION', status: 'refused', woken: [] };
    const statements = splitStatements(String(sql));
    if (statements.length !== 1) return { code: 'INVALID_INPUT', status: 'refused', message: '1文ずつ進めてください', woken: [] };
    if (session.waiting) return { code: 'WAITING', status: 'refused', message: `${session.waiting.holder} の取引が終わるのを待っています`, woken: [] };
    if (log.length >= SESSION_LIMITS.steps) return { code: 'LIMIT_EXCEEDED', status: 'refused', woken: [] };
    clock += 1;
    log.push([name, statements[0].text]);
    const ending = ['COMMIT', 'END', 'ROLLBACK'].includes(statements[0].tokens[0].upper);
    if (session.failed && !ending) return { status: 'failed', code: 'IN_FAILED_TRANSACTION', sqlstate: '25P02', message: MESSAGES.IN_FAILED_TRANSACTION, woken: [] };
    const outcome = control(session, statements[0]) ?? attempt(name, statements[0]);
    return { ...outcome, woken: wake() };
  }

  const api = {
    step,
    view: () => ({ clock, sessions: names.map(name => { const { open, failed, waiting, locks, isolation: level } = sessions.get(name); return { name, open, failed, isolation: level, locks: [...locks], waiting: waiting && { row: waiting.row, holder: waiting.holder, sql: waiting.statement.text } }; }) }),
    // 確定した値。どの取引にも属さない、新しい接続から見える内容。
    query(sql) { const database = createDatabase(engine); try { database.restore(committed); return database.execute(sql); } finally { database.close(); } },
    log: () => structuredClone(log),
    save: () => JSON.stringify({ version: 1, log }),
  };
  if (saved !== null) {
    const data = JSON.parse(saved);
    if (data?.version !== 1 || !Array.isArray(data.log) || data.log.length > SESSION_LIMITS.steps || !data.log.every(item => Array.isArray(item) && names.includes(item[0]) && typeof item[1] === 'string')) throw new Error('INVALID_SAVE');
    for (const [name, sql] of data.log) step(name, sql);
  }
  return api;
}

// それぞれの取引の台本を、決めた順で進める。order は取引の名前の並び。待っている取引の番は飛ばし、あとで続ける。
export function runSchedule(engine, { setup, scripts, order, isolation }) {
  const names = Object.keys(scripts);
  const lab = createSessions(engine, { setup, names, isolation });
  const queues = new Map(names.map(name => [name, splitStatements(scripts[name]).map(item => item.text)]));
  const trace = [];
  const turns = [...order];
  for (let idle = 0; idle < names.length && [...queues.values()].some(list => list.length);) {
    const name = turns.shift() ?? names[(trace.length + idle) % names.length];
    const waiting = lab.view().sessions.find(item => item.name === name).waiting;
    if (waiting || !queues.get(name).length) { if (!turns.length) idle += 1; continue; }
    idle = 0;
    const sql = queues.get(name).shift();
    trace.push({ session: name, sql, ...lab.step(name, sql) });
  }
  const all = trace.flatMap(item => [item, ...item.woken]);
  return { trace, deadlock: all.some(item => item.code === 'DEADLOCK'), failed: all.filter(item => item.status === 'failed').map(({ session, code }) => ({ session, code })), lab };
}
