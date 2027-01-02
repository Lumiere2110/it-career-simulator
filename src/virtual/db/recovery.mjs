// 控え（ベースバックアップ）と変更の記録（WAL）から、時点を指定して復旧する流れの教材用モデル。
// 実物のファイルも WAL も使わない。変更は SQL の記録として持ち、控えに重ねて動かし直す。決まりは PostgreSQL の PITR に合わせる。
//
//   const lab = createRecoveryLab(engine, { setup, startAt: '2026-12-25 00:00:00' });
//   lab.change(sql); lab.wait(30); lab.backup('夜間'); lab.loseServer();
//   lab.restore({ backup: 1, target: { time: '2026-12-25 14:05:00' }, inclusive: false });
//   lab.inspect(sql);      復旧した側だけを調べる（まだ読み取り専用）
//   lab.promote();         復旧した側を本番に切り替える。時系列（timeline）が1つ進む
//
// 本物との違い: 複数の取引の重なり、チェックポイント、WAL のファイル、複製サーバーは扱わない。復旧にかかる時間は、下の RATES で決めた目安。
import { parseTime, formatTime } from '../os/time.mjs';
import { createDatabase } from './database.mjs';
import { splitStatements } from './statements.mjs';

export const RATES = { restoreMinutes: 20, replayPerMinute: 200 }; // 控えを戻す時間と、1分で重ねられる変更の数
export const RECOVERY_LIMITS = { changes: 500, backups: 8 };
const show = seconds => formatTime(seconds, '%F %T');
const UNSTABLE = new Set(['RANDOM', 'CURRENT_TIMESTAMP', 'CURRENT_DATE', 'CURRENT_TIME', 'CHANGES', 'TOTAL_CHANGES', 'LAST_INSERT_ROWID']);

