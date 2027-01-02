// 職種間連携。受け取る資料、DB の検索、API の応答が、実際につながることを確かめる。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PROJECTS } from '../src/content/projects.mjs';
import { createGame, dispatch, restore, serialize } from '../src/core/game.mjs';
import { messagesOf } from '../src/core/messages.mjs';
import { equal, evaluateCode } from '../src/programmer/code/run.mjs';
import { load, toGuest } from '../src/programmer/code/interpreter.mjs';
import { createDatabase } from '../src/virtual/db/database.mjs';
import { buildCatalog } from './support/catalog.mjs';
import { PROJECT_CODE, PROJECT_SQL } from './support/project-answers.mjs';
import { solutions } from './support/network-answers.mjs';
import { wasmEngine } from './virtual/support/wasm-engine.mjs';

const catalog = await buildCatalog();
const pack = catalog.practical;
const evaluateSql = (id, parts) => pack.sqlWork.get(id).evaluate(JSON.stringify(parts), false);

test('DB の業務は、書き方の違う正解を通し、よくある誤りを、決めたケースで見つける', () => {
  for (const [id, { right, wrong }] of Object.entries(PROJECT_SQL)) {
    for (const parts of right) { const report = evaluateSql(id, parts); assert.ok(report.passed, `${id} ${report.comments}`); }
    const starter = pack.tasks.find(task => task.id === id).starter;
    assert.equal(pack.sqlWork.get(id).evaluate(starter, false).passed, false, id);
    for (const [parts, where] of wrong) { const report = evaluateSql(id, parts); assert.ok(!report.passed, `${id} ${where}`); }
  }
});

test('プログラマーの業務は、正解を通し、初期のコードとよくある誤りを通さない', () => {
  for (const [id, { right, wrong }] of Object.entries(PROJECT_CODE)) {
    const { spec } = pack.code.get(id);
    for (const source of right) { const report = evaluateCode(spec, source); assert.ok(report.passed, `${id} ${report.comments}`); }
    for (const source of [spec.starter, ...wrong]) { assert.ok(!right.includes(source), id); assert.ok(!evaluateCode(spec, source).passed, `${id} ${source.slice(0, 200)}`); }
  }
});

test('結合: DB 担当の検索結果を、そのまま API に渡すと、API 仕様書の例と同じ応答になる', () => {
  const run = (id, sql, query) => {
    const project = PROJECTS.find(item => item.id === id);
    const database = createDatabase(wasmEngine);
    assert.equal(database.execute(`${project.schema}\n${project.seed}`).code, 'OK');
    const { results } = database.execute(`${sql.replace(/;\s*$/, '')};\n${query}`);
    const { columns, rows } = results.at(-1);
    database.close();
    return rows.map(row => Object.fromEntries(columns.map((name, i) => [name, row[i]])));
  };
  const call = (id, entry, input) => { const made = load(PROJECT_CODE[id].right[0]).call(entry, toGuest(input)); assert.equal(made.code, "OK", JSON.stringify(made.error)); return made.value; };
  const example = (id, pattern) => JSON.parse(pattern.exec(PROJECTS.find(item => item.id === id).documents.api[2])[1]);
  const products = call('PJ-01-PG', 'listProducts', { rows: run('PJ-01', PROJECT_SQL['PJ-01-DB'].right[0].change, 'SELECT * FROM sellable_products ORDER BY code'), query: {} });
  assert.ok(equal(products.body.items[0], example('PJ-01', /応答 200\n {2}(\{.*\})/).items[0]));
  const customers = call('PJ-03-PG', 'searchCustomers', { rows: run('PJ-03', PROJECT_SQL['PJ-03-DB'].right[0].view, 'SELECT * FROM customer_search ORDER BY customer_id'), user: { role: 'branch', branchId: 10 }, q: '青山' });
  assert.ok(equal(customers.body.items[0], example('PJ-03', /応答 200\n {2}(\{.*\})/).items[0]));
  const [request] = run('PJ-02', 'SELECT 1', 'SELECT r.request_id AS id, r.status, e.manager_id FROM leave_requests r JOIN employees e USING (employee_id) WHERE r.request_id = 101');
  const decided = call('PJ-02-PG', 'decideLeave', { request: { id: request.id, status: request.status }, managerId: request.manager_id, actorId: 2, decision: 'approved' });
  assert.ok(equal(decided.body, example('PJ-02', /応答 200 {2}(\{.*\})/)));
});

