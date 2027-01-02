// 端末を使う業務（OS・運用と Git）のテンプレートの共通部分。
import { createRandom } from './kit.mjs';

const withIds = (condition, id) => ({ ...condition, id, ...(condition.conditions && { conditions: condition.conditions.map((child, i) => withIds(child, `${id}-${i + 1}`)) }) });
// 複数の条件を、1つの指摘にまとめる。
export const both = (...conditions) => ({ kind: 'any', conditions: [{ kind: 'all', conditions }] });
export const either = (...conditions) => ({ kind: 'any', conditions });
export const write = (path, text) => ({ write: path, text });

// made の checks は [id, 条件, 指摘] の並び。answer などは、端末の1行（文字列）か write などの操作の並び。
export function workspaceJob(meta, made) {
  const [speaker, name, talk] = made.talk;
  const { role, phase = 'work', fidelity, reviewer, approved, ...rest } = meta;
  return {
    task: {
      // 正式な業務 ID ではない。採用と ID は Codex の判断に従う。
      ...rest, status: 'proposal', role, phase, prerequisites: [], instructions: made.brief, starter: { scenarioVersion: 1, workspace: made.workspace },
      guidance: made.guidance, dialogue: [{ speaker, name, text: talk }], fidelity, review: { reviewer, approved }, evaluator: { id: 'virtual.workspace', cases: meta.id },
    },
    cases: {
      taskId: meta.id, condition: { id: 'done', kind: 'all', conditions: made.checks.map(([key, condition]) => withIds(condition, key)) },
      feedback: Object.fromEntries(made.checks.map(([key, , comment]) => [key, comment])), ...(made.review && { review: made.review }),
    },
    // 提出者には見せない。
    solution: { answer: made.answer, others: made.others, mistakes: made.wrong },
  };
}

export function workspaceTemplate({ kind, role, reviewer, approved, fidelity }) {
  return template => ({
    key: template.key, kind, title: template.title, topic: template.topic, variants: template.themes.length,
    generate(seed) {
      const r = createRandom(`${template.key}:${seed}`);
      const theme = r.pick(template.themes);
      const meta = { id: `${template.key}@${seed}`, template: template.key, seed: String(seed), variant: template.themes.indexOf(theme), title: template.title, topic: template.topic };
      return workspaceJob({ ...meta, role, fidelity, reviewer, approved }, template.build({ r, theme }));
    },
  });
}

// 模範解答などの1手を、アダプターの操作にする。
export const operationOf = step => typeof step === 'string' ? ['command', [step]] : step.write !== undefined ? ['writeFile', [step.write, step.text]]
  : step.pull ? ['openPull', [step.pull]] : step.request !== undefined ? ['requestReview', [step.request]] : step.merge !== undefined ? ['mergePull', [step.merge]] : ['submitReview', step.review];
