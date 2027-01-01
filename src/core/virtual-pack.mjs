import { createPractice } from './ct-practice.mjs';
import { dbeIds, evaluateDbePlan, previewDbePlan } from './dbe-plans.mjs';
import { createWorkspaceAdapter, evaluateSqlTask, toPackTask } from '../virtual/adapter.mjs';

export const integratedIds = ['CT-01', 'CT-02', 'CT-06', 'CT-08'];

// SQL is selected from fixed, tested forms before it reaches the database.
// Players cannot supply new statements, identifiers, functions or datasets.
const queries = {
  filter: [
    "SELECT name, hired_on FROM employees WHERE hired_on >= '2026-01-01' ORDER BY hired_on",
    "SELECT name, hired_on FROM employees WHERE hired_on >= '2026-01-01' ORDER BY hired_on ASC",
  ],
  join: [
    'SELECT e.name, d.name AS department FROM employees e JOIN departments d ON d.department_id = e.department_id',
    'SELECT e.name, d.name AS department FROM employees AS e INNER JOIN departments AS d ON e.department_id = d.department_id',
  ],
  aggregate: [
    'SELECT d.name AS department, count(e.employee_id) AS member_count FROM departments d LEFT JOIN employees e ON e.department_id = d.department_id GROUP BY d.department_id, d.name',
    'SELECT name department, (SELECT count(*) FROM employees e WHERE e.department_id = d.department_id) member_count FROM departments d',
  ],
};
function signature(text) {
  return text.trim().replace(/;$/, '').match(/'[0-9-]+'|[A-Za-z_][A-Za-z_0-9]*|>=|[^\s]/g)?.join(' ').toLowerCase();
}

function evaluateControlledSql(cases, json, engine, publicOnly) {
  if (!engine) return { passed: false, code: 'SQL_ENGINE_UNAVAILABLE', cases: [], hiddenFailures: 0 };
  let input;
  try { input = JSON.parse(json); } catch {
    return { passed: false, code: 'INVALID_JSON', cases: [], hiddenFailures: 0 };
  }
  const selected = {};
  const unsupported = [];
  for (const [step, variants] of Object.entries(queries)) {
    const source = input?.[step];
    const candidate = typeof source === 'string' && source.length <= 1024
      ? variants.find(query => signature(query) === signature(source)) : undefined;
    if (candidate) selected[step] = candidate;
    else unsupported.push({ id: step, passed: false });
  }
  if (unsupported.length) return { passed: false, code: 'UNSUPPORTED_QUERY_FORM', cases: unsupported, hiddenFailures: 0 };
  return evaluateSqlTask(cases, selected, engine, publicOnly);
}

export function createIntegratedPack(base, terminalLessons, networkLessons, records, engine, { dbeEngine = engine, variants = {} } = {}) {
  const workspace = new Map();
  const sql = new Map();
  const practice = new Map();
  const tasks = integratedIds.map((id, index) => {
    const { task, cases } = records.get(id);
    const item = toPackTask(task);
    if (task.lesson) practice.set(id, createPractice(task, cases, engine));
    if (item.evaluator === 'virtual.workspace') workspace.set(id, createWorkspaceAdapter(task, cases));
    else {
      sql.set(id, (text, publicOnly) => evaluateControlledSql(cases, text, engine, publicOnly));
      item.instructions += '\nこの版は教材で案内する複数の読み取り専用形式に対応します。';
      item.guidance.push(...Object.entries(queries).map(([step, variants]) => ({
        mode: 'independent', text: step + ': ' + variants[0],
      })));
    }
    return { ...item, track: 'integrated', prerequisites: [integratedIds[index - 1] ?? 'TR-DEMO'] };
  });
  const networkTasks = networkLessons.tasks.map(task => task.id === 'TR-NET-01'
    ? { ...task, integratedPrerequisites: ['CT-08'] } : task);
  const databasePreview = new Map();
  const dbeTasks = dbeIds.map((id, index) => {
    const { task, cases } = records.get(id);
    const item = toPackTask(task);
    item.starter = '{}';
    item.instructions += '\nこの版では選択肢で計画を組み立て、生成されたSQLを確認して提出します。';
    sql.set(id, (text, publicOnly) => evaluateDbePlan(id, cases, text, dbeEngine, publicOnly, variants));
    databasePreview.set(id, text => previewDbePlan(task, text, dbeEngine, variants));
    const prerequisites = index === 0 ? item.prerequisites : [dbeIds[index - 1]];
    return { ...item, prerequisites, legacyPrerequisites: index ? prerequisites : [] };
  });
  return {
    ...base, version: 6, variants, databasePreview, practice,
    roles: [...base.roles, { id: 'database-engineer', name: 'データベースエンジニア' }],
    network: networkLessons.network, workspace, sql,
    tasks: [...base.tasks, ...terminalLessons.map(task => ({ ...task, track: 'legacy' })),
      ...tasks, ...networkTasks, ...dbeTasks],
  };
}
