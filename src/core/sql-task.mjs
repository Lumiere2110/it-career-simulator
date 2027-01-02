// 自分で SQL を書く業務。SQL は、制限を掛けた SQLite（engine-wasm.mjs の SEALED_LIMITS）のメモリ上の DB だけで動く。
// 安全性の考え方と、残る危険は docs/ADR-002-sql-input.md。
import { evaluateSqlTask, toPackTask } from '../virtual/adapter.mjs';
import { compareResults } from '../virtual/db/compare.mjs';
import { createDatabase, sealedEngine } from '../virtual/db/database.mjs';
import { diagnose } from '../virtual/db/diagnose.mjs';
import { simulateLocks } from '../virtual/db/locks.mjs';
import { databaseExtension } from '../virtual/training/evaluate-database.mjs';

const MAX_SQL = 16_000;
const join = value => Array.isArray(value) ? value.join('\n') : value ?? '';
const TITLES = { filter: '絞り込み', join: '結合', aggregate: '集計' }; // CT-06 の手順には題名がない
const NOTES = {
  'DBE-11': '\n\n実物との違い: 2つの取引と2行だけの教材用モデルで、起こりうる順番を全部調べます。PostgreSQL の同時実行、MVCC、分離レベルは再現しません。',
  'DBE-13': '\n\n実物との違い: 変更の記録を表にした教材です。実際のデータベースの WAL や、物理バックアップは使いません。',
};

export function createSqlTask(from, { task, cases }, engine, extension = databaseExtension) {
  const sealed = sealedEngine(engine);
  const steps = task.steps?.map(({ id, title, prompt }) => ({ id, title: title ?? TITLES[id] ?? id, prompt })) ?? null;
  const setup = join(task.starter.setup);
  // 手順が1つの業務は SQL そのもの、いくつかある業務は { 手順: SQL } の JSON を保存する。
  const read = text => {
    if (typeof text !== 'string' || text.length > MAX_SQL * 2) return null;
    if (!steps) return { main: text };
    let value;
    try { value = JSON.parse(text); } catch { return null; }
    return value && typeof value === 'object' && !Array.isArray(value) && steps.every(({ id }) => typeof value[id] === 'string' && value[id].length <= MAX_SQL) ? Object.fromEntries(steps.map(({ id }) => [id, value[id]])) : null;
  };
  const packed = toPackTask(task);
  return {
    steps, setup, read, locks: task.id === 'DBE-11',
    write: parts => steps ? JSON.stringify(parts) : parts.main,
    task: {
      title: from.title, starter: packed.starter, guidance: packed.guidance, dialogue: packed.dialogue, allowedOperations: undefined,
      instructions: join(task.instructions) + (steps ? '\n\n' + steps.map(({ title, prompt }) => `【${title}】${prompt}`).join('\n') : '') + (NOTES[task.id] ?? ''),
    },
    evaluate(text, publicOnly) {
      const parts = read(text);
      if (!parts) return { passed: false, code: 'INVALID_JSON', cases: [], hiddenFailures: 0 };
      return evaluateSqlTask(cases, steps ? parts : parts.main, sealed, publicOnly, extension);
    },
    // 2つの取引を同時に動かしたときの、ロックの取り合い。
    simulate(text) {
      const database = createDatabase(sealed);
      try { database.execute(setup); database.seal(); return simulateLocks(read(text) ?? {}, database); } finally { database.close(); }
    },
    definitions: { work: { title: from.title, setup } }, engine: sealed,
  };
}

// 研修の実演と練習。state は、ここまでに動かした SQL。毎回、新しい DB で最初から動かすので、提出する作業には影響しない。
export function sqlEnvironment(engine, setup) {
  const sealed = sealedEngine(engine);
  const open = () => {
    const database = createDatabase(sealed);
    if (database.execute(setup).code !== 'OK') throw new Error('練習用の表を作れません');
    database.seal();
    return database;
  };
  const shown = result => {
    const output = result.results.filter(item => item.code === 'OK').flatMap(item => item.columns?.length ? [{ columns: item.columns, rows: item.rows.slice(0, 12) }]
      : [{ text: item.kind === 'change' ? `${item.changes} 行を変えました。` : `${item.sql.split(/\s+/).slice(0, 2).join(' ').toUpperCase()} を実行しました。` }]);
    if (result.code !== 'OK') { const problem = diagnose(result); output.push({ text: `${problem.title}（${problem.code}）${problem.message ? '\n' + problem.message : ''}\n${problem.hint}`, failed: true }); }
    return output;
  };
  return {
    start: '', shown,
    sql(state, sql) {
      const database = open();
      try {
        if (state) database.execute(state);
        const result = database.execute(sql);
        return { state: `${state}${result.results.filter(item => item.code === 'OK').map(item => item.sql + ';').join('\n')}\n`, output: shown(result), code: result.code };
      } finally { database.close(); }
    },
    // 正しい SQL と同じ結果になるか。書き方は問わない。
    check(sql, step) {
      const outcome = source => {
        const database = open();
        try {
          const result = database.execute(source);
          const output = shown(result);
          if (result.code !== 'OK') return { output, message: 'エラーが出たね。表示された説明を読んで、そのすぐ前を見直そう。' };
          if (result.inTransaction) return { output, message: '取引が開いたままだよ。COMMIT で確定しよう。' };
          if (step.before) database.execute(step.before);
          const last = step.after ? database.execute(step.after) : result;
          const rows = last.results.findLast(item => item.columns?.length);
          if (last.code !== 'OK' || !rows) return { output, message: step.after ? 'まだ、頼まれたものができていないよ。名前のつづりも確かめよう。' : '検索の結果が出ていないよ。SELECT で終わるようにしよう。' };
          for (const refused of step.refuses ?? []) if (database.execute(`SAVEPOINT probe; ${refused}`).code === 'OK') return { output, rows, message: `入れてはいけない値が入ってしまうよ: ${refused}`, bad: true }; else database.execute('ROLLBACK TO probe; RELEASE probe');
          const missing = step.uses?.find(word => !result.results.some(item => item.sql.toUpperCase().startsWith(word)));
          return { output, rows, bad: Boolean(missing), message: missing ? `${missing} の文がないよ。順番を思い出そう。` : '' };
        } finally { database.close(); }
      };
      const mine = outcome(sql);
      if (!mine.rows || mine.bad) return { output: mine.output, passed: false, message: mine.message };
      const { equal } = compareResults(mine.rows, outcome(step.expect).rows, { rowOrder: step.ordered === true });
      return { output: mine.output, passed: equal, message: 'SQL は動いたけれど、頼まれた結果と違うね。列の名前、行の数、値を見比べてみよう。' };
    },
  };
}
