// ゲーム基盤（src/core）との暫定アダプター。共通インターフェースが決まるまで、差はここで吸収する。
// 状態は snapshot() の JSON 文字列だけで持つので、そのままゲームの保存データに入れられる。
import { createRuntime } from './runtime.mjs';
import { evaluateSql, explainUnmet, text, workspaceScenario } from './training/evaluate.mjs';

// 端末を使う業務。command の戻り値は src/core の端末と同じ { code, data, state }。
export function createWorkspaceAdapter(task, cases, { network, system } = {}) {
  const runtime = createRuntime({ scenarios: [workspaceScenario(task, cases)], ...(network && { network }), ...(system && { system }) });

  // 1回ごとに復元して破棄する。runtime の中にセッションを残さない。
  function withSession(state, action) {
    const opened = state === null
      ? runtime.createSession(task.id, task.starter.scenarioVersion) : runtime.restore(state);
    if (opened.code !== 'OK') return { code: opened.code, data: null, state };
    const { sessionId } = opened.data;
    try {
      const { code, data, subject } = action(sessionId, opened.revision);
      return { code, data, state: code === 'OK' ? runtime.snapshot(sessionId).data : state, ...(subject && { subject }) };
    } finally {
      runtime.closeSession(sessionId);
    }
  }
  const change = name => (state, ...args) => withSession(state, (id, revision) => runtime[name](id, revision, ...args));

  return {
    create: () => withSession(null, () => ({ code: 'OK', data: null })).state,
    valid: state => typeof state === 'string' && withSession(state, () => ({ code: 'OK' })).code === 'OK',
    command: change('execute'),
    writeFile: change('writeFile'),
    removeFile: change('removeFile'),
    openPull: change('openPull'),
    requestReview: change('requestReview'),
    mergePull: change('mergePull'),
    submitReview: change('submitReview'),
    pullDiff: (state, number) => withSession(state, id => runtime.pullDiff(id, number)),
    inspect: state => withSession(state, id => runtime.inspect(id)).data,
    readFile: (state, path) => withSession(state, id => runtime.readFile(id, path)),
    evaluate(state) {
      const { code, data } = withSession(state, id => runtime.evaluate(id, task.id));
      if (code !== 'OK') return { passed: false, code, cases: [], hiddenFailures: 0, comments: [] };
      // all の条件は、満たしていない子の ID だけが返る。
      const met = ({ id, kind, conditions }) => kind === 'all' ? conditions.every(met) : !data.unmetConditionIds.includes(id);
      return {
        passed: data.status === 'passed', code: 'EVALUATED', hiddenFailures: 0,
        cases: cases.condition.conditions.map(condition => ({ id: condition.id, public: true, passed: met(condition) })),
        comments: explainUnmet(cases, data.unmetConditionIds),
      };
    },
  };
}

// SQL を提出する業務。publicOnly は、提出前の試し実行に使う。
// extension は、DBE-04 と DBE-11 の評価に要る training/evaluate-database.mjs の databaseExtension。
export function evaluateSqlTask(cases, submission, engine, publicOnly = false, extension = undefined) {
  const selected = publicOnly ? { ...cases, cases: cases.cases.filter(item => item.visible) } : cases;
  const { status, results } = evaluateSql({ cases: selected, submission, engine, extension });
  return {
    passed: status === 'passed', code: 'EVALUATED',
    cases: results.filter(item => item.visible).map(item => ({ id: item.caseId, public: true, passed: item.passed })),
    hiddenFailures: results.filter(item => !item.visible && !item.passed).length,
    comments: [...new Set(results.filter(item => !item.passed).map(item => item.feedback))],
  };
}

// 教材を、fixtures/foundation-pack.json の業務と同じ形にする。
export function toPackTask(task) {
  const { editor } = task.starter;
  return {
    id: task.id, title: task.title, role: task.role, phase: task.phase, prerequisites: task.prerequisites,
    instructions: text([...task.instructions, ...(task.steps ?? []).map(step => `${step.id}: ${step.prompt}`)]),
    starter: editor === undefined ? '' : Array.isArray(editor) ? text(editor)
      : JSON.stringify(Object.fromEntries(Object.entries(editor).map(([step, sql]) => [step, text(sql)])), null, 2),
    evaluator: task.evaluator.id,
    guidance: task.guidance.map((hint, i) => ({ mode: i === task.guidance.length - 1 ? 'independent' : 'pair', text: hint })),
    dialogue: task.dialogue.map((item, i) => ({ id: `talk-${i + 1}`, label: `${item.name}に聞く`, reply: item.text })),
  };
}
