// 評価器の共通の入口。教材の種類が違っても、同じ形で頼み、同じ形で受け取る。仕様は docs/evaluators.md。
//
//   const evaluators = createEvaluators({ engine, system });
//   const report = await evaluators.evaluate({ task, cases, submission, mode: 'final' });
//
// 依頼: { task, cases, submission, mode }   mode は 'trial'（公開ケースだけ。提出の前の試し）か 'final'
// 結果: { contract, code, passed, cases: [{ id, public, passed }], hiddenFailures, comments, diagnosis }
//   code が EVALUATED のときだけ、passed に意味がある。ほかは評価できなかった理由で、passed は必ず false。
// 進行、回数、報酬は扱わない。それはゲーム基盤の仕事。
import { createRecordsAdapter } from './projects/kit.mjs';
import { createWorkspaceAdapter } from './adapter.mjs';
import { createRoleServer } from './db/roles.mjs';
import { createJobChecks } from './jobs/sql-checks.mjs';
import { categoryOf, CATEGORIES, diagnoseSubmission } from './training/diagnosis.mjs';
import { evaluatePostgresTask } from './training/evaluate-postgres.mjs';
import { evaluateSql } from './training/evaluate.mjs';

export const CONTRACT = 1;
const MAX_SQL = 64 * 1024;
const MAX_STATE = 16 * 1024 * 1024;

const isSql = value => typeof value === 'string' ? value.length <= MAX_SQL
  : typeof value === 'object' && value !== null && !Array.isArray(value) && Object.values(value).every(item => typeof item === 'string') && Object.values(value).reduce((sum, item) => sum + item.length, 0) <= MAX_SQL;

// 端末の業務の、条件の種類から見た誤りの種類。
const WORKSPACE = [
  [/^(file_|directory_|path_|cwd)/, 'FILES', 'ファイルの場所か中身', 'ls と cat で、依頼の場所と中身を1つずつ比べます。'], [/^(mode_|owner)/, 'PRIVILEGE', ...CATEGORIES.PRIVILEGE],
  [/^(branch_|head_|index_|work_tree|history_|commit_|never_committed|tag_|git_|stash_|tracked|ignored|current_branch)/, 'GIT', 'Git の記録', 'git status と git log で、コミットと push の状態を確かめます。'],
  [/^(review_|pull_)/, 'REVIEW', 'レビューと統合', 'PR の指摘を読み、直してからもう一度頼みます。'], [/^(never_|removed_)/, 'SIDE_EFFECT', ...CATEGORIES.SIDE_EFFECT], [/^(probe|observed)/, 'BEHAVIOUR', '動かした結果', '依頼の操作を自分で動かし、結果を確かめます。'],
];
function diagnoseWorkspace(condition, unmet) {
  const leaves = item => item.conditions ? item.conditions.flatMap(leaves) : [item];
  const kinds = [...new Set(leaves(condition).filter(item => unmet.includes(item.id)).map(item => WORKSPACE.find(([pattern]) => pattern.test(item.kind)) ?? [null, 'STATE', '最後の状態', '依頼の条件と、今の状態を1つずつ比べます。']))];
  const categories = kinds.map(([, category, title, advice]) => ({ category, title, advice })).filter((item, i, all) => all.findIndex(other => other.category === item.category) === i);
  return { passed: !unmet.length, categories, suspects: [], next: categories[0]?.advice ?? null };
}

