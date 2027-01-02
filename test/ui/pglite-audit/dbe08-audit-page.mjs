function request(worker, job, args = [], timeout = 15000) {
  return new Promise((resolve, reject) => {
    let timer = setTimeout(() => {
      worker.terminate();
      finish(new Error('Worker request timeout'));
    }, timeout);
    let forceStarted;
    const finish = (error, result) => {
      clearTimeout(timer);
      worker.onmessage = worker.onerror = null;
      if (error) reject(error); else resolve(result);
    };
    worker.onmessage = ({ data }) => {
      if (data.started) {
        clearTimeout(timer);
        forceStarted = performance.now();
        timer = setTimeout(() => {
          worker.terminate();
          finish(null, { terminated: true, elapsed: performance.now() - forceStarted });
        }, 250);
      } else finish(data.error ? new Error(data.error) : null, data.result);
    };
    worker.onerror = event => finish(new Error(event.message));
    worker.postMessage({ job, args });
  });
}

const report = { browser: navigator.userAgent };
let worker;
try {
  const outside = await (await fetch('/outside.json')).json();
  worker = new Worker('/worker.mjs', { type: 'module' });
  report.memory = await request(worker, 'start');
  const before = (await indexedDB.databases()).map(item => item.name).sort();
  report.isolation = await request(worker, 'external', [outside]);
  report.permissions = await request(worker, 'permissions');
  report.statementTimeout = await request(worker, 'statementTimeout');
  report.force = await request(worker, 'force');
  worker = new Worker('/worker.mjs', { type: 'module' });
  await request(worker, 'start');
  report.recovery = await request(worker, 'afterRestart');
  const after = (await indexedDB.databases()).map(item => item.name).sort();
  report.storageUnchanged = JSON.stringify(before) === JSON.stringify(after);
} catch (error) {
  report.error = String(error.stack ?? error);
} finally { worker?.terminate(); }
await fetch('/report', { method: 'POST', body: JSON.stringify(report) });
