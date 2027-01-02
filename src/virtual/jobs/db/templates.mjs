// DB の業務テンプレート。generate(seed) が、教材と同じ形の業務と、その評価・模範解答を返す。
import { createRandom } from '../kit.mjs';
import { CHANGES } from './changes.mjs';
import { QUERIES } from './queries.mjs';
import { REPAIRS } from './repairs.mjs';

const lines = value => Array.isArray(value) ? value : value.split('\n');
const editor = starter => typeof starter === 'string' ? lines(starter) : Object.fromEntries(Object.entries(starter).map(([step, sql]) => [step, lines(sql)]));

export function sqlJob(meta, made) {
  const [speaker, name, talk] = made.talk;
  const { role = 'database-engineer', phase = 'work', reviewer = 'npc:senior-dbe', approved = '依頼の条件を満たし、ほかのデータでも正しく動きます。', simulated, ...rest } = meta;
  return {
    task: {
      // 正式な業務 ID ではない。採用と ID は Codex の判断に従う。
      ...rest, status: 'proposal', role, phase, prerequisites: [], instructions: made.brief,
      ...(made.sessions && { steps: made.sessions.map(step => ({ id: step, title: `処理 ${step}`, prompt: `処理 ${step} の取引です。` })) }),
      starter: { engine: 'sqlite', setup: lines(made.setup ?? made.cases[0].setup ?? ''), editor: editor(made.starter) },
      guidance: made.guidance, dialogue: [{ speaker, name, text: talk }],
      fidelity: simulated ? { level: 'simulated', notes: ['行ロックの順だけを調べる模擬です。本物の同時実行は動きません。'] } : { level: 'native', notes: ['SQLite で実際に動かします。'] },
      review: { reviewer, approved }, evaluator: { id: 'virtual.sql', extension: 'jobs', cases: meta.id },
    },
    cases: { taskId: meta.id, cases: made.cases },
    // 提出者には見せない。模範解答、別解、よくある誤り。
    solution: { answer: made.answer, others: made.others, mistakes: made.wrong },
  };
}

function generate(template, seed) {
  const r = createRandom(`${template.key}:${seed}`);
  const theme = r.pick(template.themes);
  return sqlJob({ id: `${template.key}@${seed}`, template: template.key, seed: String(seed), variant: template.themes.indexOf(theme), title: template.title, topic: template.topic, simulated: template.simulated }, template.build({ r, theme }));
}

export const DB_TEMPLATES = [...QUERIES, ...CHANGES, ...REPAIRS].sort((a, b) => a.key < b.key ? -1 : 1)
  .map(template => ({ key: template.key, kind: 'sql', title: template.title, topic: template.topic, variants: template.themes.length, generate: seed => generate(template, seed) }));
