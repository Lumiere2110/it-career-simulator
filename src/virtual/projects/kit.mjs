// 長期プロジェクトの土台。工程ごとに、前の工程で承認された成果物を材料にして、次の業務を作る。
// 進み具合（今どの工程か、承認されたか）は持たない。それは src/core の仕事で、ここは成果物だけを受け取る。
import { createWorkspaceAdapter } from '../adapter.mjs';
import { act, changeView, createRecords, incidentView, reviewChange, reviewIncident, validRecords } from '../business/records.mjs';
import { createDatabase } from '../db/database.mjs';
import { createRandom, feedback } from '../jobs/kit.mjs';
import { createJobChecks } from '../jobs/sql-checks.mjs';
import { sqlJob } from '../jobs/db/templates.mjs';
import { workspaceJob } from '../jobs/workspace.mjs';
import { evaluateSql, text } from '../training/evaluate.mjs';

const MAX_ARTIFACT = 64 * 1024;
const FIDELITY = { level: 'simulated', notes: ['仮想 Linux と仮想の Git です。本物のサーバーや GitHub には接続しません。', '本物との違いは src/virtual/docs/linux-differences.md と src/virtual/docs/git-differences.md にあります。'] };

// 書類（障害報告・変更申請）の工程。操作と保存の形は、端末の業務と同じにする。
export function createRecordsAdapter({ cases: { definition } }) {
  const [kind, id] = definition.incidents ? ['incident', definition.incidents[0].id] : ['change', definition.changes[0].id];
  const valid = state => { try { return typeof state === 'string' && validRecords(JSON.parse(state), definition); } catch { return false; } };
  return {
    create: () => JSON.stringify(createRecords(definition)),
    valid,
    act(saved, action) {
      if (!valid(saved)) return { code: 'INVALID_SAVE', data: null, state: saved };
      const { code, subject, state } = act(JSON.parse(saved), { ...action, [kind]: id, by: 'trainee' }, definition);
      return { code, data: null, state: code === 'OK' ? JSON.stringify(state) : saved, ...(subject !== undefined && { subject }) };
    },
    view: saved => (kind === 'incident' ? incidentView : changeView)(JSON.parse(saved), definition, id),
    evaluate(saved) {
      if (!valid(saved)) return { passed: false, code: 'INVALID_SAVE', comments: [] };
      const { passed, problems } = (kind === 'incident' ? reviewIncident : reviewChange)(JSON.parse(saved), definition, id);
      return { passed, code: 'EVALUATED', comments: problems.map(({ where, reason, expected, hint }) => feedback(where, reason, expected, hint)) };
    },
  };
}

function recordsJob({ reviewer, approved, role, fidelity, ...rest }, made) {
  const [speaker, name, talk] = made.talk;
  return {
    task: { ...rest, status: 'proposal', role, phase: 'work', prerequisites: [], instructions: made.brief, starter: { scenarioVersion: 1 }, guidance: made.guidance, dialogue: [{ speaker, name, text: talk }], review: { reviewer, approved }, evaluator: { id: 'virtual.records', cases: rest.id } },
    cases: { taskId: rest.id, definition: made.definition }, solution: { answer: made.answer, others: made.others, mistakes: made.wrong },
  };
}

