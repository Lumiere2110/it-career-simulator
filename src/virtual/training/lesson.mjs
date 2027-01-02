// 共通研修の進行。画面を持たず、操作を受けて次の状態とできごと（events）を返す。
//
//   実演 demo → 誘導 guided → 自主作業 solo → 提出 submitted → 合格 approved
//                                 ↑____________ 修正 revision ____|
//
// 実演と誘導は練習用の環境で行い、提出する作業とは分ける。状態は JSON で表せる値だけを持つ。
//
//   const lesson = createLesson({ task, cases, sql });   sql は sql-client.mjs の窓口（SQL の研修だけ）
//   仮想 Linux を使う研修は system（os/kernel.mjs の linux）、報告書の研修は kinds（lesson-records.mjs）も渡す。
//   let state = lesson.create();
//   const { code, state: next, events, data } = await lesson.act(state, { type: 'next' });
//
// 操作: next（実演を1つ進める）、skip（実演か誘導を飛ばす）、operate { name, args }（作業）、check（提出の前の動作確認）、hint、submit、review、restart。
// check は、SQL なら見本のデータで動かし、端末なら primer（primer.mjs）の確かめ方のうち、まだのものを伝える。提出の回数には入らない。
// できごと: say { speaker, text }、demo { line, output }、step_done { id }、stage { stage }。
import { createWorkspaceAdapter, evaluateSqlTask } from '../adapter.mjs';
import { adviceFor, adviceOnOutput } from './advice.mjs';
import { text } from './evaluate.mjs';

const OPERATIONS = ['command', 'writeFile', 'removeFile', 'openPull', 'requestReview', 'mergePull'];
const STAGES = ['demo', 'guided', 'solo', 'submitted', 'revision', 'approved'];
const MAX_SUBMISSIONS = 16;
const MAX_ANSWER = 64 * 1024;
const TRAINER = 'npc:trainer';

const withIds = (condition, id) => ({
  ...condition, id, ...(condition.conditions && { conditions: condition.conditions.map((child, i) => withIds(child, `${id}-${i + 1}`)) }),
});
const say = (line, speaker = TRAINER) => ({ type: 'say', speaker, text: line });

// 端末の研修
function workspaceKind(task, cases, network, system) {
  const { practice, guided } = task.lesson;
  const conditions = guided.flatMap(step => [
    withIds(step.done, step.id), ...(step.mistakes ?? []).map((item, i) => withIds(item.when, `${step.id}:mistake-${i + 1}`)),
  ]);
  const rehearsal = createWorkspaceAdapter({ id: task.id + '-practice', starter: { scenarioVersion: task.starter.scenarioVersion, workspace: practice } },
    { condition: { id: 'practice', kind: 'all', conditions }, feedback: {} }, { network, system });
  const real = createWorkspaceAdapter(task, cases, { network, system });
  const operate = adapter => async (saved, name, args) => {
    if (!OPERATIONS.includes(name)) return { code: 'INVALID_ACTION', state: saved };
    const result = adapter[name](saved, ...args);
    // 仮想 Linux では、失敗したコマンドも code は OK で、エラーの文が stderr に入る。
    const advice = result.code === 'OK' && name === 'command' ? adviceOnOutput(result.data ?? {}) : undefined;
    return advice ? { ...result, advice } : result;
  };
  return {
    newPractice: rehearsal.create, newWork: real.create, practise: operate(rehearsal), work: operate(real),
    async demonstrate(saved, item) {
      const { name, args } = item.operate ?? { name: 'command', args: [item.run] };
      const { code, data, state } = await operate(rehearsal)(saved, name, args);
      if (code !== 'OK') throw new Error(`demo failed: ${item.run ?? name} ${code}`);
      return { state, line: item.run ?? null, output: data?.stdout ?? '', shown: item.operate };
    },
    async met(saved, ids) {
      const { cases: done } = rehearsal.evaluate(saved);
      return ids.filter(id => done.some(item => item.id === id && item.passed));
    },
    evaluate: async saved => real.evaluate(saved),
    valid: state => rehearsal.valid(state.practice) && real.valid(state.work),
  };
}

