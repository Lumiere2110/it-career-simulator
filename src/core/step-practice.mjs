// 実演と、いっしょに練習する段階。練習の環境は提出する作業と別で、ここで何をしても課題は進まない。
// 形は src/core/ct-practice.mjs と同じ（create / view / act / options / stepId / valid）。frames は、実演の全場面を返す。
import { load, toGuest } from '../programmer/code/interpreter.mjs';
import { describeError, runCase } from '../programmer/code/run.mjs';

const say = text => ({ type: 'say', text });
const MAX_CODE = 32_768;
const count = value => Number.isInteger(value) && value >= 0;

function base(demo, guided, extra) {
  // 練習のない業務では、実演の次は自主作業。
  const enter = (wanted, stage = wanted === 'guided' && !guided.length ? 'solo' : wanted) => ({ version: 1, stage, step: 0, ...extra.enter?.(stage, 0) });
  const finish = state => state.step + 1 < guided.length ? { ...state, step: state.step + 1, ...extra.enter?.('guided', state.step + 1) } : enter('solo');
  return {
    create: () => enter('demo'),
    enter, finish, exercises: guided.length,
    view: ({ stage, step }) => ({ stage, step: step + 1, steps: { demo: demo.length, guided: guided.length }[stage] ?? 0, prompt: stage === 'guided' ? guided[step].prompt : null, kind: extra.kind }),
    valid: state => state?.version === 1 && ['demo', 'guided', 'solo'].includes(state.stage) && count(state.step)
      && state.step < ({ demo: demo.length, guided: guided.length }[state.stage] ?? 1) && Object.keys(state).every(key => ['version', 'stage', 'step', ...(extra.keys ?? [])].includes(key)) && (extra.valid?.(state) ?? true),
    options: state => state.stage === 'guided' ? guided[state.step].options?.map(([text]) => text) ?? [] : [],
    stepId: state => `g${state.step + 1}`,
    common(state, action) {
      const refuse = { code: 'INVALID_TRANSITION', state, events: [] };
      if (action.type === 'next' && state.stage === 'demo') return { code: 'OK', state: state.step + 1 < demo.length ? { ...state, step: state.step + 1 } : enter('guided'), events: [] };
      if (action.type === 'goto' && state.stage === 'demo' && count(action.step) && action.step < demo.length) return { code: 'OK', state: { ...state, step: action.step }, events: [] };
      if (action.type === 'skip' && state.stage !== 'solo') return { code: 'OK', state: enter(state.stage === 'demo' ? 'guided' : 'solo'), events: [] };
      if (action.type === 'replay') return { code: 'OK', state: enter('demo'), events: [] };
      if (action.type === 'restart' && state.stage === 'guided') return { code: 'OK', state: { ...state, ...extra.enter?.('guided', state.step) }, events: [] };
      if (action.type === 'hint' && state.stage === 'guided') return { code: 'OK', state, events: [say(guided[state.step].hint)] };
      return refuse;
    },
  };
}

