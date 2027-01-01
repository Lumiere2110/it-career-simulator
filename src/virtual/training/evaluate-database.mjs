// DB エンジニアの業務だけで使う評価。共通研修の画面が読み込むファイルを増やさないよう、evaluate.mjs と分けている。
import { compareResults } from '../db/compare.mjs';
import { erModel } from '../db/er.mjs';
import { simulateLocks, statementsWithoutLocks } from '../db/locks.mjs';
import { pass, reject, text } from './evaluate.mjs';

// 複数の取引を同時に動かす業務。ロックの競合は模擬で調べ、最終状態は1つずつ動かして確かめる。
function runLocks(item, submission, database) {
  const sessions = Object.fromEntries(item.sessions.map(name => [name, submission?.[name] ?? '']));
  for (const name of item.sessions) if (!sessions[name].trim()) return { code: 'EMPTY_SQL', step: name };
  const locks = simulateLocks(sessions, database);
  if (locks.code !== 'OK') return { code: locks.code, step: locks.session };
  if (locks.deadlock) return { code: 'DEADLOCK', feedback: item.feedback.deadlock };
  for (const name of item.order) {
    // 確定するたびに不変条件を調べ、取引を途中で分けた解決を見つける。
    for (const statement of statementsWithoutLocks(sessions[name])) {
      const { code, inTransaction } = database.execute(statement);
      if (code !== 'OK') return { code, step: name };
      if (inTransaction) continue;
      if (!compareResults(database.execute(text(item.invariant.sql)).results[0], item.invariant).equal) {
        return { code: 'INVARIANT_BROKEN', step: name, feedback: item.feedback.invariant };
      }
    }
  }
  return { code: 'OK', results: [], inTransaction: false };
}

export const databaseExtension = {
  runSessions: runLocks,
  checks: {
    // 表どうしの関係（ER 図の線）。
    relations({ database }, check) {
      const { relations } = erModel(database.schema());
      const missing = check.relations.find(({ from, columns, to }) => !relations.some(item => item.from.toLowerCase() === from
        && item.to.toLowerCase() === to && item.columns.join().toLowerCase() === columns.join()));
      return missing ? reject(`MISSING_RELATION:${missing.from}-${missing.to}`) : pass;
    },
  },
};
