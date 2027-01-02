// 研修の評価。提出した SQL の文字列ではなく、新しい DB で動かした結果と状態を比べる。
import { createDatabase } from '../db/database.mjs';
import { compareResults, diffContents } from '../db/compare.mjs';
import { splitStatements } from '../db/statements.mjs';

// JSON では複数行の文字列を行の配列で書ける。
export const text = value => Array.isArray(value) ? value.join('\n') : value;

export const pass = { passed: true, reason: null };
// feedback を渡すと、ケースに書いた指摘の代わりに使う。
export const reject = (reason, feedback) => ({ passed: false, reason, feedback });
const expectedRows = check => ({ columns: check.columns, rows: check.rows });

// 一番外側の検索に ORDER BY があるか。ないと、たまたま並んでいても、データや索引しだいで順番が変わる。
function hasOrder(sql) {
  const [{ tokens }] = splitStatements(sql);
  let depth = 0;
  return tokens.some((token, i) => {
    if (token.text === '(') depth += 1;
    if (token.text === ')') depth -= 1;
    return depth === 0 && token.upper === 'ORDER' && tokens[i + 1]?.upper === 'BY';
  });
}

// 前後の行を見るウィンドウ関数のうち、並び順を決めていないもの。
// ORDER BY がなくても、ほかの計算のための並べ替えが残っていると、たまたま正しい値になる。結果を比べるだけでは見つからない。
const NEIGHBOURS = ['LAG', 'LEAD', 'FIRST_VALUE', 'LAST_VALUE', 'NTH_VALUE'];
const nameOf = token => token.text.replace(/^(["`[])([^]*)["`\]]$/, '$2').toLowerCase();
function unorderedWindow(sql) {
  return splitStatements(sql).some(({ tokens: all }) => {
    const tokens = all.filter(token => token.type !== 'space');
    const closing = open => { let depth = 0; for (let n = open; n < tokens.length; n += 1) { if (tokens[n].text === '(') depth += 1; if (tokens[n].text === ')' && (depth -= 1) === 0) return n; } return tokens.length; };
    // 「名前 AS (」の形は WITH にもあるが、OVER から名前で引いたときだけ使うので、混ざらない。
    const named = new Map(tokens.flatMap((token, n) => tokens[n + 1]?.upper === 'AS' && tokens[n + 2]?.text === '(' ? [[nameOf(token), n + 2]] : []));
    // OVER の後ろの、区切りと並び順の式。名前で引き継いだ分も合わせる。
    const windowAt = (at, seen = []) => {
      const empty = { PARTITION: [], ORDER: [] };
      if (tokens[at]?.text !== '(') { const name = tokens[at] && nameOf(tokens[at]); return named.has(name) && !seen.includes(name) ? windowAt(named.get(name), [...seen, name]) : empty; }
      const inherits = !['PARTITION', 'ORDER', 'ROWS', 'RANGE', 'GROUPS', ')'].includes(tokens[at + 1]?.upper ?? tokens[at + 1]?.text);
      const lists = inherits ? windowAt(at + 1, seen) : empty;
      let list = null;
      let depth = 0;
      for (let n = at + 1; n < closing(at); n += 1) {
        const { text: value, upper } = tokens[n];
        if (depth === 0 && Object.hasOwn(lists, upper) && tokens[n + 1]?.upper === 'BY') { list = lists[upper]; list.push([]); n += 1; continue; }
        if (depth === 0 && ['ROWS', 'RANGE', 'GROUPS'].includes(upper)) break;
        if (value === '(') depth += 1;
        if (value === ')') depth -= 1;
        if (depth === 0 && value === ',') list?.push([]);
        else if (!(depth === 0 && ['ASC', 'DESC', 'NULLS', 'FIRST', 'LAST'].includes(upper))) list?.at(-1).push(nameOf(tokens[n]));
      }
      return lists;
    };
    // 区切りと同じ列や定数では、区切りの中の順番は決まらない。
    const ordered = at => {
      const { PARTITION, ORDER } = windowAt(at);
      const partition = PARTITION.map(words => words.join(' '));
      return ORDER.map(words => words.join(' ')).some(term => !partition.includes(term) && !/^(-? ?\d+|null|'[^]*')$/.test(term));
    };
    return tokens.some((token, n) => {
      if (!NEIGHBOURS.includes(token.upper) || tokens[n + 1]?.text !== '(') return false;
      const over = closing(n + 1) + 1;
      return tokens[over]?.upper === 'OVER' && !ordered(over + 1);
    });
  });
}

const checks = {
  // LAG などで前後の行を見るとき、並び順を指定したか。
  window_order: ({ run }) => run.results.some(item => item.sql && unorderedWindow(item.sql)) ? reject('ORDER_NOT_GUARANTEED') : pass,

  // 提出した SQL の最後の検索結果
  result(context, check) {
    const last = context.run.results.findLast(item => item.kind === 'query');
    if (!last) return reject('NO_RESULT');
    const { equal, reason } = compareResults(last, expectedRows(check), check.options);
    if (equal && check.options?.rowOrder && check.rows.length > 1 && !hasOrder(last.sql)) {
      return reject('ORDER_NOT_GUARANTEED', '今のデータでは順番どおりに見えますが、ORDER BY がないと並び順は保証されません。いちばん外側の検索に付けてください。');
    }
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
};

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
// extension は、追加の評価（evaluate-database.mjs）。
// 非公開ケースは合否と feedback だけを返し、入力と期待値は返さない。
export function evaluateSql({ cases, submission, engine, extension = {} }) {
  const available = { ...checks, ...extension.checks };
  // 封印した接続で時間切れになったら、画面が長く止まらないように、残りのケースは動かさない。
  let stopped = false;
  const results = cases.cases.map(item => {
    const pick = step => typeof submission === 'string' ? submission : submission?.[step] ?? '';
    const report = (passed, reason, feedback) => ({
      caseId: item.id, step: item.step ?? 'main', visible: item.visible, passed,
      ...(passed ? {} : { feedback }), ...(item.visible && !passed ? { reason } : {}),
    });
    if (stopped) return report(false, 'SKIPPED', '時間が掛かりすぎたため、ほかのデータでは確かめていません。');
    const database = createDatabase(engine);
    try {
      const setup = item.setup ? database.execute(text(item.setup)) : { code: 'OK' };
      if (setup.code !== 'OK') throw new Error(`invalid case ${item.id}: ${setup.results.at(-1)?.message}`);
      const before = database.contents();
      database.recordEvents();
      database.seal();
      const run = item.sessions ? extension.runSessions(item, submission, database) : runSequence(item, pick, database);
      if (run.code !== 'OK') {
        stopped = Boolean(engine.sealed) && run.code === 'TIME_LIMIT';
        return report(false, run.code, run.feedback ? run.feedback : item.visible
          ? `SQL を最後まで実行できませんでした（${run.code}）。${run.results?.at(-1)?.message ?? ''}`.trim()
          : `別のデータでは、SQL を最後まで実行できませんでした（${run.code}）。${item.errorHint ?? ''}`);
      }
      if (run.inTransaction) return report(false, 'TRANSACTION_OPEN', '取引が開いたままです。COMMIT か ROLLBACK で終えてください。');
      const context = { database, before, run, events: database.events() };
      for (const check of item.checks) {
        const { passed, reason, feedback = check.feedback } = available[check.type](context, check);
        if (!passed) return report(false, reason, feedback);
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
