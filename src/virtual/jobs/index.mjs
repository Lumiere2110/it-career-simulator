// 追加実務の一覧。68 種のテンプレートがあり、シードを変えると、数値・題材・データの違う業務になる。
//   const job = createJob('X-OS-07', 'seed-1');   // { task, cases, solution }
// 経験値やレベルによる難しさの調整はない。ID は暫定で、正式な業務 ID は Codex が決める。
import { DB_TEMPLATES } from './db/templates.mjs';
import { GIT_TEMPLATES } from './git/templates.mjs';
import { OS_TEMPLATES } from './os/templates.mjs';

export const JOB_TEMPLATES = [...DB_TEMPLATES, ...OS_TEMPLATES, ...GIT_TEMPLATES];
const byKey = new Map(JOB_TEMPLATES.map(template => [template.key, template]));

export const listJobs = () => JOB_TEMPLATES.map(({ key, kind, title, topic, variants }) => ({ key, kind, title, topic, variants }));

// シードは保存データに入れられるように、短い文字列か整数に限る。
export function createJob(key, seed = 1) {
  const template = byKey.get(key);
  if (!template || !/^[\w-]{1,32}$/.test(String(seed))) return null;
  return template.generate(seed);
}

// 追加実務そのものの版。シード 1 の業務を、固定の68件として使う。
export const standardJobs = () => JOB_TEMPLATES.map(template => template.generate(1));
