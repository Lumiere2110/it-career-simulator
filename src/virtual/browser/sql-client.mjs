// 画面から SQL を使う窓口。呼び出しは1件ずつ順に処理し、すべて Promise を返す。
//
//   const client = createSqlClient({ workerUrl, wasmUrl });
//   await client.reset(setupSql);            初期データを入れ直す
//   await client.execute('SELECT ...');      → { code, results, inTransaction, notes }
//   await client.evaluate(cases, sql, true); → 評価結果
//
// SQLite 自身の時間制限で止まらないときは、Worker を捨てて作り直し、最後に確定した状態に戻す。

export function createSqlClient({ workerUrl, wasmUrl, timeout = 5000, evaluateTimeout = 20000 }) {
  let worker = null;
  let saved;
  let number = 0;
  let queue = Promise.resolve();
  let closed = false;

  function send(method, args, milliseconds) {
    return new Promise(resolve => {
      const id = number += 1;
      const current = worker;
      const finish = result => {
        clearTimeout(timer);
        current.onmessage = current.onerror = null;
        resolve(result);
      };
      // タブが隠れたり端末が眠ったりすると、時計も Worker も止まる。大きく遅れて鳴ったときは、1度だけ待ち直す。
      let timer;
      const wait = retry => {
        const started = performance.now();
        timer = setTimeout(() => {
          if (retry && performance.now() - started > milliseconds + 1000) wait(false);
          else finish({ code: 'WORKER_TIMEOUT' });
        }, milliseconds);
      };
      wait(true);
      current.onmessage = ({ data }) => { if (data.id === id) finish(data.result); };
      current.onerror = () => finish({ code: 'WORKER_ERROR' });
      current.postMessage({ id, method, args });
    });
  }

  async function start() {
    const response = await fetch(wasmUrl);
    if (!response.ok) return { code: 'ENGINE_UNAVAILABLE' };
    const wasm = await response.arrayBuffer();
    worker = new Worker(workerUrl, { type: 'module' });
    const started = await send('start', [wasm], 20000);
    const ready = started.code === 'OK' && saved ? await send('restore', [saved], 20000) : started;
    if (ready.code !== 'OK') stop();
    return ready;
  }
  function stop() { worker?.terminate(); worker = null; }

  async function call(method, args) {
    if (closed) return { code: 'CLOSED' };
    if (!worker) {
      const ready = await start().catch(error => ({ code: 'ENGINE_UNAVAILABLE', message: String(error?.message ?? error) }));
      if (ready.code !== 'OK') return ready;
    }
    const { checkpoint, ...result } = await send(method, args, method === 'evaluate' ? evaluateTimeout : timeout);
    if (checkpoint) saved = checkpoint;
    if (!['WORKER_TIMEOUT', 'WORKER_ERROR'].includes(result.code)) return result;
    stop();
    return { ...result, restarted: true };
  }
  const enqueue = method => (...args) => {
    const result = queue.then(() => call(method, args));
    queue = result.catch(() => {});
    return result;
  };

  return {
    reset: enqueue('reset'), execute: enqueue('execute'), schema: enqueue('schema'), er: enqueue('er'),
    // workbench-worker.mjs の操作など、上にない名前で呼ぶとき
    call: (method, ...args) => enqueue(method)(...args),
    dump: enqueue('dump'), restore: enqueue('restore'), evaluate: enqueue('evaluate'),
    close() { closed = true; stop(); },
  };
}
