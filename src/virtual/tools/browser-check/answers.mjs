// 画面の確認で入力する答え。ゲームは配信しない。
import { codePath } from '../../../programmer/code/workspace.mjs';
import { buildCatalog } from '../../../../test/support/catalog.mjs';
import { ANSWERS } from '../../../../test/support/code-answers.mjs';
import { PROJECT_CODE, PROJECT_SQL } from '../../../../test/support/project-answers.mjs';
import { solutions } from '../../../../test/support/network-answers.mjs';
import { submissions } from '../../../../test/virtual/support/submissions.mjs';
import { STUDY as COMMON } from '../../../content/study.mjs';
import { withOrders } from '../../../core/continuous.mjs';
import { STUDY_DB } from '../../../content/study-db.mjs';

const STUDY = { ...COMMON, ...STUDY_DB };

// 画面で受ける継続業務。職種ごとに3件、番号は決めておく。
export const ORDERS = ['CONT-PG-03', 'CONT-PG-09', 'CONT-PG-13', 'CONT-DBE-06', 'CONT-DBE-07', 'CONT-DBE-13', 'CONT-NE-05', 'CONT-NE-09', 'CONT-NE-15'];
export const SEED = 37;

export async function answers() {
  const pack = (await buildCatalog()).practical;
  const orders = ORDERS.map(template => pack.continuous.find(template, SEED));
  const { forms, code, sqlWork } = withOrders(pack, orders);
  const taken = Object.fromEntries(orders.map(order => [pack.continuous.id(order), pack.continuous.answers(order)]));
  const network = { ...solutions, ...Object.fromEntries(Object.entries(taken).filter(([id]) => id.startsWith('CONT-NE')).map(([id, { right }]) => [id, right[0]])) };
  const guided = {
    'CT-03': [{ code: 'function add(input) { return input.a + input.b; }' }, { code: "function judge(input) { return input.score >= 80 ? '合格' : 'もう一度'; }" }],
    'CT-04': [{ code: 'function sum(input) { let total = 0; for (const price of input.items) { total += price; } return total; }' }, { code: 'function byLength(input) { return input.names.sort((a, b) => a.length - b.length); }' }],
    'CT-09': [{ code: 'function soldOut(input) { return input.items.filter(item => item.stock === 0).map(item => item.name); }' }],
    'PG-S01': [{ code: 'function withShipping(input) { return input.total >= 3000 ? input.total : input.total + 400; }' }],
  };
  const lines = { 'CT-05': ['ping 192.168.2.10', null, 'nslookup portal.train.local'], 'CT-07': ['tcp-check 10.77.2.10 5432'] };
  for (const [id, lesson] of Object.entries(STUDY)) {
    if (lesson.guided) guided[id] = lesson.guided.map((step, i) => step.expect ? { sql: step.expect } : step.options
      ? { right: step.options.find(item => item[1])[0], wrong: step.options.find(item => !item[1])[0] } : { line: lines[id][i] });
  }
  return {
    guided, network, titles: Object.fromEntries(pack.continuous.templates.map(({ id, title }) => [id, title])),
    sql: Object.fromEntries([...sqlWork].map(([id, { steps }]) => {
      if (PROJECT_SQL[id]) submissions[id] = PROJECT_SQL[id];
      if (taken[id]) submissions[id] = { right: { a: taken[id].right }, wrong: { a: taken[id].wrong } };
      const [right, wrong] = [submissions[id].right, submissions[id].wrong].map(list => { const first = Object.values(list)[0]; return Array.isArray(first) ? first[0] : first; });
      return [id, { right, wrong, titles: Object.fromEntries((steps ?? []).map(step => [step.id, step.title])) }];
    })),
    forms: Object.fromEntries([...forms].map(([id, form]) => {
      const list = (field, wanted) => field.options.map(([value]) => [field.id, value, wanted.includes(value)]).sort((a, b) => a[2] - b[2]).filter(item => field.type === 'many' || item[2]);
      const right = form.fields.flatMap(field => list(field, field.type === 'many' ? field.need : field.right.slice(0, 1)));
      const [first, ...rest] = form.fields;
      const bad = first.type === 'one' ? list(first, [first.options.find(([value]) => !first.right.includes(value))[0]]) : list(first, first.need.slice(1));
      return [id, { right, wrong: [...bad, ...rest.flatMap(field => list(field, field.type === 'many' ? field.need : field.right.slice(0, 1)))] }];
    })),
    code: Object.fromEntries([...code].map(([id, { spec }]) => [id, {
      path: codePath(spec), right: { ...ANSWERS, ...PROJECT_CODE, ...taken }[id].right[0].trimEnd() + '\n', wrong: { ...ANSWERS, ...PROJECT_CODE, ...taken }[id].wrong.find(source => source !== spec.starter).trimEnd() + '\n', git: Boolean(spec.repository), conflict: Boolean(spec.conflict), mutants: Boolean(spec.mutants),
    }])),
  };
}
