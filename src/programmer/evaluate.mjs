import { runCareerRule } from './career-rules.mjs';

function executeRule(rule, input) {
  if (rule.kind === 'fee' && rule.rounding === 'floor' &&
    Number.isInteger(rule.ratePercent) && rule.ratePercent >= 0 && rule.ratePercent <= 100) {
    return Math.floor(input.amount * rule.ratePercent / 100);
  }
  if (rule.kind === 'search' && rule.match === 'contains' && rule.emptyQuery === 'bad_request') {
    const query = input.query.trim().toLowerCase();
    return query ? { status: 200, body: input.products.filter(item => item.name.toLowerCase().includes(query)) }
      : { status: 400, body: [] };
  }
  if (rule.kind === 'parameterized_lookup' && rule.statement === 'findUserByName' && rule.bind === 'input.name') {
    return input.users.filter(user => user.name === input.name);
  }
  if (rule.kind === 'orientation' && rule.confirm === true) return true;
  throw new Error('UNSUPPORTED_RULE');
}

function equalJson(left, right) {
  if (left === right) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object' ||
    Array.isArray(left) !== Array.isArray(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length &&
    keys.every(key => Object.hasOwn(right, key) && equalJson(left[key], right[key]));
}

export function evaluateWorkspace(task, text, cases) {
  let rule;
  try {
    rule = JSON.parse(text);
  } catch {
    return { passed: false, code: 'INVALID_JSON', cases: [] };
  }
  if (rule?.kind !== task.evaluator || !cases.length) {
    return { passed: false, code: 'INVALID_RULE', cases: [] };
  }
  try {
    const results = cases.map(item => ({
      id: item.id, public: item.public, passed: equalJson(rule.kind === 'career-rule' ? runCareerRule(rule, item.input, task.allowedOperations) : executeRule(rule, item.input), item.expected),
      feedback: item.feedback,
    }));
    const comments = [...new Set(results.filter(item => !item.passed && item.feedback).map(item => item.feedback))];
    return {
      passed: results.every(item => item.passed), code: 'EVALUATED', ...(comments.length && { comments }),
      cases: results.filter(item => item.public).map(({ id, passed }) => ({ id, passed })),
      hiddenFailures: results.filter(item => !item.public && !item.passed).length,
    };
  } catch {
    return { passed: false, code: 'INVALID_RULE', cases: [] };
  }
}
