// 行ロックの教材用シミュレーション。本物の同時実行ではない。
//
// 複数の取引を、あり得るすべての順で1行ずつ進め、互いに待ち続ける状態（デッドロック）になる順があるかを調べる。
// 実物との主な違い:
//   ・ロックする行は、取引を始める前のデータで決める。MVCC と分離レベルは扱わない。
//   ・1文が複数の行をロックする順は、ORDER BY があればその順、なければ主キーの順とする。
//     PostgreSQL では、ORDER BY のない文がロックする順は決まっていない。
//   ・ロックの種類は、同じ行への排他ロックだけ。
import { splitStatements } from './statements.mjs';

const MAX_LOCKS = 40;

// 1つの取引を [{ type: 'lock', row, sql } | { type: 'release', sql }] にする。
function operationsOf(script, database) {
  const operations = [];
  let open = false;
  for (const { text, tokens } of splitStatements(script)) {
    const first = tokens[0].upper;
    if (first === 'BEGIN' || first === 'START') { if (open) return { code: 'TRANSACTION_ERROR', subject: text }; open = true; continue; }
    if (first === 'COMMIT' || first === 'END' || first === 'ROLLBACK') {
      if (!open) return { code: 'TRANSACTION_ERROR', subject: text };
      operations.push({ type: 'release', sql: text });
      open = false;
      continue;
    }
    const at = name => tokens.findIndex(token => token.upper === name);
    const forUpdate = at('FOR') > 0 && tokens[at('FOR') + 1]?.upper === 'UPDATE';
    if (first === 'SELECT' && !forUpdate) continue;
    if (first !== 'UPDATE' && first !== 'SELECT') return { code: 'UNSUPPORTED_SQL', subject: tokens[0].text };
    const table = tokens[first === 'UPDATE' ? 1 : at('FROM') + 1]?.text;
    const from = ['WHERE', 'ORDER'].map(at).filter(i => i > 0);
    const start = from.length ? tokens[Math.min(...from)].at : null;
    const end = forUpdate ? tokens[at('FOR')].at : Infinity;
    const offset = tokens[0].at;
    const tail = start === null ? '' : text.slice(start - offset, end - offset);
    const found = database.execute(`SELECT rowid FROM ${table} ${tail}${at('ORDER') > 0 ? '' : ' ORDER BY rowid'}`);
    if (found.code !== 'OK') return { code: found.code, subject: text };
    for (const [id] of found.results[0].rows) operations.push({ type: 'lock', row: `${table.toLowerCase()}#${id}`, sql: text });
    if (!open) operations.push({ type: 'release', sql: text });
  }
  if (open) return { code: 'TRANSACTION_OPEN' };
  return operations.length > MAX_LOCKS ? { code: 'LIMIT_EXCEEDED' } : { code: 'OK', operations };
}

// sessions は { 名前: SQL }。database は読み取りだけに使う。
// 戻り値の trace は、デッドロックに至る順の一例。なければ null。
export function simulateLocks(sessions, database) {
  const names = Object.keys(sessions);
  const plans = [];
  for (const name of names) {
    const plan = operationsOf(sessions[name], database);
    if (plan.code !== 'OK') return { ...plan, session: name, deadlock: false, trace: null };
    plans.push(plan.operations);
  }
  const held = (session, position) => {
    const since = plans[session].slice(0, position).findLastIndex(item => item.type === 'release');
    return plans[session].slice(since + 1, position).map(item => item.row);
  };
  const blockers = positions => names.map((_, me) => {
    const next = plans[me][positions[me]];
    if (next?.type !== 'lock') return -1;
    return names.findIndex((__, other) => other !== me && held(other, positions[other]).includes(next.row));
  });
  const inCycle = waits => waits.some((_, start) => {
    let at = waits[start];
    for (let i = 0; i < names.length && at >= 0; i += 1) { if (at === start) return true; at = waits[at]; }
    return false;
  });

  const seen = new Set();
  const queue = [{ positions: names.map(() => 0), path: [] }];
  while (queue.length) {
    const { positions, path } = queue.shift();
    const id = positions.join();
    if (seen.has(id)) continue;
    seen.add(id);
    const waits = blockers(positions);
    if (inCycle(waits)) {
      const waiting = waits.flatMap((other, me) => other < 0 ? [] : [{
        session: names[me], event: 'wait', row: plans[me][positions[me]].row, holder: names[other], sql: plans[me][positions[me]].sql,
      }]);
      return { code: 'OK', deadlock: true, trace: [...path, ...waiting], states: seen.size };
    }
    names.forEach((name, me) => {
      const next = plans[me][positions[me]];
      if (!next || waits[me] >= 0) return;
      queue.push({
        positions: positions.map((value, i) => value + (i === me ? 1 : 0)),
        path: [...path, { session: name, event: next.type, row: next.row ?? null, sql: next.sql }],
      });
    });
  }
  return { code: 'OK', deadlock: false, trace: null, states: seen.size };
}

// SQLite は FOR UPDATE を知らない。1つずつ順に実行するときは、ロックが要らないので取り除く。
export function statementsWithoutLocks(script) {
  return splitStatements(script).map(({ text, tokens }) => {
    const at = tokens.findIndex((token, i) => token.upper === 'FOR' && tokens[i + 1]?.upper === 'UPDATE');
    return at > 0 && tokens[0].upper === 'SELECT' ? text.slice(0, tokens[at].at - tokens[0].at) : text;
  });
}
