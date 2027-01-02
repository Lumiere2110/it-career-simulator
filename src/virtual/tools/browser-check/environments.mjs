// ふつうと違う条件での確認。
//   node src/virtual/tools/browser-check/environments.mjs "<ブラウザー>" <hidden | phone | soak | crowd | slow | small | starved> [秒] [操作]
//   hidden: 隠れたタブで check.mjs の全項目と、Worker の強制停止
//   phone:  スマートフォン相当の画面と、遅い CPU（Chrome だけ。実機ではない）
//   soak:   休まず操作を続け、遅くなったりメモリが増え続けたりしないか。操作は command,sql,bench,job,restart から選べる（none は何もしない）
//   crowd:  SQL の Worker を同時にたくさん開く
//   slow:   ブラウザーの全プロセスを1つの CPU コアだけで動かし、check.mjs の全項目（Windows だけ）
//   small:  メモリの少ない端末向けの設定と、小さい JavaScript のメモリで check.mjs の全項目（Chrome だけ）
//   starved: SQL のエンジンに必要なメモリが取れないとき、止まらずに失敗を返すか（Chrome だけ）
import { close, finished, giveUp, show, url } from './host.mjs';
import { launch, oneCore, processMemory } from './remote.mjs';

const [browser, kind, seconds = '45', only = 'command,sql,bench,job,restart'] = process.argv.slice(2);
const does = name => only.split(',').includes(name);
const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const blank = new URL('/src/virtual/tools/browser-check/blank.html', url).href;
let good = true;
const say = (passed, text) => { good &&= passed; console.log(`${passed ? '成功' : '失敗'} ${text}`); };

