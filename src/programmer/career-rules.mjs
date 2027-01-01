// Data-only exercises. The learner selects a finite operation with fixed input fixtures.
const operations = {
  'trim-name': input => input.name.trim(),
  'keep-name': input => input.name,
  'sort-numeric': input => [...input.items].sort((a, b) => a - b),
  'sort-text': input => [...input.items].sort(),
  'assert-boundaries': input => input.cases.filter(item => item.actual !== item.expected).map(item => item.id),
  'report-summary': input => ({ finding: input.finding, evidence: input.evidence, next: input.next }),
  'validate-quantity': input => Number.isInteger(input.quantity) && input.quantity > 0,
  'paginate': input => input.items.slice((input.page - 1) * input.size, input.page * input.size),
  'stock-update': input => input.quantity > 0 && input.quantity <= input.stock
    ? { ok: true, stock: input.stock - input.quantity } : { ok: false, stock: input.stock },
  'http-response': input => input.found ? { status: 200, body: input.record } : { status: 404, body: null },
  'log-errors': input => input.logs.filter(item => item.level === 'ERROR').map(item => item.message),
  'dedupe-orders': input => [...new Map(input.orders.map(item => [item.id, item])).keys()],
  'patch-record': input => ({ ...input.record, name: input.name.trim() }),
  'sum-lines': input => input.items.reduce((sum, item) => sum + item.quantity * item.price, 0),
  'index-lookup': input => new Map(input.items.map(item => [item.id, item.name])).get(input.id) ?? null,
  'retry-once': input => input.attempts[0] === 503 ? input.attempts[1] : input.attempts[0],
  'sort-report': input => [...input.items].sort((a, b) => a.id - b.id),
  'cancel-order': input => input.status === 'paid' ? 'cancelled' : input.status,
  'release-handoff': input => ({ api: input.api, database: input.database, network: input.network }),
};

export function runCareerRule(rule, input, allowedOperations) {
  if (!allowedOperations.includes(rule.operation) || !Object.hasOwn(operations, rule.operation)) {
    throw new Error('UNSUPPORTED_RULE');
  }
  return operations[rule.operation](input);
}
