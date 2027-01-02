// 保存データの1か所を無作為に壊して読み込ませる。例外を出さず、断るか、読めたならそのまま動くこと。
// SAVE_SEEDS で回数を増やせる。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWorkspaceAdapter } from '../../src/virtual/adapter.mjs';
import { createWorkbench } from '../../src/virtual/db/workbench.mjs';
import { GIT_TEMPLATES } from '../../src/virtual/jobs/git/templates.mjs';
import { OS_TEMPLATES } from '../../src/virtual/jobs/os/templates.mjs';
import { linux } from '../../src/virtual/os/kernel.mjs';
import { createRecordsAdapter, createProjects } from '../../src/virtual/projects/kit.mjs';
import { DEFINITIONS } from '../../src/virtual/projects/index.mjs';
import { play } from '../../src/virtual/tools/browser-check/jobs.mjs';
import { wasmEngine } from './support/wasm-engine.mjs';

const COUNT = Number(process.env.SAVE_SEEDS ?? 150);
const FIRST = Number(process.env.SAVE_FIRST ?? 1);
const random = seed => { let x = (seed * 2654435761) >>> 0 || 1; return n => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x % n; }; };
const ODD = [null, true, -1, 1e9, 1.5, '', '/', '../../x', '__proto__', 'constructor', 'x\u0000y', [], {}, [null], { __proto__x: 1 }, 'あ'.repeat(50)];

function damage(text, next) {
  const root = JSON.parse(text);
  const spots = [];
  const visit = value => { for (const key of Object.keys(value)) { spots.push([value, key]); if (value[key] && typeof value[key] === 'object') visit(value[key]); } };
  visit(root);
  const [parent, key] = spots[next(spots.length)];
  const kind = next(4);
  if (kind === 0) { if (Array.isArray(parent)) parent.splice(Number(key), 1); else delete parent[key]; }
  else if (kind === 1) { const [other, name] = spots[next(spots.length)]; parent[key] = structuredClone(other[name]); }
  else if (kind === 2 && Array.isArray(parent)) parent.push(structuredClone(parent[key]));
  else parent[key] = ODD[next(ODD.length)];
  return JSON.stringify(root);
}
function attack(name, text, use) {
  test(`${name}: 壊れた保存データ ${COUNT} 通り`, () => {
    let refused = 0;
    for (let seed = FIRST; seed < FIRST + COUNT; seed += 1) {
      const broken = damage(text, random(seed));
      try { if (!use(broken)) refused += 1; } catch (error) { assert.fail(`seed ${seed}: ${error.stack}`); }
    }
    assert.ok(refused > 0);
    for (const broken of ['', 'null', '[]', '{', text.slice(0, -5), '"x"']) assert.equal(use(broken), false, broken.slice(0, 9));
  });
}

for (const [name, template, lines] of [
  ['仮想 Linux', OS_TEMPLATES[0], ['ls -laR /home /etc', 'ps aux; systemctl --no-pager list-units; df -h; id', 'echo x > ~/new; cat ~/new']],
  ['Git', GIT_TEMPLATES[0], ['git status', 'git log --oneline --all --graph', 'git add -A', 'git commit -m x', 'git fetch', 'git stash list']],
]) {
  const { task, cases, solution } = template.generate(1);
  const adapter = createWorkspaceAdapter(task, cases, { system: linux });
  attack(name, play(adapter, solution.answer), broken => {
    if (!adapter.valid(broken)) return false;
    let state = broken;
    for (const line of lines) state = adapter.command(state, line).state;
    adapter.evaluate(state);
    return true;
  });
}

const SETUP = 'CREATE TABLE a (id INTEGER PRIMARY KEY, n TEXT); INSERT INTO a VALUES (1, \'x\'); CREATE VIEW v AS SELECT n FROM a';
const bench = createWorkbench(wasmEngine, { one: { setup: SETUP } });
bench.backup('控え');
bench.execute("INSERT INTO a VALUES (2, 'y')");
attack('データベース管理', bench.save().data, broken => {
  const target = createWorkbench(wasmEngine, { other: { setup: SETUP } });
  const { code } = target.load(broken);
  if (code !== 'OK') { assert.equal(target.list().current, 'other'); assert.equal(target.execute('SELECT * FROM a').code, 'OK'); target.close(); return false; }
  target.list(); target.catalog(); target.er(); target.history(); target.compare(); target.restoreBackup(1); target.execute('SELECT 1'); target.save(); target.close();
  return true;
});

const projects = createProjects(DEFINITIONS, { engine: wasmEngine, system: linux });
const artifacts = projects.npcArtifacts('LP-05', 1);
for (const { key } of projects.list().find(item => item.key === 'LP-05').steps) {
  const { data: job } = projects.open('LP-05', key, artifacts, 1);

  const submission = job.kind === 'sql' ? job.solution.answer : play(projects.adapterFor(job), job.solution.answer);
  if (job.kind === 'records') {
    attack('業務の記録', submission, broken => { const records = createRecordsAdapter(job); if (!records.valid(broken)) return false; records.evaluate(broken); return true; });
  }
  artifacts.push(projects.deliver('LP-05', key, artifacts, submission, 1).data.artifact);
}
