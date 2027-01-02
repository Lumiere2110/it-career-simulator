// プロ到達後の継続業務。1件は { template, seed, branch } だけで決まり、いつでも同じ業務を作り直せる。
// 保存するのはこの3つと、ふつうの業務と同じ作業の記録だけ。点数、回数の記録、難しさの調整はない。
//   受けるときに、正解で解けること、最初の状態と、よくある誤りでは合格しないことを、実際に動かして確かめる。
//   だめな組み合わせなら、枝番（branch）を進めて作り直す。
import { DB_ORDERS } from '../content/continuous-db.mjs';
import { PG_TEMPLATES } from '../content/continuous-pg.mjs';
import { findTerm } from '../content/glossary.mjs';
import { generateNetworkJob, NETWORK_WORK_CATEGORIES, verifyNetworkJob } from '../network/generator.mjs';
import { NetworkSimulator } from '../network/simulator.mjs';
import { codeSize, evaluateCode } from '../programmer/code/run.mjs';
import { createCodeWorkspace } from '../programmer/code/workspace.mjs';
import { evaluateSqlTask } from '../virtual/adapter.mjs';
import { sealedEngine } from '../virtual/db/database.mjs';
import { DB_TEMPLATES } from '../virtual/jobs/db/templates.mjs';
import { createRandom } from '../virtual/jobs/kit.mjs';
import { createJobChecks } from '../virtual/jobs/sql-checks.mjs';
import { drawParams } from './continuous-params.mjs';
import { networkEntry, networkTask } from './network-career.mjs';
import { createSqlTask } from './sql-task.mjs';

export const MAX_ORDERS = 20;
const BRANCHES = 8;
const orderId = ({ template, seed }) => `${template}@${seed}`;
export const validOrder = order => Boolean(order) && typeof order === 'object' && Object.keys(order).length === 3 && typeof order.template === 'string' &&
  Number.isInteger(order.seed) && order.seed >= 1 && order.seed <= 99_999 && Number.isInteger(order.branch) && order.branch >= 0 && order.branch < BRANCHES;
const termPages = names => names.map(name => findTerm(name)).map(({ term, short }) => ({ kind: 'term', term, text: short }));
const hints = list => list.map((text, i) => ({ mode: i === list.length - 1 ? 'independent' : 'pair', text }));

function programmer(template) {
  const make = (order, id) => {
    const r = createRandom(`${template.id}:${order.seed}:${order.branch}`);
    const p = drawParams(template.params, r);
    const made = template.build(p, r);
    const cases = made.inputs.map(([name, open, input, feedback]) => ({ id: name, public: open, input, expected: made.model(structuredClone(input)), feedback, ...(made.extra && { extra: made.extra(structuredClone(input)) }) }));
    const spec = {
      id, title: template.title, entry: made.entry, file: made.file, repository: true, branch: `work/${template.id.toLowerCase()}-${order.seed}`,
      instructions: `${made.background}\n\n${made.entry}(input${made.tool ? made.tool === 'shop' ? ', api' : made.tool === 'records' ? ', file' : ', db' : ''}) の仕様\n${made.spec.map(line => '・' + line).join('\n')}`,
      starter: made.start ?? made.bad[p.bug][0], cases, hints: made.hints, tool: made.tool, observe: made.observe, limits: made.limits, maxSize: made.maxSize, keepInput: made.keepInput,
    };
    return { made, spec, p };
  };
  return {
    role: 'programmer',
    check(order) {
      const { made, spec } = make(order, 'check');
      const passes = source => evaluateCode(spec, source).passed;
      const problems = [];
      made.good.forEach((source, i) => { if (!passes(source)) problems.push(`正解 ${i + 1} が合格しない`); });
      for (const [name, [source]] of Object.entries(made.bad)) if (passes(source)) problems.push(`誤り ${name} が合格する`);
      if (passes(spec.starter)) problems.push('最初の状態で合格する');
      if (spec.maxSize && codeSize(spec.starter) <= spec.maxSize) problems.push('整理しなくても、量の目標を満たす');
      // 最初のコードの失敗が、公開テストか、提出後の指摘のどちらかで、必ず分かること。
      if (!evaluateCode(spec, spec.starter).comments.length) problems.push('最初の状態の指摘がない');
      return problems;
    },
    // 画面の確認とテストで使う答え。ゲームの画面には出さない。
    answers: order => { const { made } = make(order, 'answers'); return { right: made.good, wrong: Object.values(made.bad).map(([source]) => source) }; },
    build(order, id) {
      const { made, spec, p } = make(order, id);
      const app = createCodeWorkspace(spec);
      return {
        task: { instructions: spec.instructions, starter: '', evaluator: 'programmer.code', guidance: hints(spec.hints) },
        app, code: { spec, app }, background: made.background,
        approved: `確認したよ。今回の原因は、${made.bad[p.bug][1]}だったね。直し方も、残した履歴もよく分かる。`,
      };
    },
  };
}