test('9つのルートは、ほかの職種の資料を受け取ってから始まり、承認まで進み、保存しても続く', () => {
  for (const [role, suffix] of [['programmer', 'PG'], ['database-engineer', 'DB'], ['network-engineer', 'NET']]) {
    let state = { ...createGame({ mode: 'player', pack: catalog }), phase: 'work', role };
    for (const task of pack.tasks) if (/^(?:PG|DBE|NE)-15$/.test(task.id) && task.role === role) state.attempts[task.id] = { status: 'approved', workspace: task.starter, guidance: 0, dialogue: [], snapshots: [], submissions: 0, report: { passed: true }, ...(pack.workspace.has(task.id) && { virtualState: pack.workspace.get(task.id).create() }) };
    const act = (type, extra = {}) => { const result = dispatch(state, { type, expectedRevision: state.revision, ...extra }, catalog); if (result.code === 'OK') state = result.state; return result.code; };
    for (const project of pack.projects) {
      const taskId = `${project.id}-${suffix}`;
      assert.equal(act('start', { taskId }), 'PROJECT_INPUT_REQUIRED', taskId);
      for (const item of project.deliverables) if (item.role !== role) assert.equal(act('requestNpcArtifact', { projectId: project.id, deliverableId: item.id }), 'OK');
      assert.equal(act('start', { taskId }), 'OK', taskId);
      const { dialogue } = pack.tasks.find(task => task.id === taskId);
      assert.ok(dialogue.length >= 1);
      for (const { id: choice } of dialogue) assert.equal(act('talk', { taskId, choice }), 'OK');
      assert.ok(messagesOf(state, pack).some(item => item.kind === 'change' && item.taskId === taskId));
      act('submit', { taskId });
      act('review', { taskId });
      assert.equal(state.attempts[taskId].status, 'revision', taskId);
      assert.ok(messagesOf(state, pack).some(item => item.kind === 'returned' && item.taskId === taskId && item.text));
      if (suffix === 'PG') {
        const path = pack.code.get(taskId).app.path;
        assert.equal(act('writeVirtualFile', { taskId, path, text: PROJECT_CODE[taskId].right[0] }), 'OK');
        for (const line of ['git add .', 'git commit -m "仕様に合わせる"']) assert.equal(act('command', { taskId, line }), 'OK');
      } else act('edit', { taskId, text: suffix === 'DB' ? JSON.stringify(PROJECT_SQL[taskId].right[0]) : solutions[taskId] });
      act('submit', { taskId });
      act('review', { taskId });
      assert.equal(state.attempts[taskId].status, 'approved', `${taskId} ${state.attempts[taskId].report.comments}`);
      assert.deepEqual(restore(serialize(state), catalog), state);
      assert.ok(messagesOf(state, pack).some(item => item.kind === 'approved' && item.subject === '結合試験の結果'));
    }
  }
});

test('新しい教材では、17回目からも出し直せ、控えは新しい8件だけが残る', () => {
  let state = createGame({ mode: 'technical', pack: catalog });
  state = { ...state, phase: 'work', role: 'database-engineer' };
  const act = (type, extra) => { const result = dispatch(state, { type, taskId: 'DBE-01', expectedRevision: state.revision, ...extra }, catalog); assert.equal(result.code, 'OK'); state = result.state; };
  act('start');
  for (let i = 0; i < 20; i += 1) { act('edit', { text: `SELECT ${i}` }); act('submit'); act('review'); }
  assert.deepEqual(state.artifacts.map(item => item.id), Array.from({ length: 8 }, (_, i) => `DBE-01-${i + 13}`));
  assert.deepEqual(restore(serialize(state), catalog), state);
});
