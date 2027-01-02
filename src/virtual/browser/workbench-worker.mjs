// データベース管理 API（db/workbench.mjs）を動かす Worker。画面からは createSqlClient の call で使う。
//   const client = createSqlClient({ workerUrl: '…/workbench-worker.mjs', wasmUrl });
//   await client.call('open', { shop: { title: '店舗', setup } });
//   await client.call('catalog');
import { createClock, createWasmEngine } from '../db/engine-wasm.mjs';
import { createWorkbench } from '../db/workbench.mjs';

let engine;
let bench;
const READ_ONLY = ['list', 'history', 'transaction', 'plan', 'preview', 'catalog', 'er', 'diagram', 'definitions', 'indexes', 'records', 'exportCsv', 'backups', 'compare', 'verify', 'save'];

self.onmessage = async ({ data: { id, method, args } }) => {
  let result;
  try {
    if (method === 'start') {
      engine = await createWasmEngine({ wasm: args[0], now: createClock(() => performance.now()) });
      bench = createWorkbench(engine);
      result = { code: 'OK', version: engine.version };
    } else if (method === 'open') { const next = createWorkbench(engine, args[0]); bench.close(); bench = next; result = { code: 'OK' }; }
    else if (method === 'restore') result = bench.load(args[0]); // 強制停止のあと、最後の状態に戻す
    else if (method !== 'close' && Object.hasOwn(bench, method)) result = bench[method](...args);
    else result = { code: 'UNKNOWN_METHOD' };
    if (method !== 'start' && !READ_ONLY.includes(method)) { const saved = bench.save(); if (saved.code === 'OK') result = { ...result, checkpoint: saved.data }; }
  } catch (error) {
    result = { code: 'ENGINE_ERROR', message: String(error?.message ?? error) };
  }
  self.postMessage({ id, result });
};
