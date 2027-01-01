// PostgreSQL でしか確かめられない業務の評価。本物の PostgreSQL を外から渡す。
//
// open() → Promise<{ exec(sql) → Promise, close() → Promise }>
// exec は失敗すると、code に SQLSTATE を持つ例外を投げる。ケースごとに新しいサーバーを開く。
// この PostgreSQL には時間の制限がない。画面から使うときは Worker に入れ、Worker ごと止めること。
import { text } from './evaluate.mjs';

const STATES = {
  42501: 'PERMISSION_DENIED', 42601: 'SYNTAX_ERROR', 42704: 'UNKNOWN_ROLE', '42P01': 'UNKNOWN_TABLE', 42703: 'UNKNOWN_COLUMN',
  42710: 'ALREADY_EXISTS', 23505: 'UNIQUE_VIOLATION', 23503: 'FOREIGN_KEY_VIOLATION', 23514: 'CHECK_VIOLATION', 23502: 'NOT_NULL_VIOLATION',
};

async function attempt(server, sql) {
  try { await server.exec(sql); return { code: 'OK' }; } catch (error) {
    return { code: STATES[error?.code] ?? 'SQL_ERROR', message: String(error?.message ?? error) };
  }
}

// 1件ずつ、指定したロールで試して元に戻す。
async function probe(server, { role, sql }) {
  await server.exec('BEGIN');
  const entered = await attempt(server, `SET LOCAL ROLE ${role}`);
  const result = entered.code === 'OK' ? await attempt(server, sql) : entered;
  await server.exec('ROLLBACK');
  return result.code;
}

export async function evaluatePostgresTask(cases, submission, open, publicOnly = false) {
  const results = [];
  for (const item of cases.cases.filter(entry => entry.visible || !publicOnly)) {
    const server = await open();
    try {
      await server.exec(text(item.setup));
      const run = submission.trim() ? await attempt(server, submission) : { code: 'EMPTY_SQL' };
      await attempt(server, 'ROLLBACK');
      await attempt(server, 'RESET ROLE');
      let feedback = run.code === 'OK' ? null : `SQL を最後まで実行できませんでした（${run.code}）。${item.visible ? run.message ?? '' : ''}`.trim();
      for (const check of feedback ? [] : item.probes) {
        if (!check.expect.includes(await probe(server, check))) { feedback = check.feedback; break; }
      }
      results.push({ id: item.id, visible: item.visible, passed: feedback === null, feedback });
    } finally {
      await server.close();
    }
  }
  return {
    passed: results.every(item => item.passed), code: 'EVALUATED',
    cases: results.filter(item => item.visible).map(({ id, passed }) => ({ id, public: true, passed })),
    hiddenFailures: results.filter(item => !item.visible && !item.passed).length,
    comments: [...new Set(results.filter(item => !item.passed).map(item => item.feedback))],
  };
}