// engine は SQLite、system は仮想 Linux。
export function createProjects(definitions, { engine, system }) {
  const extension = createJobChecks(engine);
  const find = (project, step) => { const definition = definitions.find(item => item.key === project); return [definition, definition?.steps.find(item => item.key === step)]; };
  const taskId = (project, seed, step) => `${project}-${step}@${seed}`;
  const planOf = (definition, seed) => definition.plan(createRandom(`${definition.key}:${seed}`));
  const fail = (code, subject) => ({ code, data: null, ...(subject !== undefined && { subject }) });

  // ほかの職種（NPC）が作る資料。src/core の pack.projects の deliverables と同じ形。
  const npcArtifacts = (project, seed = 1) => {
    const [definition] = find(project);
    return definition.npc(planOf(definition, seed)).map(({ id, role, title, data }) => ({ id, taskId: `${project}-NPC`, role, title, producer: 'npc', data: JSON.stringify({ projectId: project, ...data }) }));
  };

  // artifacts は、承認された成果物の一覧。届いた資料とプレイヤーの成果物を、同じ形で渡す。
  function open(project, step, artifacts, seed = 1) {
    const [definition, item] = find(project, step);
    if (!item || !/^[\w-]{1,32}$/.test(String(seed))) return fail('NOT_FOUND', step);
    const got = {};
    for (const id of item.needs) {
      const artifact = artifacts.find(one => one.id === id);
      if (!artifact) return fail('MISSING_ARTIFACT', id);
      try {
        if (artifact.data.length > MAX_ARTIFACT) throw new Error('too long');
        got[id] = JSON.parse(artifact.data);
        if (got[id].projectId !== project) throw new Error('other project');
      } catch { return fail('BROKEN_ARTIFACT', id); }
    }
    try {
      const made = item.build({ p: planOf(definition, seed), got, r: createRandom(`${project}:${step}:${seed}`) });
      if (item.kind === 'sql') { // 前の工程の SQL が、本当に動くかを先に確かめる。
        const database = createDatabase(engine);
        const setup = text(made.cases[0].setup ?? '');
        try { if (setup.trim() && database.execute(setup).code !== 'OK') return fail('BROKEN_ARTIFACT', item.needs.at(-1)); } finally { database.close(); }
      }
      const meta = { id: taskId(project, seed, step), project, seed: String(seed), title: `${definition.title}: ${item.title}`, topic: item.title, role: item.role ?? null, reviewer: item.reviewer ?? 'npc:lead', approved: item.approved, fidelity: FIDELITY };
      const job = item.kind === 'sql' ? sqlJob({ ...meta, reviewer: 'npc:senior-dbe' }, made) : (item.kind === 'records' ? recordsJob : workspaceJob)(meta, made);
      return { code: 'OK', data: { kind: item.kind, ...job } };
    } catch { return fail('BROKEN_ARTIFACT', item.needs.at(-1)); }
  }

  const adapterFor = job => job.kind === 'records' ? createRecordsAdapter(job) : createWorkspaceAdapter(job.task, job.cases, { system });

  // 評価して、合格なら次の工程に渡す成果物を作る。submission は、SQL の文字列か、アダプターの保存データ。
  function deliver(project, step, artifacts, submission, seed = 1) {
    const opened = open(project, step, artifacts, seed);
    if (opened.code !== 'OK') return opened;
    const { data: job } = opened;
    const [, item] = find(project, step);
    let report;
    let data;
    if (job.kind === 'sql') {
      if (typeof submission !== 'string' || submission.length > MAX_ARTIFACT / 4) return fail('INVALID_ARGUMENT', 'submission');
      const { status, results } = evaluateSql({ cases: job.cases, submission, engine, extension });
      report = { passed: status === 'passed', comments: [...new Set(results.filter(one => !one.passed).map(one => one.feedback))] };
      data = { sql: submission };
    } else {
      const adapter = adapterFor(job);
      if (!adapter.valid(submission)) return fail('INVALID_SAVE');
      const { passed, comments } = adapter.evaluate(submission);
      report = { passed, comments };
      data = job.kind === 'records' ? { record: JSON.parse(submission) } : { files: Object.fromEntries((item.collect ?? []).map(path => [path, adapter.readFile(submission, path).data?.text ?? null])) };
    }
    const artifact = report.passed ? { id: item.gives, taskId: job.task.id, role: item.role ?? null, title: item.title, producer: 'player', data: JSON.stringify({ projectId: project, ...data }) } : null;
    if (artifact && artifact.data.length > MAX_ARTIFACT) return fail('LIMIT_EXCEEDED');
    return { code: 'OK', data: { report, artifact } };
  }

  return {
    list: () => definitions.map(({ key, title, summary, steps, links }) => ({ key, title, summary, links, steps: steps.map(item => ({ key: item.key, title: item.title, kind: item.kind, needs: item.needs, gives: item.gives })) })),
    npcArtifacts, open, adapterFor, deliver,
  };
}
