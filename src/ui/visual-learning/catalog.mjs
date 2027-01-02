import { validateVisualLesson } from './schema.mjs';

function safeSnapshot(root) {
  const pending = [root];
  let count = 0;
  while (pending.length) {
    const value = pending.pop();
    if (++count > 12000) return false;
    if (value && typeof value === 'object') {
      for (const [key, item] of Object.entries(value)) {
        if (['__proto__', 'constructor', 'prototype'].includes(key)) return false;
        pending.push(item);
      }
    }
  }
  return true;
}

export async function loadVisualCatalog(request = fetch) {
  const base = '/assets/ui/visual-lessons/';
  const read = async name => {
    const response = await request(base + name);
    if (!response.ok) throw new Error('教材を読み込めません');
    const text = await response.text();
    if (text.length > 200_000) throw new Error('教材サイズ上限');
    return JSON.parse(text);
  };
  try {
    const list = await read('index.json');
    if (list?.schemaVersion !== 1 || !Array.isArray(list.lessons) || list.lessons.length > 24) return [];
    const results = await Promise.allSettled([...new Set(list.lessons)].map(async name => {
      if (typeof name !== 'string' || !/^[a-z0-9-]{1,80}\.json$/.test(name)) throw new Error('教材名が不正');
      const lesson = await read(name);
      if (!safeSnapshot(lesson) || !validateVisualLesson(lesson).valid || !usableShapes(lesson)) {
        throw new Error('教材形式が不正');
      }
      if ((lesson.parameters ?? []).some(item => ['__proto__', 'constructor', 'prototype'].includes(item?.key))) {
        throw new Error('操作対象が不正');
      }
      return lesson;
    }));
    const ids = new Set();
    return results.flatMap(item => {
      if (item.status !== 'fulfilled' || ids.has(item.value.id)) return [];
      ids.add(item.value.id);
      return [item.value];
    });
  } catch {
    return [];
  }
}

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const records = value => value === undefined || (Array.isArray(value) && value.every(isRecord));

function usableShapes(lesson) {
  if (![lesson.parameters, lesson.interactiveTargets, lesson.experimentRules].every(records)) return false;
  const states = [lesson.initialState, ...lesson.steps.map(step => step.statePatch),
    ...(lesson.experimentRules ?? []).map(rule => rule.statePatch)];
  if (!states.every(state => state === undefined ||
    (isRecord(state) && [state.nodes, state.edges, state.rows].every(records)))) return false;
  if ((lesson.parameters ?? []).some(item => item.type === 'select' && !Array.isArray(item.options))) return false;
  return (lesson.checkQuestions ?? []).every(item => records(item.options)) &&
    (!lesson.prediction || records(lesson.prediction.options));
}
