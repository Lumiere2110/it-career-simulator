// 企業内業務システムのデータ: 業務チケット、障害報告、変更申請。
//
// 業務の進行（着手・提出・承認）は Codex の共通ゲーム基盤が正式に管理する。ここでは持たず、
// ticketView(ticket, progress) に渡された状態をそのまま表示用に使う。
// ここが持つのは、作業の記録・質問・成果物・報告書・申請書の中身だけ。
//
//   let state = createRecords(definition);
//   ({ state } = act(state, { type: 'ticket.worklog', ticket: 'T-1', by: 'trainee', text: '...' }, definition));
//
// 状態は JSON で表せる値だけ。失敗すると state は変わらない。時刻はなく、seq が起きた順。

export const RECORD_LIMITS = { text: 4000, entries: 200, evidence: 50 };
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
const fail = (code, subject) => ({ code, subject });
const isText = (value, max = RECORD_LIMITS.text) => typeof value === 'string' && value.trim() !== '' && value.length <= max;
const find = (list, id) => list.find(item => item.id === id);

// definition = {
//   people: [{ id, name, roles }],
//   tickets: [{ id, taskId, title, requester, assignee, request, requirements: [{ id, text }], priority, related: [], attachments: [{ id, title, text }], answers: [{ id, topic, text, by }] }],
//   incidents: [{ id, title, reporter, symptom, impact, startedAfter, evidence: [{ id, title, text }], causes: [{ id, text }], expected }],
//   changes: [{ id, title, approvers: [id], expected }],
// }
// expected（正解）は評価だけに使い、画面に渡す publicView には入らない。
export function assertDefinition({ people, tickets = [], incidents = [], changes = [] }) {
  const need = (valid, message) => { if (!valid) throw new Error('business records: ' + message); };
  const unique = list => new Set(list.map(item => item.id)).size === list.length;
  const known = id => people.some(person => person.id === id);
  need([people, tickets, incidents, changes].every(unique), 'duplicated id');
  for (const ticket of tickets) {
    need(isText(ticket.taskId) && isText(ticket.title) && isText(ticket.request) && PRIORITIES.includes(ticket.priority), `ticket ${ticket.id}`);
    need(known(ticket.requester) && known(ticket.assignee), `people of ticket ${ticket.id}`);
    need((ticket.related ?? []).every(id => [...tickets, ...incidents, ...changes].some(item => item.id === id)), `related of ticket ${ticket.id}`);
  }
  for (const incident of incidents) {
    const { expected } = incident;
    need(known(incident.reporter) && incident.causes.some(item => item.id === expected.cause), `cause of incident ${incident.id}`);
    need(expected.evidence.every(id => find(incident.evidence, id)), `evidence of incident ${incident.id}`);
  }
  for (const change of changes) need(change.approvers.length && change.approvers.every(known), `approvers of change ${change.id}`);
}

export function createRecords(definition) {
  assertDefinition(definition);
  return {
    version: 1, seq: 0,
    tickets: Object.fromEntries((definition.tickets ?? []).map(({ id }) => [id, { worklog: [], questions: [], deliverables: [], reviews: [] }])),
    incidents: Object.fromEntries((definition.incidents ?? []).map(({ id }) => [id, { status: 'reported', findings: [], cause: null, evidence: [], temporary: null, permanent: null, recovery: null, prevention: null, reviews: [] }])),
    changes: Object.fromEntries((definition.changes ?? []).map(({ id }) => [id, { status: 'draft', reason: null, impact: [], plan: [], rollback: [], approvals: [], log: [], result: null }])),
  };
}

// 操作 -----------------------------------------------------------------