function database(template, engine) {
  const sealed = sealedEngine(engine);
  const extension = createJobChecks(sealed);
  const make = order => {
    const key = createRandom(`${template.id}:${order.seed}`).pick(template.keys);
    return DB_TEMPLATES.find(item => item.key === key).generate(`${order.seed}-${order.branch}`);
  };
  const workOf = (order, job = make(order)) => createSqlTask({ title: `${template.title}（${job.task.title}）` }, job, engine, extension);
  return {
    role: 'database-engineer',
    check(order) {
      const job = make(order);
      const passes = answer => evaluateSqlTask(job.cases, answer, sealed, false, extension).passed;
      const problems = [];
      // 別解のうち、WITH RECURSIVE を使うものは、この環境では動かせないので確かめない。
      [job.solution.answer, ...job.solution.others.filter(answer => !/\bRECURSIVE\b/i.test(answer))].forEach((answer, i) => { if (!passes(answer)) problems.push(`正解 ${i + 1} が合格しない`); });
      job.solution.mistakes.forEach((answer, i) => { if (passes(answer)) problems.push(`誤り ${i + 1} が合格する`); });
      const work = workOf(order, job);
      if (work.evaluate(work.task.starter).passed) problems.push('最初の状態で合格する');
      return problems;
    },
    answers: order => { const { solution } = make(order); return { right: [solution.answer, ...solution.others], wrong: solution.mistakes }; },
    build(order) {
      const job = make(order);
      const work = workOf(order, job);
      return { task: { ...work.task, evaluator: 'virtual.sql' }, sql: work, background: job.task.dialogue[0].text, approved: job.task.review.approved };
    },
  };
}

function network({ faultType }) {
  const make = ({ seed, branch }) => generateNetworkJob({ seed: seed + branch * 100_000, faultType });
  return {
    role: 'network-engineer',
    check: order => verifyNetworkJob(make(order)).problems,
    answers(order) {
      const job = make(order);
      const after = apply => { const sim = new NetworkSimulator(job.initialTopology); apply(sim); return JSON.stringify(sim.exportConfig()); };
      return { right: [job.applySolution, job.applyAlternativeSolution].filter(Boolean).map(after), wrong: [job.applyInvalidAttempt].filter(Boolean).map(after) };
    },
    build(order) {
      const job = make(order);
      const { title: _, ...task } = networkTask(job);
      return { task, network: networkEntry(job), background: '利用者から、通信の問題について連絡が来ているよ。構成と症状を確かめて、原因を直してほしい。', approved: '疎通と、止めるべき通信の両方を確認したよ。元の構成も崩れていないね。' };
    },
  };
}

// 45 件の一覧と、業務を作る道具。
export function createContinuous(engine) {
  const list = [
    ...PG_TEMPLATES.map(item => ({ id: item.id, title: item.title, terms: item.terms, maker: programmer(item) })),
    ...DB_ORDERS.map(item => ({ id: item.id, title: item.title, terms: item.terms, maker: database(item, engine) })),
    ...NETWORK_WORK_CATEGORIES.map((item, i) => ({ id: `CONT-NE-${String(i + 1).padStart(2, '0')}`, title: item.title, terms: ['切り分け', '構成図'], maker: network(item) })),
  ];
  const templates = new Map(list.map(item => [item.id, item]));
  const made = new Map();
  return {
    templates: list.map(({ id, title, maker }) => ({ id, title, role: maker.role })),
    answers: order => templates.get(order.template).maker.answers(order),
    roleOf: id => templates.get(id)?.maker.role ?? null,
    check: order => templates.get(order.template).maker.check(order),
    // 受けられる業務を探す。{ template, seed, branch } か null。
    find(template, seed) {
      for (let branch = 0; branch < BRANCHES; branch += 1) {
        const order = { template, seed, branch };
        if (!templates.has(template) || !validOrder(order)) return null;
        if (!templates.get(template).maker.check(order).length) return order;
      }
      return null;
    },
    id: orderId,
    build(order) {
      const key = `${orderId(order)}:${order.branch}`;
      if (!made.has(key)) {
        const { title, terms, maker } = templates.get(order.template);
        const id = orderId(order);
        const { task, background, approved, ...rest } = maker.build(order, id);
        made.set(key, {
          ...rest, task: { title, dialogue: [], ...task, id, role: maker.role, phase: 'work', projectId: undefined, continuous: order.template, prerequisites: [] },
          study: { pages: [{ kind: 'background', text: background }, ...termPages(terms)], reflection: null, approved },
        });
        if (made.size > 3 * MAX_ORDERS) made.delete(made.keys().next().value);
      }
      return made.get(key);
    },
  };
}

// 受けた業務を、いつもの教材に足す。orders が同じ間は、同じものを返す。
const extended = new WeakMap();
export function withOrders(pack, orders) {
  if (!orders?.length || !pack.continuous) return pack;
  const key = JSON.stringify(orders);
  const last = extended.get(pack);
  if (last?.key === key) return last.pack;
  const items = orders.map(order => pack.continuous.build(order));
  const add = (map, name) => new Map([...map, ...items.filter(item => item[name]).map(item => [item.task.id, item[name]])]);
  const next = {
    ...pack, tasks: [...pack.tasks, ...items.map(item => item.task)], workspace: add(pack.workspace, 'app'), code: add(pack.code, 'code'), study: add(pack.study, 'study'),
    sqlWork: add(pack.sqlWork, 'sql'), networkJobs: add(pack.networkJobs, 'network'),
    sql: new Map([...pack.sql, ...items.filter(item => item.sql).map(item => [item.task.id, item.sql.evaluate])]),
  };
  extended.set(pack, { key, pack: next });
  return next;
}
