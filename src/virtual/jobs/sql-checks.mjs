// 生成した DB の業務だけで使う評価。正解の SQL を別の新しい DB で動かし、結果と最終状態を比べる。
// 正解の書き方とは比べないので、結果が同じなら、どう書いても合格する。
import { compareResults, diffContents } from '../db/compare.mjs';
import { createDatabase } from '../db/database.mjs';
import { databaseExtension } from '../training/evaluate-database.mjs';
import { pass, reject, text } from '../training/evaluate.mjs';
import { splitStatements } from '../db/statements.mjs';

export function createJobChecks(engine) {
  function withReference({ setup, reference }, use) {
    const database = createDatabase(engine);
    try {
      for (const sql of [setup, reference]) {
        const run = database.execute(text(sql));
        if (run.code !== 'OK') throw new Error(`broken reference: ${run.code} ${run.results.at(-1)?.message}`);
        if (sql === reference) return use(database, run);
      }
      return null;
    } finally { database.close(); }
  }
  const ordered = sql => { let depth = 0; const { tokens } = splitStatements(sql).at(-1); return tokens.some((token, i) => { if (token.text === '(') depth += 1; if (token.text === ')') depth -= 1; return depth === 0 && token.upper === 'ORDER' && tokens[i + 1]?.upper === 'BY'; }); };
  return {
    ...databaseExtension,
    checks: {
      ...databaseExtension.checks,
      // 最後の検索結果が、正解の SQL の結果と同じか。
      matches({ run }, check) {
        const last = run.results.findLast(item => item.kind === 'query');
        if (!last) return reject('NO_RESULT');
        const expected = withReference(check, (_, done) => done.results.at(-1));
        const { equal, reason } = compareResults(last, expected, check.options);
        if (equal && check.options?.rowOrder && expected.rows.length > 1 && !ordered(last.sql)) return reject('ORDER_NOT_GUARANTEED');
        return equal ? pass : reject(reason);
      },
      // 提出後の表の中身が、正解の SQL を動かした後と同じか。ignore の表と、新しく作った控えなどは比べない。
      state_like({ database }, check) {
        const expected = withReference(check, reference => reference.contents());
        const wrong = diffContents(expected, database.contents()).filter(change => change.type !== 'table_added' && !(check.ignore ?? []).includes(change.table));
        return wrong.length ? reject(`${wrong[0].table}:${wrong[0].type}`) : pass;
      },
      // 提出後の DB と、正解の SQL を動かした後の DB で、同じ検索の結果を比べる。表の分け方や VIEW の確認に使う。
      select_like({ database }, check) {
        const run = database.execute(text(check.sql));
        if (run.code !== 'OK') return reject(run.code);
        const expected = withReference(check, reference => { const done = reference.execute(text(check.sql)); if (done.code !== 'OK') throw new Error('broken check: ' + check.sql); return done.results.at(-1); });
        const { equal, reason } = compareResults(run.results.at(-1), expected, check.options);
        return equal ? pass : reject(reason);
      },
      // 処理量が、正解の SQL の何倍までか。
      cost_like({ run }, check) {
        const total = results => results.filter(item => item.kind === 'query').reduce((sum, item) => sum + item.steps, 0);
        const limit = withReference(check, (_, done) => total(done.results)) * check.factor;
        return total(run.results) <= limit ? pass : reject('TOO_MUCH_WORK');
      },
      // 提出後の DB で sql を動かした結果が、rows と一致するか。
      holds({ database }, check) {
        const { code, results } = database.execute(text(check.sql));
        if (code !== 'OK') return reject(code);
        return JSON.stringify(results.at(-1).rows) === JSON.stringify(check.rows) ? pass : reject('NOT_HELD');
      },
    },
  };
}
