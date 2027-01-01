// 研修の評価。提出した SQL の文字列ではなく、新しい DB で動かした結果と状態を比べる。
import { createDatabase } from '../db/database.mjs';
import { compareResults, diffContents } from '../db/compare.mjs';
import { erModel } from '../db/er.mjs';
import { simulateLocks, statementsWithoutLocks } from '../db/locks.mjs';

// JSON では複数行の文字列を行の配列で書ける。
export const text = value => Array.isArray(value) ? value.join('\n') : value;

const pass = { passed: true, reason: null };
const reject = reason => ({ passed: false, reason });
const expectedRows = check => ({ columns: check.columns, rows: check.rows });

const checks = {
  // 提出した SQL の最後の検索結果
  result(context, check) {
    const last = context.run.results.findLast(item => item.kind === 'query');
    if (!last) return reject('NO_RESULT');
    const { equal, reason } = compareResults(last, expectedRows(check), check.options);
    return equal ? pass : reject(reason);
  },

  // 提出後の DB に対する検索結果（VIEW や移行後の表の確認）
  state(context, check) {
    const run = context.database.execute(text(check.sql));
    if (run.code !== 'OK') return reject(run.code);
    const { equal, reason } = compareResults(run.results.at(-1), expectedRows(check), check.options);
    return equal ? pass : reject(reason);
  },

  // 制約の確認。1件ずつ試して元に戻す。expect は OK か、期待するエラーの一覧。
  probes({ database }, check) {
    for (const probe of check.probes) {
      database.execute('SAVEPOINT probe');
      const ready = probe.given ? database.execute(text(probe.given)).code : 'OK';
      const { code } = ready === 'OK' ? database.execute(text(probe.sql)) : { code: 'GIVEN_' + ready };
      database.execute('ROLLBACK TO probe; RELEASE probe');
      if (!probe.expect.includes(code)) return reject(`${probe.id}:${code}`);
    }
    return pass;
  },

  // 変更された行が期待と完全に一致するか。期待にない変更はデータ破壊とみなす。
  changes({ before, database }, check) {
    const actual = diffContents(before, database.contents())
      .filter(change => !(change.type === 'table_added' && check.allowNewTables));
    const wanted = [...check.changes];
    for (const change of actual) {
      const at = wanted.findIndex(item => item.table === change.table && item.type === change.type
        && Object.entries(item.key).every(([name, value]) => change.row?.[name] === value)
        && (change.type !== 'updated' || (change.columns.length === Object.keys(item.set).length
          && change.columns.every(name => change.next[name] === item.set[name]))));
      if (at < 0) return reject('UNEXPECTED_CHANGE');
      wanted.splice(at, 1);
    }
    return wanted.length ? reject('MISSING_CHANGE') : pass;
  },

  unchanged: ({ before, database }) => diffContents(before, database.contents()).length ? reject('UNEXPECTED_CHANGE') : pass,

  // 変更を取引の中で行い、確定の前に対象の表を見直したか。
  careful_change({ events }, check) {
    const edits = events.flatMap((event, i) => event.kind === 'change' && event.tables.includes(check.table) ? [i] : []);
    if (edits.length === 0) return reject('NO_CHANGE_STATEMENT');
    if (edits.some(i => !events[i].inTransaction)) return reject('NO_TRANSACTION');
    const commit = events.findIndex((event, i) => i > edits.at(-1) && event.kind === 'commit');
    if (commit < 0) return reject('NOT_COMMITTED');
    return events.slice(edits.at(-1), commit).some(event => event.kind === 'query' && event.tables.includes(check.table))
      ? pass : reject('NOT_VERIFIED');
  },

  // 実行計画で索引を使い、全件走査と並べ替え用の一時領域を避けたか。
  plan({ database }, check) {
    const run = database.execute('EXPLAIN QUERY PLAN ' + text(check.sql));
    if (run.code !== 'OK') return reject(run.code);
    const details = run.results[0].rows.map(row => row[3]);
    if (details.some(line => line.startsWith('SCAN'))) return reject('FULL_SCAN');
    return details.some(line => line.includes('TEMP B-TREE')) ? reject('TEMP_SORT') : pass;
  },

  // 提出した検索の処理量。書き方を問わず、全件を読む方法だけを見分けられる上限にする。
  cost({ run }, check) {
    const steps = run.results.filter(item => item.kind === 'query').reduce((sum, item) => sum + item.steps, 0);
    return steps <= check.maxSteps ? pass : reject(`COST:${steps}`);
  },

  // 手で作った索引の数と、ほかの索引で代用できる重複。
  indexes({ database }, check) {
    for (const { indexes } of database.schema().tables) {
      const made = indexes.filter(index => index.origin === 'c');
      if (made.length > check.maxPerTable) return reject('TOO_MANY_INDEXES');
      const covered = made.some(index => !index.unique && made.some(other => other !== index
        && index.columns.every((name, i) => name !== null && name === other.columns[i])));
      if (covered) return reject('REDUNDANT_INDEX');
    }
    return pass;
  },

  // 表どうしの関係（ER 図の線）。
  relations({ database }, check) {
    const { relations } = erModel(database.schema());
    const missing = check.relations.find(({ from, columns, to }) => !relations.some(item => item.from.toLowerCase() === from
      && item.to.toLowerCase() === to && item.columns.join().toLowerCase() === columns.join()));
    return missing ? reject(`MISSING_RELATION:${missing.from}-${missing.to}`) : pass;
  },
};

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

