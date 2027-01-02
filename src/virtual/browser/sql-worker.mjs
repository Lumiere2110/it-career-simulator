// SQL を動かす Worker。画面とは sql-client.mjs を通して JSON だけをやり取りする。
import { createDatabase } from '../db/database.mjs';
import { createClock, createWasmEngine } from '../db/engine-wasm.mjs';
import { erModel } from '../db/er.mjs';
import { evaluateSqlTask } from '../adapter.mjs';
import { databaseExtension } from '../training/evaluate-database.mjs';

let engine;
let database;

// 強制停止に備えて、変更の後の状態を一緒に返す。取引中は、取引の前の状態のままにする。
const checkpoint = () => { const { code, dump } = database.dump(); return code === 'OK' ? dump : undefined; };

const methods = {
  async start(wasm) {
    engine = await createWasmEngine({ wasm, now: createClock(() => performance.now()) });
    database = createDatabase(engine);
    return { code: 'OK', version: engine.version };
  },
  reset(setup) {
    const next = createDatabase(engine);
    const result = setup ? next.execute(setup) : { code: 'OK' };
    if (result.code !== 'OK') { next.close(); return { code: result.code }; }
    database.close();
    database = next;
    return { code: 'OK', checkpoint: checkpoint() };
  },
  execute(sql, params) {
    const result = database.execute(sql, params);
    return { ...result, checkpoint: result.results.some(item => item.kind !== 'query') ? checkpoint() : undefined };
  },
  schema: () => ({ code: 'OK', schema: database.schema() }),
  er: () => ({ code: 'OK', model: erModel(database.schema()) }),
  dump: () => database.dump(),
  restore(dump) {
    const result = database.restore(dump);
    return { ...result, checkpoint: result.code === 'OK' ? checkpoint() : undefined };
  },
  evaluate: (cases, submission, publicOnly) => ({ code: 'OK', report: evaluateSqlTask(cases, submission, engine, publicOnly, databaseExtension) }),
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