export function createEvaluators({ engine = null, system, network, postgres = null } = {}) {
  const extension = engine && createJobChecks(engine);
  const kinds = {
    'virtual.sql': {
      accepts: isSql, needs: () => engine ? null : 'SQL_ENGINE_UNAVAILABLE',
      run({ task, cases, submission, mode }) {
        const selected = mode === 'trial' ? { ...cases, cases: cases.cases.filter(item => item.visible) } : cases;
        const evaluation = evaluateSql({ cases: selected, submission, engine, extension });
        const failed = evaluation.results.filter(item => !item.passed);
        return {
          passed: evaluation.status === 'passed', cases: evaluation.results.filter(item => item.visible).map(item => ({ id: item.caseId, public: true, passed: item.passed })),
          hiddenFailures: failed.filter(item => !item.visible).length, comments: [...new Set(failed.map(item => item.feedback))], diagnosis: diagnoseSubmission(task.id, evaluation),
        };
      },
    },
    'virtual.postgres': {
      accepts: value => typeof value === 'string' && value.length <= MAX_SQL, needs: () => null,
      // postgres（本物の PostgreSQL を開く関数）がなければ、教材用の権限モデルで確かめる。
      async run({ task, cases, submission, mode }) {
        const report = await evaluatePostgresTask(cases, submission, postgres ?? (async () => createRoleServer()), mode === 'trial');
        const results = [...report.cases.map(item => ({ caseId: item.id, visible: true, passed: item.passed, reason: 'PERMISSION_DENIED' })), ...(report.hiddenFailures ? cases.cases.filter(item => !item.visible).map(item => ({ caseId: item.id, visible: false, passed: false })) : [])];
        return { ...report, engine: postgres ? 'postgresql' : 'model', diagnosis: diagnoseSubmission(task.id, { results }) };
      },
    },
    'virtual.workspace': {
      accepts: value => typeof value === 'string' && value.length <= MAX_STATE, needs: ({ task }) => task.starter.workspace?.system && !system ? 'SYSTEM_UNAVAILABLE' : null,
      run({ task, cases, submission }) {
        const report = createWorkspaceAdapter(task, cases, { network, system }).evaluate(submission);
        const leaves = item => item.conditions ? item.conditions.flatMap(leaves) : [item];
        const unmet = report.code === 'EVALUATED' ? leaves(cases.condition).map(item => item.id).filter(id => report.comments.includes(cases.feedback[id] ?? id)) : [];
        return { ...report, diagnosis: diagnoseWorkspace(cases.condition, unmet) };
      },
    },
    'virtual.records': {
      accepts: value => typeof value === 'string' && value.length <= MAX_STATE, needs: () => null,
      run({ cases, submission }) {
        const report = createRecordsAdapter({ cases }).evaluate(submission);
        return { cases: [], hiddenFailures: 0, ...report, diagnosis: { passed: report.passed, categories: report.passed ? [] : [{ category: 'REPORT', title: '報告書の内容', advice: '事実、原因、根拠、対応を1つずつ見直します。' }], suspects: [], next: null } };
      },
    },
  };
  const refuse = code => ({ contract: CONTRACT, code, passed: false, cases: [], hiddenFailures: 0, comments: [], diagnosis: null });
  return {
    list: () => Object.entries(kinds).map(([id, kind]) => ({ id, available: !['SQL_ENGINE_UNAVAILABLE'].includes(kind.needs({ task: { starter: {} } })) })),
    async evaluate({ task, cases, submission, mode = 'final' } = {}) {
      const kind = Object.hasOwn(kinds, task?.evaluator?.id ?? '') ? kinds[task.evaluator.id] : null;
      if (!kind) return refuse('UNKNOWN_EVALUATOR');
      if (!cases || cases.taskId !== task.id || !['trial', 'final'].includes(mode)) return refuse('INVALID_REQUEST');
      if (!kind.accepts(submission)) return refuse('INVALID_SUBMISSION');
      const missing = kind.needs({ task });
      if (missing) return refuse(missing);
      const { passed, code = 'EVALUATED', ...rest } = await kind.run({ task, cases, submission, mode });
      return { contract: CONTRACT, code, passed: code === 'EVALUATED' && passed, ...rest };
    },
  };
}

// 出力の比較 -----------------------------------------------------------