// 1ケースの操作を順に行う。sequence は { step }（提出した SQL）と { sql, feedback }（ほかのアプリの操作）の並び。
function runSequence(item, pick, database) {
  let run;
  for (const part of item.sequence ?? [{ step: item.step ?? 'main' }]) {
    const current = database.execute(part.step ? pick(part.step) : text(part.sql));
    if (current.code !== 'OK') return { ...current, step: part.step, ...(part.sql && { code: 'APP_BROKEN', feedback: part.feedback }) };
    if (current.inTransaction) return { ...current, step: part.step };
    if (part.step) run = current;
  }
  return run;
}

// submission は SQL の文字列、または { 手順 ID: SQL }。
// 非公開ケースは合否と feedback だけを返し、入力と期待値は返さない。
export function evaluateSql({ cases, submission, engine }) {
  const results = cases.cases.map(item => {
    const pick = step => typeof submission === 'string' ? submission : submission?.[step] ?? '';
    const report = (passed, reason, feedback) => ({
      caseId: item.id, step: item.step ?? 'main', visible: item.visible, passed,
      ...(passed ? {} : { feedback }), ...(item.visible && !passed ? { reason } : {}),
    });
    const database = createDatabase(engine);
    try {
      const setup = item.setup ? database.execute(text(item.setup)) : { code: 'OK' };
      if (setup.code !== 'OK') throw new Error(`invalid case ${item.id}: ${setup.results.at(-1)?.message}`);
      const before = database.contents();
      database.clearEvents();
      const run = item.sessions ? runLocks(item, submission, database) : runSequence(item, pick, database);
      if (run.code !== 'OK') {
        return report(false, run.code, run.feedback ? run.feedback : item.visible
          ? `SQL を最後まで実行できませんでした（${run.code}）。${run.results?.at(-1)?.message ?? ''}`.trim()
          : `別のデータでは、SQL を最後まで実行できませんでした（${run.code}）。`);
      }
      if (run.inTransaction) return report(false, 'TRANSACTION_OPEN', '取引が開いたままです。COMMIT か ROLLBACK で終えてください。');
      const context = { database, before, run, events: database.events() };
      for (const check of item.checks) {
        const { passed, reason } = checks[check.type](context, check);
        if (!passed) return report(false, reason, check.feedback);
      }
      return report(true);
    } finally {
      database.close();
    }
  });
  return { status: results.every(result => result.passed) ? 'passed' : 'pending', results };
}

// 評価結果を NPC のレビューにする。同じ指摘は1度だけ書く。
export function reviewOf(task, evaluation) {
  const comments = [...new Set(evaluation.results.filter(item => !item.passed).map(item => item.feedback))];
  return {
    reviewer: task.review.reviewer, verdict: comments.length ? 'changes_requested' : 'approved',
    comments: comments.length ? comments : [task.review.approved],
  };
}

// 公開の初期状態と、非公開の判定条件・レビュー規則を合わせてシナリオにする。
export const workspaceScenario = (task, cases) => ({
  id: task.id, version: task.starter.scenarioVersion, ...task.starter.workspace,
  tasks: { [task.id]: cases.condition }, ...(cases.review && { review: cases.review }),
});

// 満たしていない条件を、提出者に見せる文にする。
export const explainUnmet = (cases, unmetConditionIds) => unmetConditionIds.map(id => cases.feedback[id] ?? id);
