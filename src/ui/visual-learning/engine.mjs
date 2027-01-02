// Task 6: 視覚教材 汎用ステートエンジン（純粋JS・ホストI/Oゼロ・隔離実行）
// 初期状態・操作対象・パラメーター・アニメーション・字幕・結果予測・自由実験・確認問題を管理する。
import { validateVisualLesson } from './schema.mjs';

function deepClone(obj) {
  return structuredClone(obj);
}

function applyPatch(baseState, patch) {
  if (!patch || typeof patch !== 'object') return baseState;
  const next = deepClone(baseState);
  for (const [k, v] of Object.entries(patch)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && next[k] && typeof next[k] === 'object' && !Array.isArray(next[k])) {
      next[k] = { ...next[k], ...v };
    } else {
      next[k] = deepClone(v);
    }
  }
  return next;
}

function evaluateExperimentState(lesson, baseState, params) {
  let state = deepClone(baseState);
  if (state.variables && typeof state.variables === 'object') {
    for (const [k, v] of Object.entries(params)) {
      if (Object.hasOwn(state.variables, k)) state.variables[k] = v;
    }
  }
  const notes = [];
  for (const rule of lesson.experimentRules || []) {
    const val = params[rule.paramKey];
    let match = false;
    if (rule.equals !== undefined) match = String(val) === String(rule.equals);
    else if (rule.gte !== undefined) match = Number(val) >= Number(rule.gte);
    else if (rule.lte !== undefined) match = Number(val) <= Number(rule.lte);
    if (match) {
      state = applyPatch(state, rule.statePatch);
      if (rule.outcomeNote) notes.push(rule.outcomeNote);
    }
  }
  return { state, notes };
}

export function createVisualLessonSession(rawLesson) {
  const check = validateVisualLesson(rawLesson);
  if (!check.valid) {
    throw new Error(`INVALID_VISUAL_LESSON: ${check.errors.join(' / ')}`);
  }
  const lesson = deepClone(rawLesson);
  const defaultParams = Object.fromEntries((lesson.parameters || []).map(p => [p.key, p.default]));

  let mode = 'guided'; // 'guided' | 'experiment'
  let stepIndex = 0;
  let speedMs = 1100;
  let params = { ...defaultParams };
  let selectedTargetId = lesson.interactiveTargets?.[0]?.id || null;
  let predictionChoice = null;
  let predictionRevealed = false;
  let checkAnswers = {}; // { [qId]: optionId }

  function computeState() {
    let cur = deepClone(lesson.initialState);
    if (mode === 'guided') {
      for (let i = 0; i <= stepIndex; i++) {
        cur = applyPatch(cur, lesson.steps[i]?.statePatch);
      }
      return { state: cur, notes: [] };
    }
    return evaluateExperimentState(lesson, cur, params);
  }

  function getSnapshot() {
    const { state, notes } = computeState();
    const step = lesson.steps[stepIndex] || lesson.steps[0];
    const target = (lesson.interactiveTargets || []).find(t => t.id === selectedTargetId) || null;
    const prediction = lesson.prediction
      ? {
          ...lesson.prediction,
          selectedOptionId: predictionChoice,
          revealed: predictionRevealed,
          isCorrect: predictionRevealed ? predictionChoice === lesson.prediction.correctOptionId : null,
        }
      : null;
    const checkStatus = (lesson.checkQuestions || []).map(q => ({
      ...q,
      selectedOptionId: checkAnswers[q.id] || null,
      isCorrect: checkAnswers[q.id] ? checkAnswers[q.id] === q.correctOptionId : null,
    }));

    return {
      lessonId: lesson.id,
      domain: lesson.domain,
      title: lesson.title,
      summary: lesson.summary,
      mode,
      stepIndex,
      stepCount: lesson.steps.length,
      currentStep: step,
      speedMs,
      params: { ...params },
      selectedTargetId,
      selectedTarget: target,
      visualState: state,
      experimentNotes: notes,
      prediction,
      checkStatus,
      allChecksCorrect: checkStatus.length > 0 && checkStatus.every(c => c.isCorrect === true),
    };
  }

  return {
    lesson,
    getSnapshot,
    setMode(nextMode) {
      if (nextMode === 'guided' || nextMode === 'experiment') mode = nextMode;
      return getSnapshot();
    },
    nextStep() {
      mode = 'guided';
      stepIndex = Math.min(lesson.steps.length - 1, stepIndex + 1);
      return getSnapshot();
    },
    prevStep() {
      mode = 'guided';
      stepIndex = Math.max(0, stepIndex - 1);
      return getSnapshot();
    },
    jumpStep(idx) {
      mode = 'guided';
      stepIndex = Math.max(0, Math.min(lesson.steps.length - 1, Number(idx) || 0));
      return getSnapshot();
    },
    setSpeedMs(ms) {
      speedMs = Math.max(350, Math.min(2500, Number(ms) || 1100));
      return getSnapshot();
    },
    setParam(key, value) {
      const spec = (lesson.parameters || []).find(p => p.key === key);
      if (!spec) return getSnapshot();
      mode = 'experiment';
      if (spec.type === 'number') params[key] = Number(value);
      else if (spec.type === 'boolean') params[key] = Boolean(value);
      else params[key] = String(value);
      return getSnapshot();
    },
    selectTarget(targetId) {
      selectedTargetId = targetId;
      return getSnapshot();
    },
    submitPrediction(optionId) {
      predictionChoice = optionId;
      predictionRevealed = true;
      return getSnapshot();
    },
    answerCheck(questionId, optionId) {
      checkAnswers[questionId] = optionId;
      return getSnapshot();
    },
    reset() {
      mode = 'guided';
      stepIndex = 0;
      params = { ...defaultParams };
      selectedTargetId = lesson.interactiveTargets?.[0]?.id || null;
      predictionChoice = null;
      predictionRevealed = false;
      checkAnswers = {};
      return getSnapshot();
    },
  };
}
