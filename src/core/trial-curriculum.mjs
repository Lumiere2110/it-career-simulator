import { evaluateDbePlan, planFields, previewDbePlan } from './dbe-plans.mjs';

const commonIds = Array.from({ length: 10 }, (_, index) => 'CT-' + String(index + 1).padStart(2, '0'));
const primaryRoles = ['programmer', 'network-engineer', 'database-engineer'];

export function addTrialCurriculum(pack, material, followupEngine) {
  const { cases, databasePreview, sql } = pack;
  const expandedCases = { ...cases };
  const tasks = material.map(({ cases: examples, ...task }) => {
    expandedCases[task.id] = examples;
    return task.phase === 'specialty' ? { ...task, tracks: ['career'] } : task;
  });
  const catalog = [...pack.tasks, ...tasks].map(task => {
    if (commonIds.includes(task.id)) {
      const previous = commonIds[commonIds.indexOf(task.id) - 1];
      const legacyTask = task.id === 'CT-05' || task.id === 'CT-07';
      return {
        ...task, tracks: legacyTask ? ['career', 'integrated', 'legacy'] : task.allowedOperations
          ? ['career'] : ['career', 'integrated'],
        careerPrerequisites: previous ? [previous] : [],
      };
    }
    if (task.id === 'TR-DEMO' || task.id.startsWith('TR-NET-')) return { ...task, tracks: ['legacy', 'integrated'] };
    if (/^PG-\d\d$/.test(task.id)) {
      const number = Number(task.id.slice(3));
      return { ...task, careerPrerequisites: number > 1 ? ['PG-' + String(number - 1).padStart(2, '0')] : [] };
    }
    return task;
  });
  // Project tasks publish typed rehearsal artifacts alongside the established NPC contracts.
  const projects = pack.projects.map((project, index) => {
    const planId = ['DBE-01', 'DBE-05', 'DBE-07'][index];
    const expected = { api: project.id + '-API', database: project.id + '-DB', network: project.id + '-NET' };
    const pgId = project.id + '-PG';
    const dbId = project.id + '-DB';
    const shared = { projectId: project.id, phase: 'work', guidance: [], dialogue: [] };
    const pg = {
      ...shared, id: pgId, role: 'programmer', title: project.title + '・API 引き継ぎ',
      instructions: '受領した資料を確認し、API・DB・ネットワークの契約を別々の項目で引き継ぎます。',
      starter: '{"kind":"career-rule","operation":""}', evaluator: 'career-rule',
      allowedOperations: ['release-handoff'], prerequisites: ['PG-15'],
    };
    expandedCases[pgId] = [{ id: 'handoff', public: true, input: expected, expected }];
    const db = {
      ...shared, id: dbId, role: 'database-engineer', title: project.title + '・DB 引き継ぎ',
      instructions: '受領した資料を確認し、既存の ' + planId + ' の評価ケースで動作を再検証して引き継ぎます。',
      starter: '{}', evaluator: 'virtual.sql', planId, prerequisites: ['DBE-15'],
    };
    if (!planFields(planId).length) throw new Error('Project plan is missing');
    sql.set(dbId, sql.get(planId));
    databasePreview.set(dbId, databasePreview.get(planId));
    catalog.push(pg, db);
    return { ...project, deliverables: [...project.deliverables,
      ...[pg, db].map(task => ({
        id: task.id + '-handoff', taskId: task.id, role: task.role, title: task.title,
        data: JSON.stringify({ projectId: project.id, contract: expected, rehearsed: true }),
      })),
    ] };
  });
  for (const seed of [301, 509, 812]) {
    const pgId = 'PG-NEXT-' + seed;
    const dbId = 'DBE-NEXT-' + seed;
    const prices = [seed % 41 + 20, seed % 17 + 5, seed % 31 + 10];
    const quantities = [seed % 4 + 1, seed % 6 + 2, seed % 5 + 1];
    const items = prices.map((price, index) => ({ price, quantity: quantities[index] }));
    const expected = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
    catalog.push({
      id: pgId, role: 'programmer', phase: 'work', title: '継続業務・明細再集計 ' + seed,
      prerequisites: ['PG-15'], instructions: 'データの数量×単価を合計する規則を選びます。',
      starter: '{"kind":"career-rule","operation":""}', evaluator: 'career-rule',
      allowedOperations: ['sum-lines'], guidance: [], dialogue: [],
    });
    expandedCases[pgId] = [{ id: 'sample', public: true, input: { items }, expected },
      { id: 'empty', public: false, input: { items: [] }, expected: 0 }];
    const setup = [
      'CREATE TABLE orders (order_id INTEGER PRIMARY KEY, ordered_on TEXT, status TEXT);',
      'CREATE TABLE order_items (order_id INTEGER, quantity INTEGER, unit_price INTEGER);',
      "INSERT INTO orders VALUES (1,'2027-01-01','paid'),(2,'2027-01-02','paid'),(3,'2027-01-03','cancelled');",
      'INSERT INTO order_items VALUES ' + items.map(({ price, quantity }) => '(1,' + quantity + ',' + price + ')').join(',') + ',(3,4,900);',
    ];
    const db = {
      id: dbId, role: 'database-engineer', phase: 'work', title: '継続業務・月次締め ' + seed,
      prerequisites: ['DBE-15'], instructions: '取消を除外し、明細のない注文も含めて月次集計します。',
      starter: '{}', evaluator: 'virtual.sql', planId: 'DBE-01', guidance: [], dialogue: [],
    };
    const casesForSeed = { cases: [{ id: 'month-end', visible: true, setup, checks: [{
      type: 'result', columns: ['month', 'order_count', 'total_sales'], rows: [['2027-01', 2, expected]],
      feedback: '明細の重複、取消と明細なしの注文を確認してください。',
    }, { type: 'unchanged', feedback: '元データを変更しないでください。' }] }] };
    sql.set(dbId, (text, publicOnly) => evaluateDbePlan('DBE-01', casesForSeed, text, followupEngine, publicOnly));
    databasePreview.set(dbId, text => previewDbePlan({ id: 'DBE-01', starter: { setup } }, text, followupEngine));
    catalog.push(db);
  }
  return { ...pack, version: 8, roles: pack.roles.filter(role => primaryRoles.includes(role.id)),
    previousRoles: pack.roles, tasks: catalog, cases: expandedCases, projects };
}

export function addProgrammerRevision(pack, records) {
  const replacements = new Map(records.map(record => [record.id, record]));
  const cases = { ...pack.cases };
  const tasks = pack.tasks.map(task => {
    const replacement = replacements.get(task.id);
    if (!replacement || task.role !== 'programmer') return task;
    const { cases: examples, ...lesson } = replacement;
    cases[task.id] = examples;
    return { ...task, ...lesson };
  });
  return { ...pack, programmerRevision: { ...pack, tasks, cases } };
}
