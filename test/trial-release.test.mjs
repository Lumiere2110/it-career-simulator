import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { addTrialCurriculum } from '../src/core/trial-curriculum.mjs';
import { addNetworkCareer } from '../src/core/network-career.mjs';
import { createIntegratedPack, integratedIds } from '../src/core/virtual-pack.mjs';
import { dbeIds } from '../src/core/dbe-plans.mjs';
import { available, createGame, dispatch, missingPrerequisites, phaseProgress, restore, scopedTasks, serialize } from '../src/core/game.mjs';
import { evaluateWorkspace } from '../src/programmer/evaluate.mjs';
import { validDesktopLayout } from '../src/ui/career-shell.mjs';
import { generateNetworkJob } from '../src/network/generator.mjs';
import { NetworkSimulator } from '../src/network/simulator.mjs';
import { wasmEngine } from './virtual/support/wasm-engine.mjs';

const load = async name => JSON.parse(await readFile(new URL('../' + name, import.meta.url), 'utf8'));
const base = await load('fixtures/foundation-pack.json');
const records = new Map(await Promise.all([...integratedIds, ...dbeIds].map(async id => [id, {
  task: await load('src/virtual/training/tasks/' + id + '.json'),
  cases: await load('src/virtual/training/cases/' + id + '.json'),
}])));
const integrated = addNetworkCareer(createIntegratedPack(base, await load('fixtures/terminal-lessons.json'),
  await load('fixtures/network-lessons.json'), records, wasmEngine,
  { dbeEngine: wasmEngine, variants: await load('fixtures/dbe-variants.json') }));
const material = await load('fixtures/trial-lessons.json');
const pack = addTrialCurriculum(integrated, material, wasmEngine);

test('new games have exactly ten CT assignments and three roles; old saves keep their track and role', () => {
  const fresh = createGame({ mode: 'player', pack });
  fresh.phase = 'common';
  const tasks = scopedTasks(fresh, pack);
  assert.deepEqual(tasks.map(task => task.id).sort(),
    Array.from({ length: 10 }, (_, i) => 'CT-' + String(i + 1).padStart(2, '0')));
  assert.deepEqual(tasks.filter(task => available(fresh, task, pack)).map(task => task.id), ['CT-01']);
  assert.deepEqual(new Set(pack.roles.map(role => role.id)), new Set(['programmer', 'network-engineer', 'database-engineer']));
  assert.equal(pack.tasks.length, new Set(pack.tasks.map(task => task.id)).size);
  const existing = createGame({ mode: 'player', pack: integrated });
  existing.phase = 'work';
  existing.role = 'qa';
  const migrated = restore(serialize(existing), pack);
  assert.equal(migrated.trainingTrack, 'integrated');
  assert.equal(migrated.role, 'qa');
});

test('declarative CT, PG and generated plans are evaluated without evaluating submitted code', () => {
  const tasks = [...material, ...pack.tasks.filter(task => task.id.startsWith('PG-NEXT-'))];
  for (const task of tasks) {
    const answer = JSON.stringify({ kind: 'career-rule', operation: task.allowedOperations[0] });
    assert.equal(evaluateWorkspace(task, answer, pack.cases[task.id]).passed, true, task.id);
    assert.equal(evaluateWorkspace(task, '{"kind":"career-rule","operation":"constructor"}', pack.cases[task.id]).passed, false);
  }
});

test('seeded network and DB follow-ups accept the intended solution and reject the initial or incorrect plan', () => {
  for (const [seed, faultType] of [[301, 'gateway_wrong'], [509, 'dhcp_fault'], [812, 'compound_fault']]) {
    const job = generateNetworkJob({ seed, faultType });
    const simulator = new NetworkSimulator(job.initialTopology);
    const runtime = pack.networkJobs.get(job.id);
    assert.equal(runtime.evaluate(JSON.stringify(simulator.exportConfig())).passed, false);
    job.applySolution(simulator);
    assert.equal(runtime.evaluate(JSON.stringify(simulator.exportConfig())).passed, true);
    const db = pack.sql.get('DBE-NEXT-' + seed);
    const plan = { scope: 'active', details: 'include', count: 'orders' };
    assert.equal(db(JSON.stringify(plan), false).passed, true);
    assert.equal(db(JSON.stringify({ ...plan, scope: 'all' }), false).passed, false);
  }
});

test('all project roles receive other-role artifacts and publish approved handoffs through the game', () => {
  for (const project of pack.projects) for (const role of ['programmer', 'database-engineer']) {
    let state = createGame({ mode: 'player', pack });
    state.phase = 'work';
    state.role = role;
    const prerequisite = role === 'programmer' ? 'PG-15' : 'DBE-15';
    state.attempts[prerequisite] = {
      status: 'approved', workspace: pack.tasks.find(task => task.id === prerequisite).starter,
      snapshots: [], guidance: 0, dialogue: [], submissions: 1, report: { passed: true },
    };
    const act = (type, args, expected = 'OK') => {
      const result = dispatch(state, { type, ...args, expectedRevision: state.revision }, pack);
      assert.equal(result.code, expected);
      state = restore(serialize(result.state), pack);
    };
    const taskId = project.id + (role === 'programmer' ? '-PG' : '-DB');
    act('start', { taskId }, 'PROJECT_INPUT_REQUIRED');
    for (const artifact of project.deliverables.filter(item => item.role !== role)) {
      act('requestNpcArtifact', { projectId: project.id, deliverableId: artifact.id });
    }
    const plan = project.id.endsWith('01') ? { scope: 'active', details: 'include', count: 'orders' }
      : project.id.endsWith('02') ? { email: 'unique', stock: 'nonnegative', references: 'restrict', date: 'ordered' }
        : { scope: 'open', formula: 'subtotal', procedure: 'verify' };
    act('start', { taskId });
    act('edit', { taskId, text: JSON.stringify(role === 'programmer'
      ? { kind: 'career-rule', operation: 'release-handoff' } : plan) });
    act('submit', { taskId });
    act('review', { taskId });
    assert.equal(state.attempts[taskId].status, 'approved');
    assert.equal(state.artifacts.at(-1).producer, role);
  }
});

test('desktop layouts reject invalid windows and coordinates independently of game saves', () => {
  const layout = validDesktopLayout({
    openApps: ['tasks', 'unknown', 'sql', 'tasks'], focusedId: 'unknown',
    geometry: { tasks: { x: 0, y: 15, w: 700, h: 500, maximized: true }, sql: { x: -20, w: 99999 } },
  });
  assert.deepEqual(layout.openApps, ['tasks', 'sql']);
  assert.equal(layout.focusedId, 'tasks');
  assert.equal(layout.geometry.tasks.maximized, true);
  assert.equal(layout.geometry.sql, undefined);
  assert.equal(validDesktopLayout({}), null);
});

test('phase guidance exposes the same blockers as progression and role selection', () => {
  const state = createGame({ mode: 'player', pack });
  assert.equal(phaseProgress(state, pack).canAdvance, true);
  state.phase = 'common';
  const progress = phaseProgress(state, pack);
  assert.equal(progress.total, 10);
  assert.equal(progress.canAdvance, false);
  assert.deepEqual(missingPrerequisites(state, progress.pending.find(task => task.id === 'CT-02')), ['CT-01']);
  assert.equal(dispatch(state, { type: 'advance', expectedRevision: 0 }, pack).code, 'PHASE_LOCKED');
  state.phase = 'placement';
  assert.equal(phaseProgress(state, pack).needsRole, true);
  state.role = 'programmer';
  assert.equal(phaseProgress(state, pack).canAdvance, true);
});
