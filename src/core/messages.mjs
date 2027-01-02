// 社内メール。届く文は、今の進行からそのつど作る。保存するものは増えない。
//   { id, from, subject, text, taskId?, kind: 'request' | 'change' | 'returned' | 'approved' }   新しいものが先
import { PEOPLE } from '../content/projects.mjs';
import { available, scopedTasks } from './game.mjs';

const firstLine = text => String(text).split('\n').find(line => line.trim()) ?? '';
export function messagesOf(state, pack) {
  const list = [];
  const add = (kind, from, subject, text, taskId) => list.push({ id: `${kind}:${taskId}:${list.length}`, kind, from, subject, text, taskId });
  const tasks = new Map(pack.tasks.map(task => [task.id, task]));
  for (const [id, attempt] of Object.entries(state.attempts)) {
    const task = tasks.get(id);
    if (!task) continue;
    const project = task.projectId && pack.projects.find(item => item.id === task.projectId);
    if (!project?.mail) add('request', PEOPLE.lead, `【依頼】${id} ${task.title}`, `${firstLine(task.instructions)}\n\n詳しい条件は「社内技術資料」の業務の説明にあります。`, id);
    for (const [from, subject, text, when] of project?.mail ?? []) {
      if (when === 'approved' && attempt.status !== 'approved') continue;
      add(when === 'started' ? 'change' : when ?? 'request', PEOPLE[from], subject, text, id);
    }
    if (attempt.status === 'revision' || (attempt.status === 'working' && attempt.report?.passed === false)) {
      add('returned', PEOPLE.lead, `【差し戻し】${id} ${task.title}`, [...new Set(attempt.report.comments ?? [])].join('\n') || '不合格の項目があります。「提出・レビュー」で確かめてください。', id);
    }
    if (attempt.status === 'approved') add('approved', PEOPLE.lead, `【承認】${id} ${task.title}`, pack.study?.get(id)?.approved ?? '確認しました。このまま進めてください。', id);
  }
  // まだ始めていない、次の依頼。
  const next = scopedTasks(state, pack).find(task => !state.attempts[task.id] && available(state, task, pack));
  if (next && !Object.values(state.attempts).some(attempt => attempt.status !== 'approved')) {
    const project = next.projectId && pack.projects.find(item => item.id === next.projectId);
    const first = project?.mail?.find(item => !item[3]);
    add('request', first ? PEOPLE[first[0]] : PEOPLE.lead, first ? first[1] : `【新しい依頼】${next.id} ${next.title}`, first ? first[2] : firstLine(next.instructions), next.id);
  }
  return list.reverse().slice(0, 30);
}
