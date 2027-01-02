// 継続業務の、変わる条件の定義。配列をそのまま書くと、範囲なのか選択肢なのかが分からないので、必ずこの2つで書く。
//   range(最小, 最大, 刻み)   両端を含む整数の範囲
//   oneOf(値, 値, …)          この中のどれか1つ
const whole = Number.isSafeInteger;
export function range(min, max, step = 1) {
  if (![min, max, step].every(whole) || step < 1 || min >= max || (max - min) % step) throw new Error(`範囲の書き方が違います: range(${min}, ${max}, ${step})`);
  return Object.freeze({ kind: 'range', min, max, step });
}
export function oneOf(...values) {
  if (!values.length || new Set(values).size !== values.length || values.some(value => !(typeof value === 'string' && value) && !whole(value)) || new Set(values.map(value => typeof value)).size !== 1) {
    throw new Error(`選択肢の書き方が違います: oneOf(${values.join(', ')})`);
  }
  return Object.freeze({ kind: 'oneOf', values: Object.freeze(values) });
}
export function checkParam(param, value) {
  if (param?.kind === 'range') return whole(value) && value >= param.min && value <= param.max && (value - param.min) % param.step === 0;
  if (param?.kind === 'oneOf') return param.values.includes(value);
  throw new Error('条件は range か oneOf で書きます');
}
// 乱数 r から、全部の条件の値を決める。
export function drawParams(params, r) {
  return Object.fromEntries(Object.entries(params).map(([name, param]) => {
    const value = param.kind === 'range' ? param.min + param.step * r.int(0, (param.max - param.min) / param.step) : r.pick(param.values);
    if (!checkParam(param, value)) throw new Error(`条件 ${name} の値が範囲の外です: ${value}`);
    return [name, value];
  }));
}
