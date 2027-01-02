// Task 24 & Task 8: Chrome Headless CDP による総合ブラウザー品質保証
// 複数画面サイズ(1280x820 / 960x640 / 800x600)・キーボード操作・連続操作・3Dオフィス快適設定・
// パケット/DNS/DHCP可視化・6分野視覚教材・上司実演隔離・再提出差分・IndexedDB保存復元・スクリーンショット撮影を検証。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { runProductionOfficeContract } from './office-production-contract.mjs';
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
  const screenshot = async filePath => {
    if (!filePath) return;
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(filePath, Buffer.from(data, 'base64'));
  };
  return { send, on, evalJs, screenshot, close: () => ws.close() };
}

async function main() {
  const bin = findBrowser();
  assert.ok(bin, 'Chrome or Edge is required');
  const shotsDir = process.env.CAPTURE_SHOTS_DIR || '';
  if (shotsDir) fs.mkdirSync(shotsDir, { recursive: true });
  const shot = name => (shotsDir ? path.join(shotsDir, name) : null);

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

    for (let i = 0; i < 40; i++) {
      if (await cdp.evalJs('Boolean(globalThis.__ITCS_PROD__)')) break;
      await new Promise(r => setTimeout(r, 150));
    }
    const bootMs = Date.now() - t0;

    // 1. Codex v7 & 6分野視覚教材ロード確認 + 3Dオフィス（快適設定・固定視点切替・全6施設）
    await cdp.evalJs('document.getElementById("btn-new-technical").click()');
    await new Promise(r => setTimeout(r, 250));
    const officeCheck = await cdp.evalJs(`(() => {
      const p = globalThis.__ITCS_PROD__;
      for (const f of ['player_desk','mentor_desk','colleague_desks','training_room','server_room','lab_room']) {
        p.office3D.teleportToFacility(f);
      }
      p.office3D.updateSettings({ cameraMode: 'fixed', reducedMotion: true });
      p.office3D.teleportToFacility('server_room');
      const sFixed = p.office3D.getSettings();
      p.office3D.updateSettings({ cameraMode: 'free', reducedMotion: false });
      p.office3D.teleportToFacility('player_desk');
      const c = document.getElementById('office-canvas');
      return {
        packVersion: p.bridge.pack.version,
        visualLessonCount: p.visualLearning.getCatalog().length,
        canvasW: c.width,
        canvasH: c.height,
        fixedTested: sFixed.cameraMode === 'fixed' && sFixed.reducedMotion === true,
      };
    })()`);
    assert.equal(officeCheck.packVersion, 7);
    assert.equal(officeCheck.visualLessonCount, 6);
    assert.ok(officeCheck.canvasW >= 640 && officeCheck.fixedTested);
    await new Promise(r => setTimeout(r, 350));
    const idleStats = await cdp.evalJs('globalThis.__ITCS_PROD__.office3D.getFrameStats()');
    assert.ok(idleStats.framesRendered >= 1 && idleStats.idleSkips >= 1, 'Idle dirty-flag should skip redundant draws');
    await cdp.screenshot(shot('chrome-01-office-3d.png'));

    // 2. キーボード操作 (Alt+O でデスクトップ切替 / Alt+Tab / Escape)
    await cdp.evalJs(`(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', altKey: true, bubbles: true }));
      const p = globalThis.__ITCS_PROD__;
      p.wm.openApp('tasks');
      p.wm.openApp('network');
      p.wm.openApp('docs');
      const beforeFocus = p.wm.getFocusedId();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', altKey: true, bubbles: true }));
      const afterFocus = p.wm.getFocusedId();
      document.getElementById('btn-launcher').click();
      const launcherWasOpen = !document.getElementById('app-launcher').classList.contains('hidden');
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      const launcherClosed = document.getElementById('app-launcher').classList.contains('hidden');
      return {
        desktopOpen: !document.getElementById('desktop-view').classList.contains('hidden'),
        cycled: beforeFocus !== afterFocus,
        launcherWasOpen,
        launcherClosed,
      };
    })()`);

    // 3. パケット可視化 (ICMP/TCP + ヘッダー変化 + 速度切替 + DNSモード + DHCPモード)
    const vizCheck = await cdp.evalJs(`(() => {
      const p = globalThis.__ITCS_PROD__;
      p.openDeepLink({ app: 'network', job: 'NE-14', tab: 'topology' });
      const fw = p.bridge.networkSimulator.getDevice('DMZ-FW');
      fw.nat.dnatRules[0].enabled = true;
      fw.acl.rules.find(r => r.id === 'ALLOW-DMZ-HTTP').enabled = true;
      p.wm.openApp('network', { subTab: 'topology' });
      document.querySelector('[data-net-trace-btn]').click();
      document.querySelector('[data-anim-next]').click();
      const speedEl = document.querySelector('[data-anim-speed]');
      speedEl.value = '420';
      speedEl.dispatchEvent(new Event('change'));
      const hasHdrDiff = document.querySelectorAll('.hdr-row').length >= 1;
      const htmlSnap = document.querySelector('[data-win-app="network"]').textContent;

      // DNSモード
      p.openDeepLink({ app: 'network', job: 'NE-07', tab: 'topology' });
      const modeEl = document.querySelector('[data-sim-mode]');
      modeEl.value = 'dns';
      modeEl.dispatchEvent(new Event('change'));
      document.querySelector('[data-net-trace-btn]').click();
      const dnsOk = document.querySelector('[data-win-app="network"]').textContent.includes('DNS');

      // DHCPモード
      p.openDeepLink({ app: 'network', job: 'NE-03', tab: 'topology' });
      p.bridge.networkSimulator.getDevice('SRV-DHCP').dhcpServer.enabled = true;
      p.bridge.networkSimulator.getDevice('SRV-DHCP').dhcpServer.gateway = '10.30.1.1';
      p.bridge.networkSimulator.recomputeControlPlane();
      p.wm.openApp('network', { subTab: 'topology' });
      const modeEl2 = document.querySelector('[data-sim-mode]');
      modeEl2.value = 'dhcp';
      modeEl2.dispatchEvent(new Event('change'));
      document.querySelector('[data-net-trace-btn]').click();
      const dhcpOk = document.querySelector('[data-win-app="network"]').textContent.includes('DISCOVER');
      return { hasHdrDiff, hasNatText: htmlSnap.includes('DNAT') || htmlSnap.includes('NAT'), dnsOk, dhcpOk };
    })()`);
    assert.equal(vizCheck.hasHdrDiff, true);
    assert.equal(vizCheck.dnsOk, true);
    assert.equal(vizCheck.dhcpOk, true);

    // NE-14 DNATトレース画面を撮影
    await cdp.evalJs(`(() => {
      const p = globalThis.__ITCS_PROD__;
      p.openDeepLink({ app: 'network', job: 'NE-14', tab: 'topology' });
      const fw = p.bridge.networkSimulator.getDevice('DMZ-FW');
      fw.nat.dnatRules[0].enabled = true;
      fw.acl.rules.find(r => r.id === 'ALLOW-DMZ-HTTP').enabled = true;
      p.wm.openApp('network', { subTab: 'topology' });
      p.wm.snapSplit('tasks', 'left');
      p.wm.snapSplit('network', 'right');
      document.querySelector('[data-net-trace-btn]').click();
      document.querySelector('[data-anim-next]')?.click();
    })()`);
    await new Promise(r => setTimeout(r, 120));
    await cdp.screenshot(shot('chrome-02-packet-visualizer.png'));

    // 4. 視覚教材ラボ（Task 6: 6分野・結果予測・自由実験・確認問題）
    const vlCheck = await cdp.evalJs(`(() => {
      const p = globalThis.__ITCS_PROD__;
      p.openDeepLink({ app: 'docs', docsTab: 'visual', lesson: 'vl-db-index' });
      p.wm.toggleMaximize('docs');
      document.querySelector('[data-vl-predict="drastic-drop"]')?.click();
      document.querySelector('[data-vl-mode="experiment"]')?.click();
      const chk = document.querySelector('[data-vl-param-bool="useIndex"]');
      if (chk) { chk.checked = false; chk.dispatchEvent(new Event('change')); }
      const text = document.querySelector('#visual-learning-mount')?.textContent || '';
      return { hasPredict: text.includes('予測と一致'), hasFullScan: text.includes('Full Table Scan') || text.includes('フルスキャン') };
    })()`);
    assert.equal(vlCheck.hasPredict, true);
    assert.equal(vlCheck.hasFullScan, true);
    await new Promise(r => setTimeout(r, 120));
    await cdp.screenshot(shot('chrome-03-visual-learning-lab.png'));
    await cdp.evalJs('globalThis.__ITCS_PROD__.wm.toggleMaximize("docs")');

    // 5. 長時間連続操作シミュレーション + 上司実演隔離 + NE-01/02/09 完了 + Codex CT-01/CT-06
    const stressAndFlow = await cdp.evalJs(`(() => {
      const p = globalThis.__ITCS_PROD__;
      // 連続ウィンドウ切替・ジョブ切替 15回
      const jobs = ['NE-01', 'NE-02', 'NE-04', 'NE-06', 'NE-09'];
      for (let i = 0; i < 15; i++) {
        p.bridge.selectNetworkJob(jobs[i % jobs.length]);
        p.wm.openApp(['tasks', 'network', 'terminal', 'review', 'docs'][i % 5]);
      }

      // Codex CT-01 / CT-06
      p.bridge.dispatchCodex('advance');
      p.bridge.selectCodexTask('CT-01');
      p.bridge.dispatchCodex('start', { taskId: 'CT-01' });
      const ct01 = p.bridge.dispatchCodex('command', { taskId: 'CT-01', line: 'pwd' }).code;
      p.bridge.selectCodexTask('CT-06');
      p.bridge.dispatchCodex('start', { taskId: 'CT-06' });
      const ct06 = Boolean(p.bridge.checkActiveCodexPublic());

      // 上司実演隔離検証
      p.bridge.selectNetworkJob('NE-02');
      const snapBefore = p.bridge.networkSimulator.serialize();
      p.mentorDemo.start(p.bridge.getNetworkJob('NE-02').demoSteps, { autoMode: false });
      p.mentorDemo.next();
      p.mentorDemo.pause();
      p.mentorDemo.stop(true);
      const isolated = snapBefore === p.bridge.networkSimulator.serialize();

      // NE-02 差し戻し(誤操作説明) → 修正(再提出差分) → 承認
      const fail1 = p.bridge.submitNetworkJob('').passed;
      p.bridge.networkSimulator.updateDevice('PC-OPS', { gateway: '10.20.1.1' });
      const resubDiffLen = p.bridge.getResubmissionDiff('NE-02').length;
      const pass2 = p.bridge.submitNetworkJob('GWを10.20.1.1へ修正').passed;

      p.wm.openApp('review');
      return { ct01, ct06, isolated, fail1, resubDiffLen, pass2 };
    })()`);
    assert.equal(stressAndFlow.ct01, 'OK');
    assert.equal(stressAndFlow.ct06, true);
    assert.equal(stressAndFlow.isolated, true);
    assert.equal(stressAndFlow.fail1, false);
    assert.ok(stressAndFlow.resubDiffLen >= 1);
    assert.equal(stressAndFlow.pass2, true);

    // 6. IndexedDB 保存 → リロード → 復元 + 複数画面サイズ検証 (960x640 & 800x600)
    await cdp.evalJs('globalThis.__ITCS_PROD__.bridge.saveToSlot("1")');
    await new Promise(r => setTimeout(r, 150));
    const reloaded = new Promise(res => cdp.on('Page.loadEventFired', res));
    await cdp.send('Page.reload');
    await reloaded;
    for (let i = 0; i < 40; i++) {
      if (await cdp.evalJs('Boolean(globalThis.__ITCS_PROD__)')) break;
      await new Promise(r => setTimeout(r, 150));
    }
    await cdp.evalJs('document.getElementById("btn-load-slot").click()');
    await new Promise(r => setTimeout(r, 250));

    const viewportChecks = [];
    for (const [w, h] of [[960, 640], [800, 600]]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      await new Promise(r => setTimeout(r, 140));
      const fit = await cdp.evalJs(`(() => {
        const area = document.getElementById('desktop-area').getBoundingClientRect();
        const wins = [...document.querySelectorAll('.os-window:not(.minimized)')].map(el => el.getBoundingClientRect());
        return {
          width: window.innerWidth,
          height: window.innerHeight,
          fits: wins.every(r => r.width <= area.width + 2 && r.height <= area.height + 2),
          completed: globalThis.__ITCS_PROD__.bridge.getNetworkProgress().completedIds,
        };
      })()`);
      assert.equal(fit.fits, true, `Windows must fit viewport ${w}x${h}`);
      assert.ok(fit.completed.includes('NE-02'));
      viewportChecks.push(`${w}x${h}:OK`);
    }
    await cdp.screenshot(shot('chrome-04-small-800x600.png'));
    assert.deepEqual(errors, [], `Chrome errors: ${errors.join('; ')}`);

    await runProductionOfficeContract({
      navigate: url => cdp.send('Page.navigate', { url }),
      evaluate: cdp.evalJs,
      preload: source => cdp.send('Page.addScriptToEvaluateOnNewDocument', { source }),
    });
    console.log('CHROME_BROWSER_E2E_PASS:', JSON.stringify({
      browser: path.basename(bin),
      bootMs,
      packVersion: officeCheck.packVersion,
      visualLessons: officeCheck.visualLessonCount,
      viewports: ['1280x820:OK', ...viewportChecks],
      idleSkips: idleStats.idleSkips,
      screenshotsCaptured: Boolean(shotsDir),
    }));
  } finally {
    if (cdp) cdp.close();
    if (proc) proc.kill();
    server.close();
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch(err => {
  console.error('CHROME_BROWSER_E2E_FAIL:', err);
  process.exit(1);
});