// SQL の研修。練習の SQL は検索だけなので、毎回、初期データに対して実行する。
function sqlKind(task, cases, sql) {
  const { practice, guided } = task.lesson;
  const starter = JSON.stringify(Object.fromEntries(Object.entries(task.starter.editor).map(([step, lines]) => [step, text(lines)])));
  const run = async (setup, statement) => {
    const ready = await sql.reset(text(setup));
    return ready.code === 'OK' ? sql.execute(statement) : ready;
  };
  const operate = (setup, accept) => async (saved, name, args) => {
    const [step, statement] = args;
    if (name !== 'answer' || typeof statement !== 'string' || statement.length > MAX_ANSWER || !accept(step)) return { code: 'INVALID_ACTION', state: saved };
    const result = await run(setup, statement);
    // 誤りのある SQL も下書きとして残し、続きから直せるようにする。
    return { code: result.code, data: result, state: JSON.stringify({ ...JSON.parse(saved), [step]: statement }), kept: true };
  };
  const readable = saved => {
    try { const value = JSON.parse(saved); return typeof value === 'object' && value !== null && Object.values(value).every(item => typeof item === 'string'); } catch { return false; }
  };
  return {
    newPractice: () => '{}', newWork: () => starter,
    practise: operate(practice.setup, step => guided.some(item => item.id === step)),
    work: operate(task.starter.setup, step => Object.hasOwn(task.starter.editor, step)),
    async demonstrate(saved, item) {
      const result = await run(practice.setup, item.run);
      if (result.code !== 'OK') throw new Error('demo failed: ' + result.code);
      const { columns, rows } = result.results.at(-1);
      return { state: saved, line: item.run, output: { columns, rows } };
    },
    async met(saved, ids) {
      const answers = JSON.parse(saved);
      const done = [];
      for (const { id, expected } of guided.filter(step => ids.includes(step.id) && answers[step.id])) {
        const check = { taskId: task.id, cases: [{ id, visible: true, setup: practice.setup, checks: [{ type: 'unchanged', feedback: '' }, { type: 'result', ...expected, feedback: '' }] }] };
        if ((await sql.evaluate(check, answers[id])).report?.passed) done.push(id);
      }
      return done;
    },
    // 見本のデータだけで確かめる。ほかのデータで正しいかは言わない。
    async check(saved) {
      const { code, report } = await sql.evaluate(cases, JSON.parse(saved), true);
      if (!report) return { ready: false, items: [], notes: [adviceFor(code)] };
      return { ready: report.passed, items: report.cases.map(({ id, passed }) => ({ id, passed })), notes: report.passed ? ['見本のデータでは合っているよ。値が空のときや、境目の値でも正しいか、提出の前に考えてみよう。'] : report.comments };
    },
    async evaluate(saved) {
      const { code, report } = await sql.evaluate(cases, JSON.parse(saved));
      return report ?? { passed: false, code, comments: [adviceFor('TIME_LIMIT')] };
    },
    valid: state => readable(state.practice) && readable(state.work),
  };
}

// Node.js や、止める必要のない場面で使う、エンジンを直接呼ぶ窓口。
export const directSql = (engine, createDatabase) => {
  let database = createDatabase(engine);
  return {
    async reset(setup) { database.close(); database = createDatabase(engine); return { code: setup ? database.execute(setup).code : 'OK' }; },
    async execute(statement) { return database.execute(statement); },
    async evaluate(cases, submission, publicOnly) { return { code: 'OK', report: evaluateSqlTask(cases, submission, engine, publicOnly) }; },
  };
};

// 前回の提出と比べて、直った点・新しく出た点を伝える。初めての提出では何も言わない。
function progressOf(before, now) {
  if (!before) return [];
  const fixed = before.filter(item => !now.includes(item)).length;
  const fresh = now.filter(item => !before.includes(item)).length;
  if (!fixed && !fresh) return [say('前回の指摘が、まだそのまま残っているよ。どこを直したかを、もう一度確かめてみよう。')];
  return [say([fixed ? `前回の指摘のうち、${fixed}件は直っているね。` : '', fresh ? `前回はなかった指摘が、${fresh}件あるよ。直したときに、ほかの所へ影響していないかな。` : ''].join(''))];
}