const ACTIONS = {
  // 作業の記録
  'ticket.worklog': ({ record, action, seq }) => isText(action.text) ? void record.worklog.push({ seq, by: action.by, text: action.text }) : fail('INVALID_ARGUMENT', 'text'),
  // 質問。教材が用意した話題から選ぶ。答えは決まっているので、いつ聞いても同じになる。
  'ticket.ask': ({ record, item, action, seq }) => {
    const answer = find(item.answers ?? [], action.topic);
    if (!answer) return fail('NOT_FOUND', action.topic);
    if (record.questions.some(entry => entry.topic === action.topic)) return fail('ALREADY_EXISTS', action.topic);
    record.questions.push({ seq, by: action.by, topic: action.topic, answeredBy: answer.by, answer: answer.text });
  },
  // 成果物。同じ名前で出し直すと、版が増える。中身は提出した先の仕組みが持ち、ここには参照だけを残す。
  'ticket.deliver': ({ record, action, seq }) => {
    if (!isText(action.name, 200) || !isText(action.reference, 500)) return fail('INVALID_ARGUMENT', 'name');
    record.deliverables.push({ seq, by: action.by, name: action.name, reference: action.reference, version: record.deliverables.filter(entry => entry.name === action.name).length + 1 });
  },
  // レビューの結果の写し。判定そのものは評価器とゲーム基盤が行う。
  'ticket.review': ({ record, action, seq }) => {
    if (!['approved', 'changes_requested'].includes(action.verdict) || !Array.isArray(action.comments) || !action.comments.every(text => isText(text)) || (action.verdict === 'changes_requested') !== action.comments.length > 0) return fail('INVALID_ARGUMENT', 'verdict');
    record.reviews.push({ seq, by: action.by, verdict: action.verdict, comments: [...action.comments] });
  },

  // 障害: reported → investigating → mitigated → resolved → closed
  'incident.finding': ({ record, item, action, seq }) => {
    if (record.status === 'closed') return fail('REFUSED', 'closed');
    if (!isText(action.text) || (action.evidence !== undefined && !find(item.evidence, action.evidence))) return fail('INVALID_ARGUMENT', action.evidence ?? 'text');
    if (record.status === 'reported') record.status = 'investigating';
    record.findings.push({ seq, by: action.by, text: action.text, evidence: action.evidence ?? null });
  },
  'incident.cause': ({ record, item, action }) => {
    if (!['reported', 'investigating', 'mitigated'].includes(record.status)) return fail('REFUSED', record.status);
    if (!find(item.causes, action.cause) || !Array.isArray(action.evidence) || !action.evidence.length || !action.evidence.every(id => find(item.evidence, id))) return fail('INVALID_ARGUMENT', 'cause');
    if (record.status === 'reported') record.status = 'investigating';
    Object.assign(record, { cause: action.cause, evidence: [...new Set(action.evidence)] });
  },
  'incident.mitigate': ({ record, action, seq }) => {
    if (record.status !== 'investigating') return fail('REFUSED', record.status);
    if (!isText(action.text)) return fail('INVALID_ARGUMENT', 'text');
    record.temporary = { seq, by: action.by, text: action.text };
    record.status = 'mitigated';
  },
  'incident.resolve': ({ record, action, seq }) => {
    if (!['investigating', 'mitigated'].includes(record.status) || !record.cause) return fail('REFUSED', record.cause ? record.status : 'cause');
    if (!isText(action.text) || !isText(action.recovery)) return fail('INVALID_ARGUMENT', isText(action.text) ? 'recovery' : 'text');
    record.permanent = { seq, by: action.by, text: action.text };
    record.recovery = { seq, by: action.by, text: action.recovery };
    record.status = 'resolved';
  },
  'incident.close': ({ record, action, seq }) => {
    if (record.status !== 'resolved') return fail('REFUSED', record.status);
    if (!isText(action.prevention)) return fail('INVALID_ARGUMENT', 'prevention');
    record.prevention = { seq, by: action.by, text: action.prevention };
    record.status = 'closed';
  },
  // 指摘を受けたら、調査に戻って原因から見直せる。
  'incident.reopen': ({ record }) => {
    if (!['mitigated', 'resolved', 'closed'].includes(record.status)) return fail('REFUSED', record.status);
    record.status = 'investigating';
  },

  // 変更: draft → submitted → approved / rejected（draft に戻る）→ implementing → succeeded / rolled_back
  'change.write': ({ record, action }) => {
    if (record.status !== 'draft') return fail('REFUSED', record.status);
    const fields = ['reason', 'impact', 'plan', 'rollback'].filter(name => Object.hasOwn(action, name));
    const valid = name => name === 'reason' ? isText(action.reason) : Array.isArray(action[name]) && action[name].length <= 50 && action[name].every(text => isText(text));
    const wrong = fields.find(name => !valid(name));
    if (!fields.length || wrong) return fail('INVALID_ARGUMENT', wrong ?? 'fields');
    for (const name of fields) record[name] = structuredClone(action[name]);
  },
  'change.submit': ({ record }) => {
    if (record.status !== 'draft') return fail('REFUSED', record.status);
    const empty = ['reason', 'impact', 'plan', 'rollback'].find(name => !record[name]?.length);
    if (empty) return fail('INCOMPLETE', empty);
    record.status = 'submitted';
  },
  'change.decide': ({ record, item, action, seq }) => {
    if (record.status !== 'submitted') return fail('REFUSED', record.status);
    if (!item.approvers.includes(action.by)) return fail('PERMISSION_DENIED', action.by);
    if (typeof action.approved !== 'boolean' || (!action.approved && !isText(action.comment))) return fail('INVALID_ARGUMENT', 'comment');
    record.approvals.push({ seq, by: action.by, approved: action.approved, comment: action.comment ?? '' });
    record.status = action.approved ? 'approved' : 'draft';
  },
  // 承認した計画の手順を、順番どおりに記録する。ok が false になったら、その先へは進めず、戻すことになる。
  'change.perform': ({ record, action, seq }) => {
    if (!['approved', 'implementing'].includes(record.status)) return fail('REFUSED', record.status);
    const done = record.log.filter(entry => entry.kind === 'plan');
    if (done.some(entry => !entry.ok)) return fail('REFUSED', 'failed');
    if (action.step !== done.length || action.step >= record.plan.length || typeof action.ok !== 'boolean') return fail('INVALID_ARGUMENT', 'step');
    record.log.push({ seq, by: action.by, kind: 'plan', step: action.step, ok: action.ok, note: isText(action.note) ? action.note : '' });
    record.status = 'implementing';
  },
  'change.rollback': ({ record, action, seq }) => {
    if (record.status !== 'implementing') return fail('REFUSED', record.status);
    record.rollback.forEach((_, step) => record.log.push({ seq, by: action.by, kind: 'rollback', step, ok: true, note: '' }));
    record.status = 'rolled_back';
    record.result = isText(action.note) ? action.note : '計画に従って、変更の前の状態に戻しました。';
  },
  'change.finish': ({ record, action }) => {
    const done = record.log.filter(entry => entry.kind === 'plan');
    if (record.status !== 'implementing' || done.length !== record.plan.length || done.some(entry => !entry.ok)) return fail('REFUSED', record.status);
    if (!isText(action.result)) return fail('INVALID_ARGUMENT', 'result');
    Object.assign(record, { result: action.result, status: 'succeeded' });
  },
};

