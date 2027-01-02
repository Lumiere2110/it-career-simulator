// Data-only exercises. The learner selects a finite operation with fixed input fixtures.
function sendRequests(requests, retryable) {
  let writes = 0;
  let retries = 0;
  for (const { statuses: [first, second] } of requests) {
    const failed = first < 200 || first >= 300;
    const retry = second !== undefined && (retryable ? retryable.includes(first) : failed);
    if (retry) retries++;
    const status = retry ? second : first;
    if (status >= 200 && status < 300) writes++;
  }
  return { writes, retries };
}

// The stock check in the faulty rules compares with the stock that was read first.
function sellStock(input, accepts) {
  const accepted = input.updates.map(accepts);
  const sold = input.updates.filter((_, index) => accepted[index]);
  return { stock: sold.reduce((stock, change) => stock - change.quantity, input.stock), version: input.version + sold.length, accepted };
}

const operations = {
  'check-dev-setup': input => Object.keys(input.required)
    .filter(name => input.installed[name] !== input.required[name]).sort(),
  'find-failing-tests': input => input.cases.filter(test => !Object.is(test.actual, test.expected)).map(test => test.id),
  'validate-csv-rows': input => input.rows.flatMap(({ sku, quantity }, index) =>
    typeof sku === 'string' && sku.trim() && /^\d+$/.test(quantity) &&
      Number.isSafeInteger(Number(quantity)) && Number(quantity) > 0 ? [] : [index + 2]),
  'business-date': input => {
    const timestamp = Date.parse(input.iso);
    return Number.isFinite(timestamp)
      ? new Date(timestamp + input.offsetMinutes * 60000).toISOString().slice(0, 10)
      : null;
  },
  'merge-independent-fields': input => {
    const merged = {};
    const conflicts = [];
    for (const key of Object.keys(input.base)) {
      const base = input.base[key];
      const ours = input.ours[key];
      const theirs = input.theirs[key];
      if (ours !== base && theirs !== base && ours !== theirs) conflicts.push(key);
      else merged[key] = ours !== base ? ours : theirs;
    }
    return { merged, conflicts };
  },
  'retry-idempotent-request': input => {
    const processed = new Set();
    let writes = 0;
    let retries = 0;
    for (const request of input.requests) {
      if (!request.key || processed.has(request.key)) continue;
      processed.add(request.key);
      const [first, second] = request.statuses;
      const retry = [429, 503].includes(first) && second !== undefined;
      if (retry) retries++;
      const status = retry ? second : first;
      if (status >= 200 && status < 300) writes++;
    }
    return { writes, retries };
  },
  'batch-order-lookups': input => {
    const customers = new Map(input.customers.map(customer => [customer.id, customer.name]));
    return { queries: input.orders.length ? 2 : 1, names: input.orders.map(order => customers.get(order.customerId) ?? null) };
  },
  'guard-stock-version': input => {
    let { stock, version } = input;
    const accepted = [];
    for (const change of input.updates) {
      const valid = change.version === version && Number.isInteger(change.quantity) &&
        change.quantity > 0 && change.quantity <= stock;
      accepted.push(valid);
      if (valid) {
        stock -= change.quantity;
        version++;
      }
    }
    return { stock, version, accepted };
  },
  'authorize-verified-claims': input => {
    if (!input.signatureVerified || input.issuer !== input.expectedIssuer ||
        input.audience !== input.expectedAudience || input.expiresAt <= input.now) return 401;
    return input.scopes.includes(input.requiredScope) ? 200 : 403;
  },
  'refactor-order-total': input => input.lines.reduce((total, line) =>
    total + (line.cancelled ? 0 : line.quantity * line.unitPrice), 0),
  'diagnose-memory-pressure': input => input.samples.filter(sample => sample.usedMiB >= input.limitMiB)
    .map(sample => sample.worker),
  'expire-cache-entries': input => {
    const entries = new Map();
    let hits = 0;
    for (const request of input.requests) {
      const entry = entries.get(request.key);
      if (entry && request.time < entry.expiresAt) hits++;
      else entries.set(request.key, { expiresAt: request.time + input.ttl });
    }
    return { hits, misses: input.requests.length - hits };
  },
  // よくある誤った直し方。公開ケースには合うものもあるが、仕様のどこかを満たさない。
  'list-missing-tools': input => Object.keys(input.required).filter(name => !Object.hasOwn(input.installed, name)).sort(),
  'check-major-version': input => Object.keys(input.required)
    .filter(name => input.installed[name]?.split('.')[0] !== input.required[name].split('.')[0]).sort(),
  'find-loose-mismatches': input => input.cases.filter(test => String(test.actual) !== String(test.expected)).map(test => test.id),
  'find-falsy-results': input => input.cases.filter(test => !test.actual).map(test => test.id),
  'validate-csv-quantity-only': input => input.rows.flatMap(({ quantity }, index) =>
    /^\d+$/.test(quantity) && Number(quantity) > 0 ? [] : [index + 2]),
  'validate-csv-loose-number': input => input.rows.flatMap(({ sku, quantity }, index) =>
    sku.trim() && Number(quantity) > 0 ? [] : [index + 2]),
  'utc-date': input => input.iso.slice(0, 10),
  'business-date-hours': input => {
    const timestamp = Date.parse(input.iso);
    return Number.isFinite(timestamp)
      ? new Date(timestamp + Math.trunc(input.offsetMinutes / 60) * 3600000).toISOString().slice(0, 10)
      : null;
  },
  'prefer-ours': input => ({ merged: { ...input.ours }, conflicts: [] }),
  'prefer-theirs': input => ({ merged: { ...input.theirs }, conflicts: [] }),
  'retry-without-key': input => sendRequests(input.requests, [429, 503]),
  'retry-all-errors': input => sendRequests(input.requests.filter((request, index, all) =>
    request.key && all.findIndex(item => item.key === request.key) === index), null),
  'lookup-per-order': input => ({ queries: 1 + input.orders.length,
    names: input.orders.map(order => input.customers.find(customer => customer.id === order.customerId)?.name ?? null) }),
  'inner-join-orders': input => ({ queries: input.orders.length ? 2 : 1,
    names: input.orders.flatMap(order => input.customers.filter(customer => customer.id === order.customerId).map(customer => customer.name)) }),
  'check-stock-only': input => sellStock(input, change => change.quantity > 0 && change.quantity <= input.stock),
  'overwrite-stock': input => sellStock(input, () => true),
  'trust-decoded-claims': input => input.expiresAt <= input.now ? 401 : input.scopes.includes(input.requiredScope) ? 200 : 403,
  'authenticate-only': input => !input.signatureVerified || input.issuer !== input.expectedIssuer ||
    input.audience !== input.expectedAudience || input.expiresAt <= input.now ? 401 : 200,
  'refactor-all-lines': input => input.lines.reduce((total, line) => total + line.quantity * line.unitPrice, 0),
  'refactor-unit-prices': input => input.lines.reduce((total, line) => total + (line.cancelled ? 0 : line.unitPrice), 0),
  'diagnose-highest-only': input => {
    const highest = Math.max(...input.samples.map(sample => sample.usedMiB));
    return input.samples.filter(sample => sample.usedMiB === highest).map(sample => sample.worker);
  },
  'diagnose-over-limit': input => input.samples.filter(sample => sample.usedMiB > input.limitMiB).map(sample => sample.worker),
  'cache-forever': input => {
    const hits = input.requests.length - new Set(input.requests.map(request => request.key)).size;
    return { hits, misses: input.requests.length - hits };
  },
  'cache-extend-on-hit': input => {
    const entries = new Map();
    let hits = 0;
    for (const request of input.requests) {
      if (request.time < entries.get(request.key)) hits++;
      entries.set(request.key, request.time + input.ttl);
    }
    return { hits, misses: input.requests.length - hits };
  },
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