// コードの研修。実演は、プログラムを1行ずつ本当に動かして見せる。
export function createCodePractice(lesson) {
  const { demo, guided } = lesson;
  const shown = load(demo.code, { trace: true }).call(demo.entry, toGuest(demo.input));
  const frames = shown.trace.map((item, i) => ({
    code: demo.code, line: item.line, text: demo.notes[item.line] ?? '', variables: (shown.trace[i + 1] ?? item).variables, // その行を動かした後の値
    logs: shown.logs.slice(0, shown.trace[i + 1]?.logs).map(log => log.text),
    result: i + 1 === shown.trace.length ? shown.text : null,
  }));
  const core = base(frames, guided, {
    kind: 'code', keys: ['code'], enter: (stage, step) => ({ code: stage === 'guided' ? guided[step].starter : undefined }),
    valid: state => state.stage === 'guided' ? typeof state.code === 'string' && state.code.length <= MAX_CODE : state.code === undefined,
  });
  const clean = state => { const { code, ...rest } = state; return code === undefined ? rest : state; };
  return {
    ...core, create: () => clean(core.create()), frames: async () => frames, source: { entry: demo.entry, input: demo.input },
    async act(state, action) {
      if (action.type !== 'code') { const result = core.common(state, action); return { ...result, state: clean(result.state) }; }
      if (state.stage !== 'guided' || typeof action.text !== 'string' || action.text.length > MAX_CODE) return { code: 'INVALID_ACTION', state, events: [] };
      const step = guided[state.step];
      const written = { ...state, code: action.text };
      if (action.run !== true) return { code: 'OK', state: written, events: [] };
      const results = step.cases.map(item => runCase(step, action.text, item));
      const passed = results.every(item => item.passed);
      const data = { results };
      if (passed) return { code: 'OK', state: clean(core.finish(written)), data, events: [say(step.praise ?? '全部のテストが通ったね。その調子。')] };
      const failed = results.find(item => !item.passed);
      return { code: 'OK', state: written, data, events: [say(failed.error ? describeError(failed.error) : `入力が ${failed.input} のとき、${failed.expected} になるはずが、${failed.actual} になったよ。`)] };
    },
  };
}

// 手順の研修。実演は { say, run?, set?, show? }。run は写しの環境で本当に動かす。
//   guided は { prompt, hint, options: [[文, 正しいか, 返事]] } か { prompt, hint, done: 正規表現, praise }（コマンドを打つ練習）。
//   env は { start, set(状態, 変更), command(状態, 行) }。なければ、文と選択だけの研修になる。
//   env.sql（DB の研修）があれば、guided に { prompt, hint, start, expect, … } も書ける。結果が expect と同じなら正解（env.check）。
export function createStepPractice({ demo, guided }, env = null) {
  const core = base(demo, guided, { kind: 'steps' });
  const prepared = demo.reduce((state, item) => item.set ? env.set(state, item.set) : state, env?.start);
  return {
    ...core,
    async frames() {
      let state = env?.start;
      return demo.map(item => {
        if (item.set) state = env.set(state, item.set);
        if (item.sql) { const { state: next, output } = env.sql(state, item.sql); state = next; return { text: item.say, command: null, sql: item.sql, output }; }
        const output = item.run ? env.command(state, item.run) : item.show ?? null;
        return { text: item.say, command: item.run ?? null, output };
      });
    },
    commands: state => state.stage === 'guided' && Boolean(guided[state.step].done),
    sqlStart: state => state.stage === 'guided' && guided[state.step].expect ? guided[state.step].start : null,
    async act(state, action) {
      if (action.type !== 'operate') return core.common(state, action);
      if (state.stage !== 'guided') return { code: 'INVALID_ACTION', state, events: [] };
      const step = guided[state.step];
      if (action.name === 'answer' && step.options) {
        const choice = step.options.find(([text]) => text === action.args[1]);
        if (!choice) return { code: 'INVALID_ACTION', state, events: [] };
        return { code: 'OK', state: choice[1] ? core.finish(state) : state, events: [say(choice[2])] };
      }
      if (action.name === 'command' && step.done && typeof action.args[0] === 'string') {
        const line = action.args[0].trim();
        const stdout = env.command(step.from === 'start' ? env.start : prepared, line);
        const done = step.done.test(line);
        return { code: 'OK', state: done ? core.finish(state) : state, data: { stdout }, events: [say(done ? step.praise : 'そのコマンドの結果はこうなるよ。今は、頼まれた確認もしてみよう。分からなければ「ヒント」を押してね。')] };
      }
      if (action.name === 'sql' && step.expect && typeof action.args[0] === 'string' && action.args[0].length <= MAX_CODE) {
        const { output, passed, message } = env.check(action.args[0], step);
        return { code: 'OK', state: passed ? core.finish(state) : state, data: { output }, events: [say(passed ? step.praise : message)] };
      }
      return { code: 'INVALID_ACTION', state, events: [] };
    },
  };
}
