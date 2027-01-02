// 職種間連携（新しいゲーム用）。src/content/projects.mjs から、受け渡す資料と、職種ごとの業務を作る。
import { PEOPLE, PROJECTS } from '../content/projects.mjs';
import { createCodeWorkspace } from '../programmer/code/workspace.mjs';
import { createWorkbench } from '../virtual/db/workbench.mjs';
import { createSqlTask } from './sql-task.mjs';

const consultFor = (project, role) => project.consult.filter(item => !item[3] || item[3] === role).map(([who, label, reply], i) => ({ id: `consult-${i + 1}`, label: `${PEOPLE[who]}に確認: ${label}`, reply: `${PEOPLE[who]}「${reply}」` }));
const hints = list => list.map((text, i) => ({ mode: i === list.length - 1 ? 'independent' : 'pair', text }));

export function createProjectWork(engine) {
  const work = new Map(); // 業務 ID → { change, code?, sql? }
  const projects = PROJECTS.map(project => {
    const { id, title } = project;
    const bench = createWorkbench(engine, { work: { title, setup: project.schema } });
    const definition = bench.definitions().text;
    bench.close();
    const file = (key, role, name, data, taskId = `${id}-${role}-${key}`) => ({ id: `${id}-${key}`, taskId, role, title: name, data });
    const { spec, api, check, net } = project.documents;
    const made = (key, [role, name, text], taskId) => file(key, role, `${name}（${PEOPLE[role]}）`, text, taskId);
    const deliverables = [
      made('spec', spec), made('api', api, `${id}-PG`),
      made('schema', ['database-engineer', 'SQL スキーマと初期データ', `${project.schema}\n\n-- 初期データ（試験用。実在の会社や人ではありません）\n${project.seed}`], `${id}-DB`),
      made('tables', ['database-engineer', 'テーブル定義書', definition]),
      made('net', net, `${id}-NET`), made('check', check),
    ];
    const common = { projectId: id, phase: 'work', dialogue: [] };
    const code = { id: `${id}-PG`, repository: true, ...project.code, terms: [], files: { 'docs/api.md': api[2], 'docs/spec.md': spec[2] }, cases: project.code.cases.map(([key, visible, input, expected, feedback]) => ({ id: key, public: visible, input, expected, feedback })) };
    work.set(code.id, { code, app: createCodeWorkspace(code), change: { ...common, title: code.title, instructions: code.instructions, starter: '', evaluator: 'programmer.code', allowedOperations: undefined, planId: undefined, guidance: hints(code.hints), dialogue: consultFor(project, 'programmer') } });
    const sql = project.sql;
    const record = {
      task: { id: `${id}-DB`, title: sql.title, role: 'database-engineer', phase: 'work', prerequisites: ['DBE-15'], instructions: sql.instructions, steps: sql.steps, evaluator: { id: 'virtual.sql' }, starter: { setup: `${project.schema}\n${project.seed}`, editor: sql.editor }, guidance: sql.hints, dialogue: [], review: { reviewer: '佐藤', approved: sql.approved } },
      cases: { taskId: `${id}-DB`, cases: sql.cases },
    };
    const made2 = createSqlTask({ title: sql.title }, record, engine);
    work.set(`${id}-DB`, { sql: made2, approved: sql.approved, change: { ...common, ...made2.task, evaluator: 'virtual.sql', planId: undefined, dialogue: consultFor(project, 'database-engineer') } });
    work.set(`${id}-NET`, { change: { title: `${title}・ネットワーク`, dialogue: consultFor(project, 'network-engineer') } });
    return { id, title, deliverables, mail: project.mail };
  });
  return { projects, work };
}
