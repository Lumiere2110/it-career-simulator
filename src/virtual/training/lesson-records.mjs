// 報告書を書く研修。中身は業務記録（business/records.mjs）の障害報告で、言い回しではなく、原因と根拠の選び方を調べる。
//   createLesson({ task, cases, kinds: { 'virtual.records': recordsKind } })
import { act, createRecords, reviewIncident, validRecords } from '../business/records.mjs';

export const problemText = ({ where, reason, expected, hint }) => `${where}: ${reason} あるべき状態は「${expected}」です。${hint}`;

// 断った理由に合わせて、次にすることを伝える。端末用の助言（advice.mjs）は、報告書には合わない。
function adviceOn(type, code, subject) {
  if (code === 'INVALID_ARGUMENT') return type === 'incident.cause' ? '原因を1つ選んで、そう言える記録を1つ以上付けよう。' : type === 'incident.resolve' ? '直したことと、直ったのをどう確かめたかの、両方を書こう。' : '空のままの欄があるよ。分かったことを短く書こう。';
  if (code !== 'REFUSED') return undefined;
  if (subject === 'cause') return 'まだ原因が決まっていないよ。先に、原因と根拠の記録を選ぼう。';
  if (['resolved', 'closed'].includes(subject) && type !== 'incident.close') return 'この報告は解決済みになっているよ。「再調査に戻す」を選ぶと、書いた内容を残したまま直せる。';
  if (type === 'incident.close') return subject === 'closed' ? 'この報告は、もう閉じているよ。' : '閉じる前に、直したことと復旧確認を書いて、解決にしよう。';
  if (type === 'incident.mitigate') return subject === 'mitigated' ? '暫定対応はもう書いてあるよ。書き直すときは「再調査に戻す」を選ぼう。' : '先に、記録から分かった事実を残そう。';
  return 'まだ調査の途中だから、戻す必要はないよ。';
}

// 誘導の done は (state) => 真偽値 ではなく、JSON で書ける { field, equals | includes | filled }。
const meets = (record, { field, equals, includes, filled }) => filled ? Boolean(record[field]) && record[field].length !== 0
  : includes ? includes.every(item => record[field].includes(item)) && record[field].length === includes.length : record[field] === equals;

export function recordsKind(task, cases) {
  const { practice, guided } = task.lesson;
  const operate = definition => async (saved, name, args) => {
    const [action] = args;
    if (name !== 'act' || typeof action !== 'object' || action === null) return { code: 'INVALID_ACTION', state: saved };
    const { code, subject, state } = act(JSON.parse(saved), { ...action, by: 'trainee', incident: definition.incidents[0].id }, definition);
    return { code, data: subject === undefined ? null : { subject }, state: JSON.stringify(state), advice: adviceOn(action.type, code, subject) };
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
    // 書いていない所だけを伝える。原因の選び方が正しいかは、提出するまで言わない。
    async check(saved) {
      const record = Object.values(JSON.parse(saved).incidents)[0];
      const items = [['findings', '記録から分かった事実'], ['temporary', '暫定対応'], ['cause', '原因'], ['evidence', '原因の根拠'], ['permanent', '恒久対応'], ['recovery', '復旧確認'], ['prevention', '再発防止']]
        .map(([id, label]) => ({ id, label, passed: Boolean(record[id]) && record[id].length !== 0 }));
      const left = items.filter(item => !item.passed);
      return { ready: !left.length, items, notes: [left.length ? `まだ書いていない所があるよ: ${left.map(item => item.label).join('、')}` : '全部の欄が埋まっているよ。事実と推測が混ざっていないか、読み直してから提出しよう。'] };
    },
    async evaluate(saved) {
      const { passed, problems } = reviewIncident(JSON.parse(saved), cases.definition, cases.definition.incidents[0].id);
      return { passed, comments: problems.map(problemText) };
    },
    valid: state => readable(state.practice, practice) && readable(state.work, cases.definition),
  };
}
