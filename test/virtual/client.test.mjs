// 画面側の窓口を、偽の Worker で確かめる。実物の Worker は tools/browser-check で確かめる。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSqlClient } from '../../src/virtual/browser/sql-client.mjs';

const sleep = milliseconds => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
function withWorker(reply) {
  const made = [];
  globalThis.Worker = class {
    constructor() { this.seen = []; made.push(this); }
    postMessage(message) { this.seen.push(message.method); reply(this, message, result => this.onmessage?.({ data: { id: message.id, result } })); }
    terminate() { this.ended = true; }
  };
  return { made, client: createSqlClient({ workerUrl: 'x', wasmUrl: 'data:,', timeout: 100 }) };
}

test('タブが止まっていて時計が大きく遅れても、答えを受け取る', async () => {
  const late = withWorker((worker, { method }, answer) => { if (method === 'start') answer({ code: 'OK' }); else { setTimeout(answer, 1350, { code: 'OK' }); setTimeout(sleep, 0, 1300); } });
  assert.equal((await late.client.execute('SELECT 1')).code, 'OK');
  assert.equal(late.made.length, 1);
});
test('答えない Worker は捨て、確定済みの状態を渡して作り直す', async () => {
  const { made, client } = withWorker((worker, { method, args }, answer) => {
    if (['start', 'restore'].includes(method)) answer({ code: 'OK' });
    else if (args[0] !== 'stuck') answer({ code: 'OK', checkpoint: { rows: 1 } });
  });
  assert.deepEqual(await client.execute('a'), { code: 'OK' });
  assert.deepEqual(await client.execute('stuck'), { code: 'WORKER_TIMEOUT', restarted: true });
  assert.equal(made[0].ended, true);
  assert.deepEqual(await client.execute('b'), { code: 'OK' });
  assert.deepEqual(made[1].seen, ['start', 'restore', 'execute']);
  client.close();
  assert.equal((await client.execute('c')).code, 'CLOSED');
});
test('実行中の SQL と待っている SQL を止め、最後に確定した状態から続ける', async () => {
  const { made, client } = withWorker((worker, { method, args }, answer) => {
    if (['start', 'restore'].includes(method)) answer({ code: 'OK' });
    else if (args[0] !== 'long') answer({ code: 'OK', checkpoint: { rows: 2 } });
  });
  assert.equal(client.cancel(), false);
  await client.execute('a');
  const [running, waiting] = [client.execute('long'), client.execute('next')];
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(client.cancel(), true);
  assert.deepEqual([await running, await waiting], [{ code: 'CANCELLED', restarted: true }, { code: 'CANCELLED' }]);
  assert.equal(made[0].ended, true);
  assert.deepEqual(await client.execute('b'), { code: 'OK' });
  assert.deepEqual(made[1].seen, ['start', 'restore', 'execute']);
  const last = client.execute('long');
  await new Promise(resolve => setTimeout(resolve, 20));
  client.close();
  assert.equal((await last).code, 'CANCELLED');
});
