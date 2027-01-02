// 報告書を書く研修。中身は業務記録（business/records.mjs）の障害報告で、言い回しではなく、原因と根拠の選び方を調べる。
//   createLesson({ task, cases, kinds: { 'virtual.records': recordsKind } })
import { act, createRecords, reviewIncident, validRecords } from '../business/records.mjs';

export const problemText = ({ where, reason, expected, hint }) => `${where}: ${reason} あるべき状態は「${expected}」です。${hint}`;

// 誘導の done は (state) => 真偽値 ではなく、JSON で書ける { field, equals | includes | filled }。
const meets = (record, { field, equals, includes, filled }) => filled ? Boolean(record[field]) && record[field].length !== 0
  : includes ? includes.every(item => record[field].includes(item)) && record[field].length === includes.length : record[field] === equals;

export function recordsKind(task, cases) {
  const { practice, guided } = task.lesson;
  const operate = definition => async (saved, name, args) => {
    const [action] = args;
    if (name !== 'act' || typeof action !== 'object' || action === null) return { code: 'INVALID_ACTION', state: saved };
    const { code, subject, state } = act(JSON.parse(saved), { ...action, by: 'trainee', incident: definition.incidents[0].id }, definition);
    return { code, data: subject === undefined ? null : { subject }, state: JSON.stringify(state) };
  };
  const fresh = definition => JSON.stringify(createRecords(definition));
  const practise = operate(practice);
  const readable = (saved, definition) => { try { return validRecords(JSON.parse(saved), definition); } catch { return false; } };
  const conditions = guided.flatMap(step => [[step.id, step.done], ...(step.mistakes ?? []).map((item, i) => [`${step.id}:mistake-${i + 1}`, item.when])]);
  return {
    newPractice: () => fresh(practice), newWork: () => fresh(cases.definition), practise, work: operate(cases.definition),
    async demonstrate(saved, item) {
      const result = await practise(saved, 'act', [item.operate.args[0]]);
      if (result.code !== 'OK') throw new Error(`demo failed: ${result.code}`);
      return { state: result.state, line: null, output: '', shown: item.operate };
    },
    async met(saved, ids) {
      const record = Object.values(JSON.parse(saved).incidents)[0];
      return conditions.filter(([id, done]) => ids.includes(id) && [done].flat().every(item => meets(record, item))).map(([id]) => id);
    },
    async evaluate(saved) {
      const { passed, problems } = reviewIncident(JSON.parse(saved), cases.definition, cases.definition.incidents[0].id);
      return { passed, comments: problems.map(problemText) };
    },
    valid: state => readable(state.practice, practice) && readable(state.work, cases.definition),
  };
}