const KINDS = { ticket: 'tickets', incident: 'incidents', change: 'changes' };

export function act(state, action, definition) {
  const [kind] = String(action?.type).split('.');
  const list = KINDS[kind];
  if (!list || !Object.hasOwn(ACTIONS, action.type)) return { ...fail('UNKNOWN_ACTION', action?.type), state };
  const item = find(definition[list] ?? [], action[kind]);
  if (!item) return { ...fail('NOT_FOUND', action[kind]), state };
  if (!definition.people.some(person => person.id === action.by)) return { ...fail('PERMISSION_DENIED', action.by), state };
  const next = structuredClone(state);
  next.seq += 1;
  const record = next[list][item.id];
  const failed = ACTIONS[action.type]({ record, item, action, seq: next.seq });
  if (failed) return { ...failed, state };
  if (Object.values(record).some(value => Array.isArray(value) && value.length > RECORD_LIMITS.entries)) return { ...fail('LIMIT_EXCEEDED'), state };
  return { code: 'OK', state: next };
}

// 表示 -----------------------------------------------------------------

// progress は、ゲーム基盤の業務の状態（例: { status: 'in_progress' }）。そのまま渡し、ここでは作らない。
export function ticketView(state, definition, id, progress = null) {
  const item = find(definition.tickets, id);
  const { answers = [], ...shown } = item;
  const record = state.tickets[id];
  return structuredClone({ ...shown, progress, ...record, topics: answers.map(({ id: topic, topic: title }) => ({ id: topic, title, asked: record.questions.some(entry => entry.topic === topic) })) });
}
export const incidentView = (state, definition, id) => { const { expected, ...shown } = find(definition.incidents, id); return structuredClone({ ...shown, ...state.incidents[id], evidenceList: shown.evidence }); };
export const changeView = (state, definition, id) => { const { expected, ...shown } = find(definition.changes, id); return structuredClone({ ...shown, ...state.changes[id] }); };

// 評価 -----------------------------------------------------------------
// 文章の言い回しは採点しない。選んだ原因、根拠にした記録、必要な項目と順番だけを調べる。

const report = problems => ({ passed: problems.length === 0, problems });
const problem = (where, reason, expected, hint) => ({ where, reason, expected, hint });

