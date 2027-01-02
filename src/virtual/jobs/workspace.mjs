// 端末を使う業務（OS・運用と Git）のテンプレートの共通部分。
import { createRandom } from './kit.mjs';

const withIds = (condition, id) => ({ ...condition, id, ...(condition.conditions && { conditions: condition.conditions.map((child, i) => withIds(child, `${id}-${i + 1}`)) }) });
// 複数の条件を、1つの指摘にまとめる。
export const both = (...conditions) => ({ kind: 'any', conditions: [{ kind: 'all', conditions }] });
export const either = (...conditions) => ({ kind: 'any', conditions });
export const write = (path, text) => ({ write: path, text });

// template.build が返す checks は [id, 条件, 指摘] の並び。answer などは、端末の1行（文字列）か write などの操作の並び。
export function workspaceTemplate({ kind, role, reviewer, approved, fidelity }) {
  return template => ({
    key: template.key, kind, title: template.title, topic: template.topic, variants: template.themes.length,
    generate(seed) {
      const r = createRandom(`${template.key}:${seed}`);
      const theme = r.pick(template.themes);
      const made = template.build({ r, theme });
      const id = `${template.key}@${seed}`;
      const [speaker, name, talk] = made.talk;
      return {
        task: {
          // 正式な業務 ID ではない。採用と ID は Codex の判断に従う。
          id, template: template.key, seed: String(seed), variant: template.themes.indexOf(theme), status: 'proposal', role, phase: 'work', prerequisites: [],
          title: template.title, topic: template.topic, instructions: made.brief, starter: { scenarioVersion: 1, workspace: made.workspace },
          guidance: made.guidance, dialogue: [{ speaker, name, text: talk }], fidelity, review: { reviewer, approved }, evaluator: { id: 'virtual.workspace', cases: id },
        },
        cases: {
          taskId: id, condition: { id: 'done', kind: 'all', conditions: made.checks.map(([key, condition]) => withIds(condition, key)) },
          feedback: Object.fromEntries(made.checks.map(([key, , comment]) => [key, comment])), ...(made.review && { review: made.review }),
        },
        solution: { answer: made.answer, others: made.others, mistakes: made.wrong },
      };
    },
  });
}

// 模範解答などの1手を、アダプターの操作にする。
export const operationOf = step => typeof step === 'string' ? ['command', [step]] : step.write !== undefined ? ['writeFile', [step.write, step.text]]
  : step.pull ? ['openPull', [step.pull]] : step.request !== undefined ? ['requestReview', [step.request]] : step.merge !== undefined ? ['mergePull', [step.merge]] : ['submitReview', step.review];
