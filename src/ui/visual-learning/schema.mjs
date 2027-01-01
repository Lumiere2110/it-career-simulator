// Task 6: 視覚教材 共通基盤スキーマ（Geminiが外部JSONデータとして6分野の教材を追加可能）
// Codexの共通インターフェースは一切変更しない独立モジュール。

export const VISUAL_LESSON_SCHEMA_VERSION = 1;

export const VISUAL_DOMAINS = Object.freeze([
  { id: 'programming', label: 'プログラミング' },
  { id: 'algorithms', label: 'アルゴリズム' },
  { id: 'git', label: 'Git' },
  { id: 'os', label: 'OS' },
  { id: 'network', label: 'ネットワーク' },
  { id: 'database', label: 'データベース' },
]);

export const VISUAL_DOMAIN_IDS = Object.freeze(VISUAL_DOMAINS.map(d => d.id));

export function validateVisualLesson(raw) {
  const errors = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, errors: ['教材データはJSONオブジェクトである必要があります。'] };
  }
  if (raw.schemaVersion !== VISUAL_LESSON_SCHEMA_VERSION) {
    errors.push(`schemaVersion は ${VISUAL_LESSON_SCHEMA_VERSION} である必要があります。`);
  }
  if (!raw.id || typeof raw.id !== 'string') errors.push('id (string) が必須です。');
  if (!VISUAL_DOMAIN_IDS.includes(raw.domain)) {
    errors.push(`domain は ${VISUAL_DOMAIN_IDS.join(' / ')} のいずれかを指定してください。`);
  }
  if (!raw.title || typeof raw.title !== 'string') errors.push('title (string) が必須です。');
  if (!raw.initialState || typeof raw.initialState !== 'object') errors.push('initialState (object) が必須です。');
  if (!Array.isArray(raw.steps) || raw.steps.length === 0) errors.push('steps (1件以上の配列) が必須です。');
  else {
    raw.steps.forEach((st, idx) => {
      if (!st?.id || !st?.title || !st?.caption) {
        errors.push(`steps[${idx}] には id / title / caption が必須です。`);
      }
    });
  }
  if (raw.interactiveTargets && !Array.isArray(raw.interactiveTargets)) {
    errors.push('interactiveTargets は配列である必要があります。');
  }
  if (raw.parameters && !Array.isArray(raw.parameters)) {
    errors.push('parameters は配列である必要があります。');
  }
  if (raw.prediction) {
    if (!raw.prediction.prompt || !Array.isArray(raw.prediction.options) || !raw.prediction.correctOptionId) {
      errors.push('prediction には prompt / options / correctOptionId が必須です。');
    }
  }
  if (raw.checkQuestions) {
    if (!Array.isArray(raw.checkQuestions)) {
      errors.push('checkQuestions は配列である必要があります。');
    } else {
      raw.checkQuestions.forEach((q, idx) => {
        if (!q?.id || !q?.prompt || !Array.isArray(q?.options) || !q?.correctOptionId) {
          errors.push(`checkQuestions[${idx}] には id / prompt / options / correctOptionId が必須です。`);
        }
      });
    }
  }

  return { valid: errors.length === 0, errors };
}
