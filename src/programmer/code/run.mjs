// 書いたコードを、業務のケースで確かめる。答えの文字ではなく、動かした結果だけを見る。
import { hostTool, load, show, toGuest, toHost } from './interpreter.mjs';
import { CodeError, parse } from './parser.mjs';
import { TOOLS } from './tools.mjs';

export function equal(left, right) {
  if (Object.is(left, right) || left === right) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object' || Array.isArray(left) !== Array.isArray(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every(key => Object.hasOwn(right, key) && equal(left[key], right[key]));
}
const brief = value => { const text = show(toGuest(value), 1); return text.length > 300 ? text.slice(0, 300) + '…' : text; };
export const describeError = ({ name, message, line, hint }) => `${line ? `${line} 行目: ` : ''}${message}${hint ? ` ${hint}` : ''}（${name}）`;

// 1件を動かす。{ passed, actual, error, logs, steps, feedback }
export function runCase(spec, source, item, options = {}) {
  const program = load(source, { ...spec.limits, ...options });
  const input = structuredClone(item.input);
  const tool = spec.tool && TOOLS[spec.tool](input);
  const given = toGuest(input);
  const result = program.call(spec.entry, given, ...(tool ? [hostTool(tool.members)] : []));
  const base = { id: item.id, public: item.public !== false, input: brief(item.input), expected: brief(item.expected), logs: result.logs, steps: result.steps, trace: result.trace };
  if (result.code !== 'OK') return { ...base, passed: false, error: result.error, actual: null, feedback: null };
  const observed = tool?.observe();
  const right = equal(result.value, item.expected);
  const changed = spec.keepInput && !equal(toHost(given), item.input);
  const problem = changed ? '渡された元のデータまで変わっています。写しを作ってから変えてください。' : !right ? item.feedback ?? null : observed && spec.observe?.(observed, item) || null;
  return { ...base, passed: right && !problem, actual: brief(result.value), right, observed, feedback: problem };
}

// 自分で書いたテストを、正しい実装と、わざと壊した実装で確かめる（PG-03）。
function checkTests(spec, source) {
  const result = load(source, spec.limits).call(spec.entry);
  const fail = (id, feedback, error = null) => [{ id, public: true, passed: false, feedback, error, logs: result.logs ?? [] }];
  if (result.code !== 'OK') return fail('tests', null, result.error);
  const tests = result.value;
  if (!Array.isArray(tests) || !tests.length || tests.length > 50 || tests.some(test => !test || typeof test !== 'object' || !Object.hasOwn(test, 'input') || !Object.hasOwn(test, 'expected'))) {
    return fail('tests', '1〜50 件のテストを、{ input: …, expected: … } の配列で返してください。');
  }
  const passes = implementation => tests.map(test => { const made = load(implementation).call(spec.target, toGuest(test.input)); return made.code === 'OK' && equal(made.value, test.expected); });
  const wrong = passes(spec.correct).indexOf(false);
  const results = [{ id: 'correct', public: true, passed: wrong < 0, logs: result.logs, feedback: wrong < 0 ? null : `${wrong + 1} 件目のテスト（入力 ${brief(tests[wrong].input)}）が、正しい実装でも失敗します。仕様から、期待する値を計算し直してください。` }];
  for (const { id, source: broken, feedback, visible } of spec.mutants) {
    results.push({ id, public: Boolean(visible), passed: wrong < 0 && passes(broken).includes(false), logs: [], feedback });
  }
  return results;
}

const size = node => Array.isArray(node) ? node.reduce((sum, item) => sum + size(item), 0) : node && typeof node === 'object' ? 1 + Object.values(node).reduce((sum, item) => sum + size(item), 0) : 0;
export const codeSize = source => size(parse(source).body);

// 業務の評価。返す形は、ほかの業務と同じ { passed, code, cases, hiddenFailures, comments }。
export function evaluateCode(spec, source, publicOnly = false) {
  let details;
  try { parse(source); } catch (error) {
    if (!(error instanceof CodeError)) throw error;
    return { passed: false, code: 'CODE_ERROR', cases: [], hiddenFailures: 0, comments: [describeError(error)], details: [] };
  }
  if (spec.mutants) details = checkTests(spec, source).filter(item => item.public || !publicOnly);
  else details = spec.cases.filter(item => item.public || !publicOnly).map(item => runCase(spec, source, item));
  if (spec.maxSize) {
    const now = codeSize(source);
    details.push({ id: 'size', public: true, passed: now <= spec.maxSize, logs: [], feedback: `動きは同じままで、コードの量を減らしてください（今 ${now}、目標 ${spec.maxSize} 以下）。同じ計算が、何度も書かれている所を探します。` });
  }
  const failed = details.filter(item => !item.passed);
  const comments = failed.map(item => {
    if (item.error) return item.public ? `ケース ${item.id}: ${describeError(item.error)}` : `非公開のケースで、途中で止まりました。${describeError(item.error)}`;
    const compared = item.public && item.actual !== undefined && !item.right ? `ケース ${item.id}: 期待 ${item.expected}、実際 ${item.actual}。` : '';
    return compared + (item.feedback ?? (item.public ? '' : '仕様の中に、まだ満たしていない条件があります。公開テストにない値も試してください。'));
  }).filter(Boolean);
  return {
    passed: !failed.length, code: 'EVALUATED', comments: [...new Set(comments)].slice(0, 8),
    cases: details.filter(item => item.public).map(({ id, passed }) => ({ id, passed })),
    hiddenFailures: failed.filter(item => !item.public).length, details,
  };
}
