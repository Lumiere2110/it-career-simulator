// ブラウザーを外から操作する。Chrome は DevTools Protocol、Firefox は WebDriver BiDi を使う。
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const until = (stream, pattern) => new Promise((resolve, reject) => {
  let seen = '';
  setTimeout(() => reject(new Error('ブラウザーにつながりません: ' + seen.slice(-300))), 20_000).unref();
  stream.on('data', part => { seen += part; const found = pattern.exec(seen); if (found) resolve(found[1]); });
});
async function connect(address) {
  const socket = new WebSocket(address);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error('つながりません: ' + address)); });
  const waiting = new Map();
  const listeners = [];
  let number = 0;
  // パソコンのスリープやブラウザーの異常終了で切れると、返事は二度と来ない。待っている分を失敗にする。
  let lost = null;
  socket.onclose = () => { lost = new Error('ブラウザーとの通信が切れました'); waiting.forEach(({ reject }) => reject(lost)); waiting.clear(); };
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id === undefined || !waiting.has(message.id)) { listeners.forEach(listen => listen(message)); return; }
    const { resolve, reject } = waiting.get(message.id);
    waiting.delete(message.id);
    if (message.error) reject(new Error(JSON.stringify(message.error) + (message.message ?? ''))); else resolve(message.result);
  };
  return { listen: action => listeners.push(action), send: (method, params = {}, more = {}) => new Promise((resolve, reject) => { if (lost) { reject(lost); return; } number += 1; waiting.set(number, { resolve, reject }); socket.send(JSON.stringify({ id: number, method, params, ...more })); }) };
}

// 起動したブラウザーを1つの CPU コアに限る。あとから増えるプロセスにも引き継がれる。Windows だけ。
export function oneCore(pid) {
  const { stdout } = spawnSync('powershell', ['-NoProfile', '-Command', `$ids = @(${pid}) + @(Get-CimInstance Win32_Process -Filter 'ParentProcessId=${pid}' | ForEach-Object ProcessId); foreach ($id in $ids) { $p = Get-Process -Id $id -ErrorAction SilentlyContinue; if ($p) { $p.ProcessorAffinity = [IntPtr]4; $p.ProcessorAffinity } }`], { encoding: 'utf8' });
  const masks = stdout.trim().split(/\s+/);
  if (!masks.length || masks.some(mask => mask !== '4')) throw new Error('CPU を限れません: ' + stdout);
}

// 起動したブラウザーの全プロセスが使っているメモリ（MB）と、種類ごとの内訳。SQL の WASM と Worker は renderer に入る。Windows だけ。
export function processMemory(pid) {
  if (process.platform !== 'win32') return null;
  const { stdout } = spawnSync('powershell', ['-NoProfile', '-Command', `$all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, PrivatePageCount, CommandLine; $ids = @(${pid}); do { $n = $ids.Count; $ids = @($ids) + @($all | Where-Object { $ids -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId } | ForEach-Object ProcessId) } while ($ids.Count -gt $n); $all | Where-Object { $ids -contains $_.ProcessId } | ForEach-Object { $kind = if ($_.CommandLine -match '--utility-sub-type=(\\w+)') { $matches[1] } elseif ($_.CommandLine -match '--type=([\\w-]+)') { $matches[1] } else { 'main' }; $kind + ' ' + $_.PrivatePageCount }`], { encoding: 'utf8' });
  const kinds = {};
  for (const line of stdout.trim().split(/\r?\n/)) { const [kind, bytes] = line.split(' '); kinds[kind] = (kinds[kind] ?? 0) + Number(bytes) / 1024 / 1024; }
  const whole = Math.round(Object.values(kinds).reduce((sum, size) => sum + size, 0));
  for (const kind of Object.keys(kinds)) kinds[kind] = Math.round(kinds[kind]);
  return { whole, kinds };
}

export async function launch(browser, extra = []) {
  const profile = mkdtempSync(join(tmpdir(), 'browser-env-'));
  const firefox = /firefox/i.test(browser);
  const child = spawn(browser, [...(firefox ? ['--headless', '--no-remote', '--profile', profile] : ['--headless=new', '--no-first-run', '--disable-extensions', `--user-data-dir=${profile}`]), '--remote-debugging-port=0', ...extra, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const address = await until(child.stderr, /(ws:\/\/\S+)/);
  const { send, listen } = await connect(firefox ? address.replace(/\/?$/, '/session') : address);
  const stop = () => { if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); else child.kill(); };
  // run は、ページの中で関数を動かして、JSON で表せる結果を返す。
  const source = (action, args) => `(async () => JSON.stringify(await (${action})(...${JSON.stringify(args)})) ?? 'null')()`;
  if (firefox) {
    await send('session.new', { capabilities: {} });
    return {
      name: 'Firefox', pid: child.pid, stop, send,
      async open(url) {
        const { context } = await send('browsingContext.create', { type: 'tab' });
        await send('browsingContext.navigate', { context, url, wait: 'complete' });
        return {
          front: () => send('browsingContext.activate', { context }),
          async run(action, ...args) {
            const done = await send('script.evaluate', { expression: source(action, args), target: { context }, awaitPromise: true });
            if (done.type !== 'success') throw new Error(done.exceptionDetails.text);
            return JSON.parse(done.result.value);
          },
        };
      },
    };
  }
  return {
    name: 'Chrome', pid: child.pid, stop, send, listen,
    async open(url, prepare = async () => {}) {
      const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      const command = (method, params) => send(method, params, { sessionId });
      await command('Page.enable');
      await prepare(command, sessionId);
      await command('Page.navigate', { url });
      const tab = {
        command, front: () => send('Target.activateTarget', { targetId }),
        async run(action, ...args) {
          const { result, exceptionDetails } = await command('Runtime.evaluate', { expression: source(action, args), awaitPromise: true, returnByValue: true });
          if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
          return JSON.parse(result.value);
        },
      };
      return tab;
    },
  };
}
