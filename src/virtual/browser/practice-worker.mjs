// 追加実務（jobs/）と長期プロジェクト（projects/）の SQL を評価する Worker。画面からは createSqlClient の call で使う。
//   const client = createSqlClient({ workerUrl: '…/practice-worker.mjs', wasmUrl });
//   await client.evaluate(cases, submission, publicOnly);                       // DB の業務の評価
//   await client.call('openStep', 'LP-01', 'design', artifacts, seed);          // 工程の業務を作る
//   await client.call('deliver', 'LP-01', 'design', artifacts, submission, seed); // 評価し、成果物を受け取る
// 模範解答（solution）は画面に送らない。
import { evaluateSqlTask } from '../adapter.mjs';
import { createClock, createWasmEngine } from '../db/engine-wasm.mjs';
import { createJobChecks } from '../jobs/sql-checks.mjs';
import { linux } from '../os/kernel.mjs';
import { DEFINITIONS } from '../projects/index.mjs';
import { createProjects } from '../projects/kit.mjs';

let engine;
let extension;
let projects;

const methods = {
  async start(wasm) {
    engine = await createWasmEngine({ wasm, now: createClock(() => performance.now()) });
    extension = createJobChecks(engine);
    projects = createProjects(DEFINITIONS, { engine, system: linux });
    return { code: 'OK', version: engine.version };
  },
  evaluate: (cases, submission, publicOnly) => ({ code: 'OK', report: evaluateSqlTask(cases, submission, engine, publicOnly, extension) }),
  listProjects: () => ({ code: 'OK', data: projects.list() }),
  npcArtifacts: (project, seed) => ({ code: 'OK', data: projects.npcArtifacts(project, seed) }),
  openStep(project, step, artifacts, seed) {
    const { code, data, subject } = projects.open(project, step, artifacts, seed);
    return { code, ...(subject && { subject }), data: data && { kind: data.kind, task: data.task, cases: data.cases } };
  },
  deliver: (...args) => projects.deliver(...args),
};

self.onmessage = async ({ data: { id, method, args } }) => {
  let result;
  try {
    result = Object.hasOwn(methods, method) ? await methods[method](...args) : { code: 'UNKNOWN_METHOD' };
  } catch (error) {
    result = { code: 'ENGINE_ERROR', message: String(error?.message ?? error) };
  }
  self.postMessage({ id, result });
};