export function createRecoveryLab(engine, { setup, startAt, archiveMinutes = 5 }, saved = null) {
  const start = parseTime(startAt);
  if (start === null) throw new Error('startAt');
  let primary = createDatabase(engine);
  if (primary.execute(setup).code !== 'OK') throw new Error('cannot prepare the recovery lab');
  let clock = start;
  let lsn = 0;
  let timeline = 1;
  let alive = true;
  let archived = 0;       // ここまでの記録は、別の場所に保管済み
  let archiveOk = true;
  let lastArchive = start;
  let wal = [];           // { lsn, at, sql, lost }
  let backups = [];       // { id, label, at, lsn, dump, verified }
  let standby = null;     // 復旧した側 { database, backup, upTo, skipped, minutes, target }
  const log = [];
  let replaying = false;

  const archive = () => {
    // 保管に失敗している間は、本番のサーバーにたまり続ける。
    if (archiveOk && alive) { archived = lsn; lastArchive = clock; }
  };
  const tick = seconds => { clock += seconds; if (clock - lastArchive >= archiveMinutes * 60) archive(); };
  const fail = (code, message) => ({ code, message });
  const open = dump => { const database = createDatabase(engine); const { code } = database.restore(dump); if (code !== 'OK') { database.close(); return null; } return database; };

  const actions = {
    // 1回の呼び出しが1つの取引。途中で失敗したら、全部取り消す。
    change(sql) {
      if (!alive) return fail('SERVER_DOWN', '本番のサーバーが止まっています');
      if (wal.length >= RECOVERY_LIMITS.changes) return fail('LIMIT_EXCEEDED', '記録が多すぎます');
      const statements = splitStatements(String(sql));
      if (!statements.length || statements.some(item => ['BEGIN', 'COMMIT', 'END', 'ROLLBACK', 'SAVEPOINT', 'RELEASE', 'PRAGMA'].includes(item.tokens[0].upper))) return fail('INVALID_INPUT', '取引の文は付けずに、変更だけを渡してください');
      // 動かし直すと変わる値は、記録から同じ状態を作れない。本物の WAL は、できた値そのものを記録する。
      const unstable = statements.flatMap(item => item.tokens).find(token => UNSTABLE.has(token.upper) || /^'now'$/i.test(token.text));
      if (unstable) return fail('UNSUPPORTED_SQL', `${unstable.text} は、動かすたびに値が変わるため、このモデルでは使えません`);
      primary.execute('BEGIN');
      const result = primary.execute(sql);
      if (result.code !== 'OK') { primary.execute('ROLLBACK'); return { code: result.code, message: result.results.at(-1)?.message ?? '' }; }
      primary.execute('COMMIT');
      if (result.results.every(item => item.kind === 'query')) return { code: 'OK', results: result.results };
      lsn += 1;
      wal.push({ lsn, at: clock, sql: String(sql) });
      tick(0);
      return { code: 'OK', lsn, at: show(clock), changes: result.results.reduce((sum, item) => sum + (item.changes ?? 0), 0) };
    },
    wait(minutes) {
      if (!Number.isFinite(minutes) || minutes < 0 || minutes > 60 * 24 * 31) return fail('INVALID_INPUT', '0 以上の分で指定してください');
      tick(Math.round(minutes * 60));
      return { code: 'OK', now: show(clock) };
    },
    backup(label = '') {
      if (!alive) return fail('SERVER_DOWN', '本番のサーバーが止まっています');
      if (backups.length >= RECOVERY_LIMITS.backups) return fail('LIMIT_EXCEEDED', '古い控えを消してください');
      const { code, dump } = primary.dump();
      if (code !== 'OK') return fail(code, '控えを取れません');
      archive();
      backups.push({ id: (backups.at(-1)?.id ?? 0) + 1, label: String(label).slice(0, 100), at: clock, lsn, timeline, dump });
      return { code: 'OK', id: backups.at(-1).id, at: show(clock) };
    },
    deleteBackup(id) { const at = backups.findIndex(item => item.id === id); if (at < 0) return fail('NOT_FOUND', 'その控えはありません'); backups.splice(at, 1); return { code: 'OK' }; },
    // たまった記録を、今すぐ保管する（pg_switch_wal にあたる）。
    archiveNow() { if (!alive) return fail('SERVER_DOWN', '本番のサーバーが止まっています'); if (!archiveOk) return fail('ARCHIVE_FAILED', '保管先に書けません'); archive(); return { code: 'OK', archivedTo: archived }; },
    breakArchive() { archiveOk = false; return { code: 'OK' }; },
    repairArchive() { archiveOk = true; archive(); return { code: 'OK' }; },
    // 保管した記録の一部がなくなった状態。控えの世代だけを見ていると気付けない。
    loseArchive(from, to = from) { wal = wal.map(item => item.lsn >= from && item.lsn <= to ? { ...item, lost: true } : item); return { code: 'OK' }; },
    // サーバーとディスクを失う。保管していない記録は戻らない。
    loseServer() { if (!alive) return fail('SERVER_DOWN', 'すでに止まっています'); alive = false; const lost = wal.filter(item => item.lsn > archived).length; return { code: 'OK', unarchived: lost }; },
    restore({ backup, target = {}, inclusive = true } = {}) {
      const source = backups.find(item => item.id === backup);
      if (!source) return fail('NOT_FOUND', 'その控えはありません');
      const time = target.time === undefined ? null : parseTime(String(target.time));
      if ((target.time !== undefined && time === null) || (target.lsn !== undefined && !Number.isSafeInteger(target.lsn)) || (target.time !== undefined && target.lsn !== undefined)) return fail('INVALID_INPUT', '時点は、時刻か記録の番号のどちらか1つで指定してください');
      if ((time !== null && time < source.at) || (target.lsn !== undefined && target.lsn < source.lsn)) return fail('TARGET_BEFORE_BACKUP', 'requested recovery stop point is before consistent recovery point（控えより前の時点には戻せません。古い控えを選んでください）');
      const available = wal.filter(item => item.lsn > source.lsn && (alive || item.lsn <= archived));
      const beyond = item => time !== null ? (inclusive ? item.at > time : item.at >= time) : target.lsn !== undefined ? (inclusive ? item.lsn > target.lsn : item.lsn >= target.lsn) : false;
      const at = available.findIndex(beyond);
      const use = at < 0 ? available : available.slice(0, at);
      // 時刻の指定は、その時刻より後の記録を見つけて初めて「届いた」と分かる。
      if (at < 0 && target.lsn !== undefined && (available.at(-1)?.lsn ?? source.lsn) < target.lsn) return fail('TARGET_NOT_REACHED', 'recovery ended before configured recovery target was reached（指定した時点まで、記録が残っていません）');
      const gap = use.find(item => item.lost);
      if (gap) return fail('WAL_GAP', `${gap.lsn} 番の記録がありません。ここより先へは進めません。時点を ${gap.lsn - 1} 番までにするか、後に取った控えを使ってください`);
      const database = open(source.dump);
      if (!database) return fail('INVALID_BACKUP', '控えが壊れています');
      for (const item of use) { database.execute('BEGIN'); const { code } = database.execute(item.sql); database.execute(code === 'OK' ? 'COMMIT' : 'ROLLBACK'); if (code !== 'OK') { database.close(); return fail('REPLAY_FAILED', `${item.lsn} 番の記録を重ねられません（${code}）`); } }
      standby?.database.close();
      const minutes = RATES.restoreMinutes + Math.ceil(use.length / RATES.replayPerMinute);
      const upTo = use.at(-1)?.lsn ?? source.lsn;
      standby = { database, backup, upTo, minutes, inspected: false, target: { ...target }, inclusive };
      tick(minutes * 60);
      return { code: 'OK', upTo, recoveredTo: show(use.at(-1)?.at ?? source.at), replayed: use.length, minutes, skipped: wal.filter(item => item.lsn > upTo).map(({ lsn: number, at: when, sql }) => ({ lsn: number, at: show(when), sql, available: alive || number <= archived })) };
    },
    inspect(sql) {
      if (!standby) return fail('NOT_RESTORED', '先に復旧してください');
      const result = standby.database.execute('SAVEPOINT look; ' + sql);
      const changed = result.results.some(item => ['change', 'schema'].includes(item.kind));
      standby.database.execute('ROLLBACK TO look; RELEASE look');
      if (changed) return fail('READ_ONLY', 'cannot execute in a read-only transaction（復旧を確かめている間は、変更できません）');
      if (result.code === 'OK') standby.inspected = true;
      return { code: result.code, results: result.results.slice(1) };
    },
    promote() {
      if (!standby) return fail('NOT_RESTORED', '先に復旧してください');
      const upTo = standby.upTo;
      const abandoned = wal.filter(item => item.lsn > upTo);
      primary.close();
      primary = standby.database;
      standby = null;
      // 切り替えた後の記録は、新しい時系列になる。古い時系列の続きは、そのままでは重ねられない。
      wal = wal.filter(item => item.lsn <= upTo);
      lsn = upTo;
      archived = upTo;
      timeline += 1;
      alive = true;
      return { code: 'OK', timeline, abandoned: abandoned.map(({ at, sql }) => ({ at: show(at), sql })) };
    },
    query: sql => alive ? (() => { primary.execute('SAVEPOINT look'); const result = primary.execute(sql); primary.execute('ROLLBACK TO look; RELEASE look'); return { code: result.code, results: result.results }; })() : fail('SERVER_DOWN', '本番のサーバーが止まっています'),
  };
  const QUIET = ['query'];

  const api = Object.fromEntries(Object.entries(actions).map(([name, action]) => [name, (...args) => {
    const result = action(...args);
    if (!QUIET.includes(name) && (result.code === 'OK' || replaying)) log.push([name, structuredClone(args)]);
    return result;
  }]));
  api.status = () => ({
    now: show(clock), alive, timeline, lsn, archivedTo: archived, archiveOk,
    wal: wal.map(({ lsn: number, at, sql, lost }) => ({ lsn: number, at: show(at), sql, archived: number <= archived && !lost, lost: Boolean(lost) })),
    backups: backups.map(({ id, label, at, lsn: number }) => ({ id, label, at: show(at), lsn: number })),
    // 今サーバーを失ったら、どれだけ戻せないか（RPO）。archiveMinutes が上限になる。
    exposure: { changes: wal.filter(item => item.lsn > archived).length, since: archived === lsn ? null : show(wal.find(item => item.lsn > archived)?.at ?? clock) },
    standby: standby && { backup: standby.backup, upTo: standby.upTo, minutes: standby.minutes, inspected: standby.inspected, inclusive: standby.inclusive },
  });
  api.actions = () => structuredClone(log);
  api.save = () => JSON.stringify({ version: 1, log });
  if (saved !== null) {
    const data = JSON.parse(saved);
    if (data?.version !== 1 || !Array.isArray(data.log) || data.log.length > 2000 || !data.log.every(item => Array.isArray(item) && Object.hasOwn(actions, item[0]) && Array.isArray(item[1]))) throw new Error('INVALID_SAVE');
    for (const [name, args] of data.log) if (api[name](...args).code !== 'OK') throw new Error('INVALID_SAVE');
  }
  return api;
}