// コマンドやプログラムの出力を比べる。既定では、行末の空白と最後の改行の違いだけを許す。
//   order: false なら行の順を問わない。tolerance は数の差をどこまで許すか。
export function compareOutput(actual, expected, { exact = false, order = true, ignoreCase = false, ignoreSpace = false, tolerance = 0 } = {}) {
  if (exact) return actual === expected ? { equal: true, reason: null } : { equal: false, reason: 'OUTPUT_DIFFERENT', line: null };
  const tidy = text => {
    const lines = String(text).replaceAll('\r\n', '\n').split('\n').map(line => { const shown = ignoreSpace ? line.trim().replace(/\s+/g, ' ') : line.trimEnd(); return ignoreCase ? shown.toLowerCase() : shown; });
    while (lines.length && lines.at(-1) === '') lines.pop();
    return lines;
  };
  const NUMBER = /-?\d+(?:\.\d+)?/g;
  const same = (a, b) => {
    if (a === b) return true;
    if (!tolerance) return false;
    const [x, y] = [a.match(NUMBER) ?? [], b.match(NUMBER) ?? []];
    return x.length === y.length && a.replace(NUMBER, '#') === b.replace(NUMBER, '#') && x.every((value, i) => Math.abs(Number(value) - Number(y[i])) <= tolerance);
  };
  const [got, want] = [tidy(actual), tidy(expected)];
  if (!order) {
    const rest = [...got];
    for (const [i, line] of want.entries()) { const at = rest.findIndex(item => same(item, line)); if (at < 0) return { equal: false, reason: 'MISSING_LINE', line: i + 1 }; rest.splice(at, 1); }
    return rest.length ? { equal: false, reason: 'EXTRA_LINE', line: got.indexOf(rest[0]) + 1 } : { equal: true, reason: null };
  }
  const at = want.findIndex((line, i) => i >= got.length || !same(got[i], line));
  if (at >= 0) return { equal: false, reason: at >= got.length ? 'MISSING_LINE' : !got.length ? 'NO_OUTPUT' : 'DIFFERENT_LINE', line: at + 1 };
  return got.length > want.length ? { equal: false, reason: 'EXTRA_LINE', line: want.length + 1 } : { equal: true, reason: null };
}

// 操作の履歴 -----------------------------------------------------------

// 履歴は [{ kind, target, ok }] の並び。入力した文字列ではなく、何をしたかを比べる。
// rules:
//   { type: 'did', match }                 その操作をしたか
//   { type: 'never', match }               しなかったか
//   { type: 'before', first, then }        then のどれよりも前に first をしたか（then をしていなければ満たす）
//   { type: 'after_last', match, then }    最後の match の後に then をしたか（変えた後の確認など。match がなければ満たさない）
//   { type: 'at_most', match, count }
// match は { kind, target, ok }。書いた項目だけを比べる。target には正規表現の代わりに、文字列の配列も使える。
export function checkOperations(history, rules) {
  const fits = match => item => Object.entries(match).every(([name, value]) => Array.isArray(value) ? value.includes(item[name]) : item[name] === value);
  const met = {
    did: ({ match }) => history.some(fits(match)), never: ({ match }) => !history.some(fits(match)), at_most: ({ match, count }) => history.filter(fits(match)).length <= count,
    before: ({ first, then }) => { const at = history.findIndex(fits(then)); return at < 0 || history.slice(0, at).some(fits(first)); },
    after_last: ({ match, then }) => { const at = history.findLastIndex(fits(match)); return at >= 0 && history.slice(at + 1).some(fits(then)); },
  };
  const unmet = rules.filter(rule => { if (!Object.hasOwn(met, rule.type)) throw new Error('unknown rule: ' + rule.type); return !met[rule.type](rule); });
  return { passed: !unmet.length, unmet: unmet.map(({ id = null, type, feedback = null }) => ({ id, type, feedback })) };
}
// database.events() を、checkOperations の履歴にする。
export const historyOfSql = events => events.flatMap(({ kind, tables = [], inTransaction }) => tables.length ? tables.map(target => ({ kind, target, inTransaction: Boolean(inTransaction), ok: true })) : [{ kind, target: null, inTransaction: Boolean(inTransaction), ok: true }]);

export { categoryOf };
