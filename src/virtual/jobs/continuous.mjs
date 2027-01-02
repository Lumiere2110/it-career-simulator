// DB エンジニアの継続業務。7つの分野から、シードだけで決まる順番で業務を選ぶ。
// 選んだ業務は、渡す前に「模範解答で解ける」「初期状態では合格しない」「よくある誤りは不合格」を実際に動かして確かめる。
//
//   const queue = createContinuousWork({ engine, seed: 'run-1' });
//   const job = queue.at(0);          // { number, category, key, seed, task, cases }。同じ seed と番号なら、いつも同じ
// 進行や回数は持たない。何番目まで終えたかは、ゲーム基盤が保存する。解答は渡さない。
import { evaluateSql, text } from '../training/evaluate.mjs';
import { DB_TEMPLATES } from './db/templates.mjs';
import { createRandom } from './kit.mjs';
import { createJobChecks } from './sql-checks.mjs';

export const WORK_CATEGORIES = [
  { id: 'extract', title: 'データ抽出', keys: ['X-DB-03', 'X-DB-04', 'X-DB-05', 'X-DB-07'] },
  { id: 'aggregate', title: '集計', keys: ['X-DB-01', 'X-DB-02', 'X-DB-06', 'X-DB-08', 'X-DB-09', 'X-DB-10', 'X-DB-11', 'X-DB-12'] },
  { id: 'inconsistency', title: 'データ不整合', keys: ['X-DB-22', 'X-DB-27', 'X-DB-15', 'X-DB-16'] },
  { id: 'constraint', title: '制約違反', keys: ['X-DB-31', 'X-DB-13', 'X-DB-14'] },
  { id: 'performance', title: '性能改善', keys: ['X-DB-19', 'X-DB-20'] },
  { id: 'safe_change', title: '安全なデータ修正', keys: ['X-DB-32', 'X-DB-21', 'X-DB-25', 'X-DB-26', 'X-DB-29'] },
  { id: 'schema', title: 'スキーマ更新', keys: ['X-DB-33', 'X-DB-17', 'X-DB-30'] },
];
const templates = new Map(DB_TEMPLATES.map(item => [item.key, item]));
const startOf = ({ starter: { editor } }) => Array.isArray(editor) ? text(editor) : Object.fromEntries(Object.entries(editor).map(([step, sql]) => [step, text(sql)]));

// 業務が成り立つか。problems が空なら、渡してよい。
export function verifyJob(job, engine, extension = createJobChecks(engine)) {
  const passes = submission => evaluateSql({ cases: job.cases, submission, engine, extension }).status === 'passed';
  const problems = [];
  const attempt = (name, wanted, submission) => { try { if (passes(submission) !== wanted) problems.push(name); } catch (error) { problems.push(`${name}: ${String(error?.message ?? error)}`); } };
  attempt('模範解答で解けない', true, job.solution.answer);
  job.solution.others.forEach((other, i) => attempt(`別解 ${i + 1} が合格しない`, true, other));
  attempt('初期状態で合格する', false, startOf(job.task));
  attempt('空の提出で合格する', false, '');
  job.solution.mistakes.forEach((bad, i) => attempt(`誤答 ${i + 1} が合格する`, false, bad));
  return { solvable: !problems.length, problems };
}

export function createContinuousWork({ engine, seed, categories = WORK_CATEGORIES.map(item => item.id) }) {
  const chosen = WORK_CATEGORIES.filter(item => categories.includes(item.id));
  if (!/^[\w-]{1,20}$/.test(String(seed)) || !chosen.length || chosen.length !== categories.length) throw new Error('continuous work');
  const extension = createJobChecks(engine);
  // 分野を一巡ごとに混ぜる。一巡の中で同じ分野は重ならず、前の回の最後と次の回の最初も重ねない。
  const round = number => {
    const order = createRandom(`work:${seed}:${number}`).shuffle(chosen);
    if (number > 0 && order.length > 1 && order[0] === round(number - 1).at(-1)) order.push(order.shift());
    return order;
  };
  const keyAt = (category, turn) => {
    // テンプレートも、全部を1度ずつ使ってから次の巡に入る。
    const cycle = Math.floor(turn / category.keys.length);
    return createRandom(`key:${seed}:${category.id}:${cycle}`).shuffle(category.keys)[turn % category.keys.length];
  };
  return {
    at(number) {
      if (!Number.isSafeInteger(number) || number < 0 || number > 9999) return null;
      const turn = Math.floor(number / chosen.length);
      const category = round(turn)[number % chosen.length];
      const key = keyAt(category, turn);
      // 万一成り立たない組み合わせが出たら、枝番を進めて作り直す。
      for (let branch = 0; branch < 5; branch += 1) {
        const jobSeed = `${seed}-${number}${branch ? `-${branch}` : ''}`;
        const job = templates.get(key).generate(jobSeed);
        if (verifyJob(job, engine, extension).solvable) return { number, category: category.id, title: category.title, key, seed: jobSeed, task: job.task, cases: job.cases };
      }
      throw new Error(`no solvable job: ${key}`);
    },
  };
}