export function createLesson({ task, cases, sql, network, system, kinds = {}, primer = null, confirmed = null }) {
  const { demo, guided } = task.lesson;
  const kind = kinds[task.evaluator.id] ? kinds[task.evaluator.id](task, cases) : task.evaluator.id === 'virtual.sql' ? sqlKind(task, cases, sql) : workspaceKind(task, cases, network, system);

  // 端末の確認項目。primer と confirmed（primer.mjs）を渡したときだけ使う。
  const checklist = primer?.checks?.length && confirmed ? primer.checks : null;
  const canCheck = Boolean(kind.check || checklist);
  async function check(state) {
    if (kind.check) return kind.check(state.work);
    const done = state.confirmed ?? [];
    const items = checklist.map(({ id, label, how }) => ({ id, label, how, passed: done.includes(id) }));
    const left = items.filter(item => !item.passed);
    return { ready: !left.length, items, notes: left.length ? [`${left[0].label}を、${left[0].how} で見てみよう。`] : ['ひととおり確かめたね。依頼の文と、見えた結果を1つずつ比べてから提出しよう。'] };
  }

  const introduce = stage => stage === 'guided' ? [{ type: 'stage', stage }, say('今度は一緒にやってみよう。'), say(guided[0].prompt)]
    : stage === 'solo' ? [{ type: 'stage', stage }, say('ここからは1人で進めてみて。困ったらヒントを聞いてね。')] : [{ type: 'stage', stage }];
  const enter = (state, stage) => ({ ...state, stage, step: 0, hints: 0, practice: stage === 'guided' ? kind.newPractice() : state.practice });

  async function practise(state, { name, args = [] }) {
    const step = guided[state.step];
    const result = await kind.practise(state.practice, name, args);
    if (result.code === 'INVALID_ACTION') return { code: result.code, state, events: [] };
    const next = { ...state, practice: result.state };
    if (result.code !== 'OK') return { code: result.code, state: result.kept ? next : state, events: [say(result.advice ?? adviceFor(result.code))], data: result.data ?? null };
    const ids = (step.mistakes ?? []).map((_, i) => `${step.id}:mistake-${i + 1}`);
    const met = await kind.met(next.practice, [step.id, ...ids]);
    const answer = { code: 'OK', data: result.data };
    if (!met.includes(step.id)) {
      // 教材が用意した指摘のほうが詳しいので、あればそちらだけを出す。
      const mistakes = ids.flatMap((id, i) => met.includes(id) ? [say(step.mistakes[i].say)] : []);
      return { ...answer, state: next, events: mistakes.length ? mistakes : result.advice ? [say(result.advice)] : [] };
    }
    const events = [{ type: 'step_done', id: step.id }, say(step.praise)];
    if (state.step + 1 < guided.length) {
      return { ...answer, state: { ...next, step: state.step + 1, hints: 0 }, events: [...events, say(guided[state.step + 1].prompt)] };
    }
    return { ...answer, state: enter(next, 'solo'), events: [...events, ...introduce('solo')] };
  }

  async function act(state, action) {
    const { stage } = state;
    const refuse = code => ({ code, state, events: [] });
    const working = stage === 'solo' || stage === 'revision';
    switch (action.type) {
      case 'next': {
        if (stage !== 'demo') return refuse('INVALID_TRANSITION');
        const item = demo[state.step];
        const shown = item.run || item.operate ? await kind.demonstrate(state.practice, item) : null;
        const events = [say(item.say), ...(shown ? [{ type: 'demo', line: shown.line, output: shown.output, ...(shown.shown && { operate: shown.shown }) }] : [])];
        const next = { ...state, step: state.step + 1, practice: shown?.state ?? state.practice };
        return next.step < demo.length ? { code: 'OK', state: next, events } : { code: 'OK', state: enter(next, 'guided'), events: [...events, ...introduce('guided')] };
      }
      case 'skip': {
        if (stage !== 'demo' && stage !== 'guided') return refuse('INVALID_TRANSITION');
        const to = stage === 'demo' ? 'guided' : 'solo';
        return { code: 'OK', state: enter(state, to), events: introduce(to) };
      }
      case 'operate': {
        if (stage === 'guided') return practise(state, action);
        if (!working) return refuse('INVALID_TRANSITION');
        const result = await kind.work(state.work, action.name, action.args ?? []);
        if (result.code === 'INVALID_ACTION') return refuse(result.code);
        const keep = result.code === 'OK' || result.kept;
        const next = keep ? { ...state, work: result.state, ...(checklist && result.code === 'OK' && { confirmed: confirmed(primer, state.confirmed ?? [], action) }) } : state;
        return { code: result.code, state: next, data: result.data ?? null, events: result.advice ? [say(result.advice)] : result.code === 'OK' ? [] : [say(adviceFor(result.code))] };
      }
      case 'check': {
        if (!working || !canCheck) return refuse('INVALID_TRANSITION');
        const data = await check(state);
        return { code: 'OK', state, data, events: data.notes.map(item => say(item)) };
      }
      case 'hint': {
        const hints = stage === 'guided' ? [guided[state.step].hint] : working ? task.guidance : [];
        if (!hints.length) return refuse('INVALID_TRANSITION');
        const index = Math.min(state.hints, hints.length - 1);
        return { code: 'OK', state: { ...state, hints: Math.min(state.hints + 1, hints.length) }, events: [say(hints[index])] };
      }
      case 'submit': {
        if (!working) return refuse('INVALID_TRANSITION');
        if (state.submissions >= MAX_SUBMISSIONS) return refuse('LIMIT_EXCEEDED');
        const { passed, comments } = await kind.evaluate(state.work);
        return { code: 'OK', state: { ...state, stage: 'submitted', submissions: state.submissions + 1, report: { passed, comments, ...(state.report && { before: state.report.comments }) } }, events: [{ type: 'stage', stage: 'submitted' }] };
      }
      case 'review': {
        if (stage !== 'submitted') return refuse('INVALID_TRANSITION');
        const to = state.report.passed ? 'approved' : 'revision';
        const comments = state.report.passed ? [task.review.approved] : state.report.comments;
        return { code: 'OK', state: { ...state, stage: to }, events: [...(state.report.passed ? [] : progressOf(state.report.before, comments)), ...comments.map(item => say(item, task.review.reviewer)), { type: 'stage', stage: to }] };
      }
      case 'restart':
        if (stage === 'guided') return { code: 'OK', state: enter(state, 'guided'), events: introduce('guided') };
        return working ? { code: 'OK', state: { ...state, work: kind.newWork(), ...(state.confirmed && { confirmed: [] }) }, events: [] } : refuse('INVALID_TRANSITION');
      default:
        return refuse('INVALID_ACTION');
    }
  }

  return {
    create: () => ({ version: 1, stage: 'demo', step: 0, hints: 0, submissions: 0, practice: kind.newPractice(), work: kind.newWork(), report: null }),
    act,
    // 画面に出す、今の段階の説明。
    view: ({ stage, step }) => ({
      stage, step: step + 1, steps: stage === 'demo' ? demo.length : stage === 'guided' ? guided.length : 0,
      prompt: stage === 'guided' ? guided[step].prompt : stage === 'demo' ? null : text(task.instructions),
      actions: { demo: ['next', 'skip'], guided: ['operate', 'hint', 'restart', 'skip'], solo: ['operate', ...(canCheck ? ['check'] : []), 'hint', 'restart', 'submit'], revision: ['operate', ...(canCheck ? ['check'] : []), 'hint', 'restart', 'submit'], submitted: ['review'], approved: [] }[stage],
    }),
    // 保存データから戻した状態の検査。
    valid(state) {
      const count = value => Number.isSafeInteger(value) && value >= 0;
      const limit = { demo: demo.length, guided: guided.length }[state?.stage] ?? 1;
      const reported = ['submitted', 'revision', 'approved'].includes(state?.stage);
      return state?.version === 1 && STAGES.includes(state.stage) && count(state.step) && state.step < limit && count(state.hints)
        && count(state.submissions) && state.submissions <= MAX_SUBMISSIONS
        && (reported ? typeof state.report?.passed === 'boolean' && Array.isArray(state.report.comments) && state.report.comments.every(item => typeof item === 'string')
          && (state.report.before === undefined || (Array.isArray(state.report.before) && state.report.before.every(item => typeof item === 'string'))) : true)
        && (state.confirmed === undefined || (Array.isArray(state.confirmed) && state.confirmed.every(id => checklist?.some(item => item.id === id))))
        && (state.stage !== 'approved' || state.report.passed) && kind.valid(state);
    },
  };
}
