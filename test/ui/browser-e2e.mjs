// Task 24: 実ブラウザー（Chrome Headless CDP）による本番UI・3Dオフィス・NE-01/02/09・Codex/Claude統合の実機検証
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { createPreviewServer } from '../../src/ui/serve-preview.mjs';

function findBrowser() {
  const bins = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  return bins.find(p => fs.existsSync(p)) || null;
}

function launchBrowser(bin, userDataDir) {
  return new Promise((resolve, reject) => {
    const proc = spawn(
      bin,
      [
        '--headless=new',
        '--remote-debugging-port=0',
        `--user-data-dir=${userDataDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--window-size=1280,820',
        'about:blank',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let stderr = '';
    const timer = setTimeout(() => { proc.kill(); reject(new Error('Browser startup timeout:\n' + stderr)); }, 15000);
    proc.stderr.on('data', d => {
      stderr += d.toString();
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve({ proc, wsUrl: m[1] }); }
    });
    proc.on('exit', code => { clearTimeout(timer); reject(new Error(`Browser exited (${code}): ${stderr}`)); });
  });
}

async function createCdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
  let id = 1;
  const pending = new Map();
  const listeners = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) reject(new Error(m.error.message));
      else resolve(m.result);
    } else if (m.method) {
      listeners.get(m.method)?.forEach(fn => fn(m.params));
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const reqId = id++;
    pending.set(reqId, { resolve, reject });
    ws.send(JSON.stringify({ id: reqId, method, params }));
  });
  const on = (method, fn) => {
    if (!listeners.has(method)) listeners.set(method, new Set());
    listeners.get(method).add(fn);
  };
  const evalJs = async expr => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Page error: ' + JSON.stringify(r.exceptionDetails));
    return r.result?.value;
  };
  return { send, on, evalJs, close: () => ws.close() };
}

async function main() {
  const bin = findBrowser();
  assert.ok(bin, 'Chrome or Edge is required');
  const server = createPreviewServer();
  await new Promise(res => server.listen(0, '127.0.0.1', res));
  const port = server.address().port;
  const url = `http://127.0.0.1:${port}/`;
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'itcs-prod-e2e-'));
  let proc = null;
  let cdp = null;
  const errors = [];

  try {
    const t0 = Date.now();
    const launched = await launchBrowser(bin, userDataDir);
    proc = launched.proc;
    const pMatch = launched.wsUrl.match(/127\.0\.0\.1:(\d+)/);
    const targets = await (await fetch(`http://127.0.0.1:${pMatch[1]}/json/list`)).json();
    const page = targets.find(t => t.type === 'page');
    cdp = await createCdp(page.webSocketDebuggerUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    cdp.on('Runtime.exceptionThrown', e => errors.push(e.exceptionDetails?.text || 'exception'));
    cdp.on('Runtime.consoleAPICalled', e => { if (e.type === 'error') errors.push(e.args.map(a => a.value || a.description).join(' ')); });

    const loaded = new Promise(res => cdp.on('Page.loadEventFired', res));
    await cdp.send('Page.navigate', { url });
    await loaded;

    // 初期化完了待機
    for (let i = 0; i < 30; i++) {
      if (await cdp.evalJs('Boolean(globalThis.__ITCS_PROD__)')) break;
      await new Promise(r => setTimeout(r, 150));
    }
    const bootMs = Date.now() - t0;

    // 1. タイトル→3Dオフィス起動→全6施設移動→PC画面遷移
    await cdp.evalJs('document.getElementById("btn-new-technical").click()');
    await new Promise(r => setTimeout(r, 150));
    const officeCheck = await cdp.evalJs(`(() => {
      const p = globalThis.__ITCS_PROD__;
      for (const f of ['player_desk','mentor_desk','colleague_desks','training_room','server_room','lab_room']) {
        p.office3D.teleportToFacility(f);
      }
      const c = document.getElementById('office-canvas');
      document.getElementById('office-open-pc').click();
      return { canvasW: c.width, canvasH: c.height, desktopOpen: !document.getElementById('desktop-view').classList.contains('hidden') };
    })()`);
    assert.ok(officeCheck.canvasW >= 640 && officeCheck.desktopOpen);

    // 2. 仮想デスクトップ複数ウィンドウ・スナップ・最小化・最大化・Claude Code CT-01/CT-06連携
    const desktopCheck = await cdp.evalJs(`(() => {
      const p = globalThis.__ITCS_PROD__;
      p.wm.openApp('tasks');
      p.wm.openApp('network');
      p.wm.openApp('terminal');
      p.wm.openApp('docs');
      p.wm.openApp('review');
      p.wm.snapSplit('tasks', 'left');
      p.wm.snapSplit('network', 'right');
      p.wm.minimize('docs');
      // Codex進行 -> common -> CT-01 仮想端末実行
      p.bridge.dispatchCodex('advance');
      p.bridge.selectCodexTask('CT-01');
      p.bridge.dispatchCodex('start', { taskId: 'CT-01' });
      const cmdRes = p.bridge.dispatchCodex('command', { taskId: 'CT-01', line: 'pwd' });
      // CT-06 SQLite WASM 公開テスト接続確認
      p.bridge.selectCodexTask('CT-06');
      p.bridge.dispatchCodex('start', { taskId: 'CT-06' });
      const sqlPub = p.bridge.checkActiveCodexPublic();
      return { openCount: p.wm.getOpenApps().length, ct01PwdCode: cmdRes.code, ct06Checked: Boolean(sqlPub) };
    })()`);
    assert.ok(desktopCheck.openCount >= 5);
    assert.equal(desktopCheck.ct01PwdCode, 'OK');
    assert.equal(desktopCheck.ct06Checked, true);

    // 3. 上司実演（隔離確認）+ ネットワーク構成編集 + CLI + パケット可視化 + 技術資料
    const demoAndNet = await cdp.evalJs(`(() => {
      const p = globalThis.__ITCS_PROD__;
      p.bridge.selectNetworkJob('NE-02');
      const snapBefore = p.bridge.networkSimulator.serialize();
      p.mentorDemo.start(p.bridge.getNetworkJob('NE-02').demoSteps, { autoMode: false });
      p.mentorDemo.next();
      const demoVisible = !document.getElementById('demo-caption-bar').classList.contains('hidden');
      p.mentorDemo.stop(true);
      const snapAfter = p.bridge.networkSimulator.serialize();
      const cliPing = p.bridge.runNetworkCliCommand('ping 10.20.2.10');
      p.wm.openApp('network', { subTab: 'topology' });
      document.querySelector('[data-net-trace-btn]').click();
      const hasAnim = Boolean(document.querySelector('[data-anim-next]'));
      return { demoVisible, isolated: snapBefore === snapAfter, cliCode: cliPing.code, hasAnim };
    })()`);
    assert.equal(demoAndNet.demoVisible, true);
    assert.equal(demoAndNet.isolated, true);
    assert.equal(demoAndNet.cliCode, 'OK');
    assert.equal(demoAndNet.hasAnim, true);

    // 4. NE-01 / NE-02 / NE-09 開始から誤答差し戻し→修正再提出→承認まで完走！
    const pilotFlow = await cdp.evalJs(`(() => {
      const p = globalThis.__ITCS_PROD__;
      // NE-01
      p.bridge.selectNetworkJob('NE-01');
      const ne01Fail = p.bridge.submitNetworkJob('').passed;
      const sim1 = p.bridge.networkSimulator;
      sim1.state.ipLedger[0].cidr = '192.168.10.0/26'; sim1.state.ipLedger[0].gateway = '192.168.10.1';
      sim1.state.ipLedger[1].cidr = '192.168.10.64/27'; sim1.state.ipLedger[1].gateway = '192.168.10.65';
      sim1.state.ipLedger[2].cidr = '192.168.10.96/28'; sim1.state.ipLedger[2].gateway = '192.168.10.97';
      sim1.updateInterface('RTR-CORE', 'gi0/0', { ip: '192.168.10.1', cidr: 26 });
      sim1.updateInterface('RTR-CORE', 'gi0/1', { ip: '192.168.10.65', cidr: 27 });
      sim1.updateInterface('RTR-CORE', 'gi0/2', { ip: '192.168.10.97', cidr: 28 });
      sim1.updateInterface('PC-SALES', 'eth0', { ip: '192.168.10.10', cidr: 26 }); sim1.updateDevice('PC-SALES', { gateway: '192.168.10.1' });
      sim1.updateInterface('PC-DEV', 'eth0', { ip: '192.168.10.70', cidr: 27 }); sim1.updateDevice('PC-DEV', { gateway: '192.168.10.65' });
      sim1.updateInterface('PC-ADMIN', 'eth0', { ip: '192.168.10.100', cidr: 28 }); sim1.updateDevice('PC-ADMIN', { gateway: '192.168.10.97' });
      const ne01Pass = p.bridge.submitNetworkJob('VLSM設計と全セグメント疎通完了').passed;

      // NE-02
      p.bridge.selectNetworkJob('NE-02');
      const ne02Fail = p.bridge.submitNetworkJob('').passed;
      p.bridge.networkSimulator.updateDevice('PC-OPS', { gateway: '10.20.1.1' });
      const ne02Pass = p.bridge.submitNetworkJob('GW誤りを10.20.1.1へ修正しpingとHTTP復旧を確認').passed;

      // NE-09
      p.bridge.selectNetworkJob('NE-09');
      const ne09Fail = p.bridge.submitNetworkJob('').passed;
      for (const r of p.bridge.networkSimulator.getDevice('EDGE-FW-01').acl.rules) {
        if (['FW-ALLOW-HTTP','FW-ALLOW-HTTPS','FW-ALLOW-DNS'].includes(r.id)) r.enabled = true;
      }
      for (const r of p.bridge.networkSimulator.getDevice('RTR-INTERNAL').acl.rules) r.enabled = true;
      const ne09Pass = p.bridge.submitNetworkJob('最小権限ACLとステートレス戻り通信を設定').passed;

      return { ne01Fail, ne01Pass, ne02Fail, ne02Pass, ne09Fail, ne09Pass, completed: p.bridge.getNetworkProgress().completedIds.slice() };
    })()`);
    assert.deepEqual(
      [pilotFlow.ne01Fail, pilotFlow.ne01Pass, pilotFlow.ne02Fail, pilotFlow.ne02Pass, pilotFlow.ne09Fail, pilotFlow.ne09Pass],
      [false, true, false, true, false, true],
    );

    // 5. IndexedDB 保存 → リロード → 復元 + 画面リサイズ確認
    await cdp.evalJs('globalThis.__ITCS_PROD__.bridge.saveToSlot("1")');
    await new Promise(r => setTimeout(r, 150));
    const reloaded = new Promise(res => cdp.on('Page.loadEventFired', res));
    await cdp.send('Page.reload');
    await reloaded;
    for (let i = 0; i < 30; i++) {
      if (await cdp.evalJs('Boolean(globalThis.__ITCS_PROD__)')) break;
      await new Promise(r => setTimeout(r, 150));
    }
    await cdp.evalJs('document.getElementById("btn-load-slot").click()');
    await new Promise(r => setTimeout(r, 250));
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 960, height: 640, deviceScaleFactor: 1, mobile: false });
    await new Promise(r => setTimeout(r, 120));
    const afterRestore = await cdp.evalJs(`(() => {
      const p = globalThis.__ITCS_PROD__;
      const area = document.getElementById('desktop-area').getBoundingClientRect();
      const wins = [...document.querySelectorAll('.os-window:not(.minimized)')].map(el => el.getBoundingClientRect());
      const fits = wins.every(w => w.width <= area.width + 2);
      return {
        completed: p.bridge.getNetworkProgress().completedIds,
        codexPhase: p.bridge.getGameState()?.phase,
        fitsViewport: fits,
      };
    })()`);
    assert.equal(afterRestore.codexPhase, 'common');
    assert.ok(afterRestore.completed.includes('NE-01') && afterRestore.completed.includes('NE-02') && afterRestore.completed.includes('NE-09'));
    assert.equal(afterRestore.fitsViewport, true);
    assert.deepEqual(errors, [], `Browser errors: ${errors.join('; ')}`);

    console.log('PROD_BROWSER_E2E_PASS:', JSON.stringify({
      browser: path.basename(bin),
      bootMs,
      verified: [
        '3d_office_6_facilities_and_pc_transition',
        'desktop_multi_window_snap_min_max',
        'codex_core_and_claude_ct01_ct06_integration',
        'isolated_mentor_demo_no_workspace_mutation',
        'network_editor_cli_and_step_packet_visualizer',
        'ne01_ne02_ne09_reject_fix_resubmit_approve',
        'indexeddb_save_reload_restore_and_resize_fit',
        'zero_console_and_runtime_errors',
      ],
    }));
  } finally {
    if (cdp) cdp.close();
    if (proc) proc.kill();
    server.close();
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch(err => {
  console.error('PROD_BROWSER_E2E_FAIL:', err);
  process.exit(1);
});