export function reviewIncident(state, definition, id) {
  const { expected, evidence } = find(definition.incidents, id);
  const record = state.incidents[id];
  const problems = [];
  if (!record.cause) problems.push(problem('原因', '原因が特定されていません。', '記録を根拠に、原因を1つ選んだ状態', '発生した時刻の前後で、変わったものを探してください。'));
  else if (record.cause !== expected.cause) problems.push(problem('原因', '選んだ原因では、残っている記録を説明できません。', 'すべての記録と矛盾しない原因', expected.hint ?? '症状ではなく、症状を起こした変化を探してください。'));
  const missing = expected.evidence.filter(item => !record.evidence.includes(item));
  const extra = record.evidence.filter(item => !expected.evidence.includes(item) && !(expected.related ?? []).includes(item));
  if (record.cause && missing.length) problems.push(problem('根拠', `根拠が ${missing.length} 件足りません。`, '原因と症状の両方を示す記録', 'その原因だと言い切れる記録と、症状が起きた記録を、どちらも選んでください。'));
  if (extra.length) problems.push(problem('根拠', `原因と関係のない記録があります: ${extra.map(item => find(evidence, item).title).join('、')}`, '原因を裏付ける記録だけ', '時刻が近いだけの記録は、根拠になりません。'));
  for (const [field, name, hint] of [['permanent', '恒久対応', '同じ原因で再び起きないように、何を直したかを書いてください。'], ['recovery', '復旧確認', '直ったことを、どの操作で確かめたかを書いてください。'], ['prevention', '再発防止', '次に気付くための監視や、手順の見直しを書いてください。']]) {
    if (!record[field]) problems.push(problem(name, '記入されていません。', `${name}が書かれた状態`, hint));
  }
  if (expected.temporary && !record.temporary) problems.push(problem('暫定対応', '利用者への影響を先に止めた記録がありません。', '原因の調査より先に、影響を減らした状態', '恒久対応の前に、すぐできる回避策を記録してください。'));
  return report(problems);
}

// expected = { impact: [[どれかの語]], planAtLeast, order: [[先の語, 後の語]], rollbackAtLeast }。語は、対象の名前（サービス名や表の名前）だけに使う。
export function reviewChange(state, definition, id) {
  const { expected = {} } = find(definition.changes, id);
  const record = state.changes[id];
  const mentions = (list, words) => list.some(text => words.some(word => text.includes(word)));
  const problems = [];
  for (const words of expected.impact ?? []) if (!mentions(record.impact, words)) problems.push(problem('影響調査', `${words[0]} への影響が書かれていません。`, '変更で影響を受ける先が、すべて挙がった状態', '変更するものを使っている相手を、順に確かめてください。'));
  if (record.plan.length < (expected.planAtLeast ?? 1)) problems.push(problem('変更計画', '手順が足りません。', '控え、変更、確認が分かれた手順', '1つの手順に、1つの操作だけを書いてください。'));
  for (const [first, then] of expected.order ?? []) {
    const [a, b] = [first, then].map(words => record.plan.findIndex(text => words.some(word => text.includes(word))));
    if (a < 0 || b < 0 || a >= b) problems.push(problem('変更計画', `「${first[0]}」が「${then[0]}」より前にありません。`, '失敗しても戻せる順番', '戻すために必要なものを、変更の前に用意してください。'));
  }
  if (record.rollback.length < (expected.rollbackAtLeast ?? 1)) problems.push(problem('ロールバック計画', '戻す手順が足りません。', '変更の前の状態に戻せる手順', '変更の手順を、逆の順にたどってください。'));
  return report(problems);
}

// 保存データの検査。操作では作れない状態を受け付けない。
export function validRecords(state, definition) {
  try {
    const initial = createRecords(definition);
    const sameKeys = (a, b) => Object.keys(a).sort().join() === Object.keys(b).sort().join();
    if (!sameKeys(state, initial) || state.version !== 1 || !Number.isSafeInteger(state.seq)) return false;
    for (const list of Object.values(KINDS)) {
      if (!sameKeys(state[list], initial[list])) return false;
      for (const [id, record] of Object.entries(state[list])) {
        if (!sameKeys(record, initial[list][id])) return false;
        for (const [name, value] of Object.entries(record)) if (Array.isArray(initial[list][id][name]) && (!Array.isArray(value) || value.length > RECORD_LIMITS.entries)) return false;
      }
    }
    return (definition.incidents ?? []).every(({ id, causes, evidence }) => {
      const record = state.incidents[id];
      return ['reported', 'investigating', 'mitigated', 'resolved', 'closed'].includes(record.status) && (record.cause === null || find(causes, record.cause)) && record.evidence.every(item => find(evidence, item))
        && (!['resolved', 'closed'].includes(record.status) || (record.cause && record.permanent && record.recovery)) && (record.status !== 'closed' || record.prevention);
    }) && (definition.changes ?? []).every(({ id, approvers }) => {
      const record = state.changes[id];
      return ['draft', 'submitted', 'approved', 'implementing', 'succeeded', 'rolled_back'].includes(record.status)
        && (['draft', 'submitted'].includes(record.status) || (record.approvals.at(-1)?.approved === true && approvers.includes(record.approvals.at(-1).by)));
    });
  } catch { return false; }
}