const kinds = {
  async hidden(app) {
    const page = await app.open(blank);
    const check = await app.open(url);
    await (await app.open(blank)).front();
    await sleep(300);
    say(await check.run(() => document.visibilityState) === 'hidden', '確認のタブが隠れている');
    const report = await finished;
    good = Boolean(report) && show(report) && good;
    const stuck = await page.run(async () => {
      const { createSqlClient } = await import('/src/virtual/browser/sql-client.mjs');
      const client = createSqlClient({ workerUrl: '/src/virtual/browser/sql-worker.mjs', wasmUrl: '/src/virtual/db/vendor/sqlite3.wasm', timeout: 3000 });
      await client.reset('CREATE TABLE a (n); INSERT INTO a VALUES (1)');
      const started = performance.now();
      const { code, restarted } = await client.execute("SELECT instr(printf('%0900000d', 0), printf('%0450000d', 1))");
      const ms = Math.round(performance.now() - started);
      return { state: document.visibilityState, code, restarted, ms, rows: (await client.execute('SELECT count(*) FROM a')).results[0].rows };
    });
    say(stuck.state === 'hidden' && stuck.code === 'WORKER_TIMEOUT' && stuck.restarted && stuck.rows[0][0] === 1 && stuck.ms < 20_000, `隠れたタブで強制停止と復帰 ${JSON.stringify(stuck)}`);
  },

  async phone(app) {
    let workers = 0;
    let refused = 0;
    const rate = 6;
    const page = await app.open(url, async (command, sessionId) => {
      await command('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
      await command('Emulation.setTouchEmulationEnabled', { enabled: true });
      await command('Emulation.setCPUThrottlingRate', { rate });
      app.listen(message => {
        if (message.method !== 'Target.attachedToTarget' || message.sessionId !== sessionId) return;
        workers += 1;
        const more = { sessionId: message.params.sessionId };
        app.send('Emulation.setCPUThrottlingRate', { rate }, more).catch(() => { refused += 1; }).finally(() => app.send('Runtime.runIfWaitingForDebugger', {}, more));
      });
      await command('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    });
    const report = await finished;
    good = Boolean(report) && show(report) && good;
    console.log(`     画面の処理は ${rate} 倍遅くした。Worker ${workers} 個のうち、遅くできなかったもの ${refused} 個`);
    const blocks = await page.run(async () => {
      const [{ createRuntime }, { linux }] = await Promise.all([import('/src/virtual/runtime.mjs'), import('/src/virtual/os/kernel.mjs')]);
      const runtime = createRuntime({ scenarios: [{ id: 's', version: 1, cwd: '/home/mio', files: { '/home/mio/a': ('a'.repeat(200) + '\n').repeat(300) }, system: { users: [{ name: 'mio', uid: 1000, groups: ['sudo'] }] }, tasks: {} }], system: linux });
      return ['ls -la; cat a | wc -l; ps aux', 'sort a | uniq -c | sed "s/a/b/g" | wc -c', 'while true; do :; done', 'while true; do tar -czf t.tgz a; done', 'x=$(cat a); while true; do case $x in *b) break;; esac; done', 'x=$(cat a); while true; do echo $x > /dev/null; done'].map(line => {
        const { data: { sessionId } } = runtime.createSession('s', 1);
        const started = performance.now();
        const { code } = runtime.execute(sessionId, 0, line);
        return { line, code, ms: Math.round(performance.now() - started) };
      });
    });
    for (const { line, code, ms } of blocks) say(ms < (code === 'OK' ? 500 : 10_000), `画面が止まる時間 ${ms}ms ${code} ${line}`);
  },

  async soak(app) {
    const page = await app.open(blank);
    const memory = async () => {
      if (!page.command) return null;
      await page.command('HeapProfiler.collectGarbage');
      const { usedSize } = await page.command('Runtime.getHeapUsage');
      return Math.round(usedSize / 1024);
    };
    await page.run(async only => {
      const does = Object.fromEntries(only.split(',').map(name => [name, true]));
      const [{ createSqlClient }, { createWorkspaceAdapter }, { createJob }, { linux }] = await Promise.all([import('/src/virtual/browser/sql-client.mjs'), import('/src/virtual/adapter.mjs'), import('/src/virtual/jobs/index.mjs'), import('/src/virtual/os/kernel.mjs')]);
      const wasmUrl = '/src/virtual/db/vendor/sqlite3.wasm';
      const sql = createSqlClient({ workerUrl: '/src/virtual/browser/sql-worker.mjs', wasmUrl, timeout: 1500 });
      const bench = createSqlClient({ workerUrl: '/src/virtual/browser/workbench-worker.mjs', wasmUrl });
      await sql.reset('CREATE TABLE a (id INTEGER PRIMARY KEY, n TEXT)');
      await bench.call('open', { shop: { setup: 'CREATE TABLE a (id INTEGER PRIMARY KEY, n TEXT)' } });
      const job = createJob('X-OS-01', 1);
      const adapter = createWorkspaceAdapter(job.task, job.cases, { system: linux });
      let state = adapter.create();
      const counts = { command: 0, sql: 0, bench: 0, restart: 0, job: 0 };
      let round = 0;
      const wrong = [];
      const need = (ok, what) => { if (!ok && wrong.length < 5) wrong.push(what); };
      globalThis.work = async milliseconds => {
        const end = performance.now() + milliseconds;
        const slow = { command: 0, sql: 0, bench: 0 };
        const timed = async (name, action) => { const from = performance.now(); const result = await action(); counts[name] += 1; slow[name] = Math.max(slow[name], Math.round(performance.now() - from)); return result; };
        while (performance.now() < end) {
          round += 1;
          if (does.none) { await new Promise(resolve => setTimeout(resolve, 200)); continue; }
          if (does.command) for (const line of [`echo ${round} > ~/n${round}; cat ~/n${round}; rm ~/n${round}`, 'ls -la ~; ps aux; df -h', 'history | tail -3']) { const done = await timed('command', () => adapter.command(state, line)); need(done.code === 'OK', `${line}: ${done.code} ${done.subject}`); state = done.state; }
          const id = round % 200;
          if (does.sql) need((await timed('sql', () => sql.execute(`INSERT INTO a VALUES (${id}, 'x${round}') ON CONFLICT (id) DO UPDATE SET n = excluded.n; SELECT count(*) FROM a`))).code === 'OK', 'sql');
          if (does.bench) need((await timed('bench', () => bench.call('execute', `BEGIN; INSERT INTO a (n) VALUES ('${round}'); DELETE FROM a WHERE id < (SELECT max(id) FROM a) - 50; COMMIT`))).code === 'OK', 'bench');
          if (does.job && round % 50 === 0) { adapter.evaluate(state); const other = createJob(`X-OS-${String(round / 50 % 20 + 1).padStart(2, '0')}`, round); createWorkspaceAdapter(other.task, other.cases, { system: linux }).create(); counts.job += 1; }
          if (does.restart && (round % 400 === 0 || only === 'restart')) {
            need((await sql.execute("SELECT instr(printf('%0900000d', 0), printf('%0450000d', 1))")).restarted, 'restart');
            const { code, results } = await sql.execute('SELECT count(*) FROM a');
            need(code === 'OK' && results[0].rows[0][0] === (does.sql ? Math.min(round, 200) : 0), `restored ${JSON.stringify(results)}`);
            counts.restart += 1;
          }
        }
        return { counts: { ...counts }, slow, saved: Math.round(state.length / 1024), wrong };
      };
    }, only);
    const parts = Math.max(6, Math.round(Number(seconds) / 100));
    const seen = [];
    for (let n = 0; n < parts; n += 1) {
      const part = await page.run(milliseconds => globalThis.work(milliseconds), Number(seconds) * 1000 / parts);
      const used = processMemory(app.pid);
      seen.push({ ...part, heap: await memory(), whole: used?.whole });
      console.log(`     ${n + 1}/${parts} 操作 ${JSON.stringify(part.counts)} 最長 ${JSON.stringify(part.slow)}ms 保存 ${part.saved}KB JavaScript ${seen.at(-1).heap ?? '-'}KB 全体 ${seen.at(-1).whole ?? '-'}MB ${JSON.stringify(used?.kinds ?? {})}`);
    }
    const last = seen.at(-1);
    say(last.wrong.length === 0, `続けた操作がすべて成功 ${last.wrong.join(' / ')}`);
    if (last.heap) say(last.heap < seen[1].heap * 1.3 + 1024, `メモリが増え続けない ${seen.map(item => item.heap).join(' → ')}KB`);
    if (last.whole) say(last.whole < seen[1].whole * 1.3 + 50, `ブラウザー全体のメモリが増え続けない ${seen.map(item => item.whole).join(' → ')}MB`);
    const middle = list => list.map(item => item.whole).sort((a, b) => a - b)[Math.floor(list.length / 2)];
    const third = Math.floor(parts / 3);
    if (last.whole && parts >= 12) console.log(`     全体のメモリの中央値 前 ${middle(seen.slice(0, third))} → 中 ${middle(seen.slice(third, -third))} → 後 ${middle(seen.slice(-third))}MB`);
    if (does('command')) say(last.counts.command - seen.at(-2).counts.command > (seen[1].counts.command - seen[0].counts.command) * 0.5, `遅くならない（区間ごとの命令 ${seen.map((item, n) => item.counts.command - (seen[n - 1]?.counts.command ?? 0)).join('、')}）`);
  },

  async crowd(app) {
    const page = await app.open(blank);
    const result = await page.run(async () => {
      const { createSqlClient } = await import('/src/virtual/browser/sql-client.mjs');
      const clients = Array.from({ length: 24 }, () => createSqlClient({ workerUrl: '/src/virtual/browser/sql-worker.mjs', wasmUrl: '/src/virtual/db/vendor/sqlite3.wasm', timeout: 15_000 }));
      const codes = {};
      await Promise.all(clients.map(async (client, n) => { await client.reset(`CREATE TABLE a (n); INSERT INTO a VALUES (${n})`); const { code, results } = await client.execute("SELECT n, length(group_concat(printf('%050000d', value))) FROM a, (WITH RECURSIVE r (value) AS (SELECT 1 UNION ALL SELECT value + 1 FROM r WHERE value < 15) SELECT value FROM r)"); const key = code === 'OK' && results[0].rows[0][0] === n ? 'OK' : code; codes[key] = (codes[key] ?? 0) + 1; client.close(); }));
      return codes;
    });
    say(result.OK === 24, `SQL の Worker を 24 個同時に開く ${JSON.stringify(result)}`);
  },

  async slow(app) {
    oneCore(app.pid);
    await app.open(url);
    const report = await finished;
    good = Boolean(report) && show(report) && good;
  },

  async small(app) {
    await app.open(url);
    const report = await finished;
    good = Boolean(report) && show(report) && good;
  },

  async starved(app) {
    const page = await app.open(blank);
    const result = await page.run(async () => {
      const { createSqlClient } = await import('/src/virtual/browser/sql-client.mjs');
      const client = createSqlClient({ workerUrl: '/src/virtual/browser/sql-worker.mjs', wasmUrl: '/src/virtual/db/vendor/sqlite3.wasm' });
      const codes = [];
      const started = performance.now();
      for (let n = 0; n < 3; n += 1) codes.push((await client.execute('SELECT 1')).code);
      return { codes, ms: Math.round(performance.now() - started) };
    });
    say(result.codes.every(code => code !== 'OK') && result.ms < 5000, `メモリが取れないとき、失敗を返す ${JSON.stringify(result)}`);
  },
};

// starved は、WASM が使えるメモリを 1 MiB にする。
const flags = { small: ['--enable-low-end-device-mode', '--js-flags=--max-old-space-size=64'], starved: ['--js-flags=--wasm-max-mem-pages=16'] };
const app = await launch(browser, flags[kind]);
setTimeout(giveUp, 100_000).unref();
try {
  console.log(app.name, kind);
  await kinds[kind](app);
} catch (error) { say(false, error.stack); } finally { app.stop(); close(); }
process.exit(good ? 0 : 1);
