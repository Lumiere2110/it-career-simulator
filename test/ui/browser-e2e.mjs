// Phase 12 & Task 8: Chrome Headless WebGL2 (Three.js) 総合ブラウザー品質保証
// 一人称移動・当たり判定・視線Raycast（壁遮蔽含む）・ドア開閉・NPCアニメ・PC遷移/終了復帰・
// グラフィック設定保存復元・3職種業務・パケット可視化・6分野視覚教材・複数解像度・FPS計測・比較スクリーンショット撮影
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
        ...(process.env.OFFICE_HEADED ? [] : ['--headless=new']),
        ...(process.env.OFFICE_HEADED && !process.env.OFFICE_COLD_START
          ? ['--disable-backgrounding-occluded-windows', '--disable-features=CalculateNativeWinOcclusion']
          : []),
        '--remote-debugging-port=0',
        `--user-data-dir=${userDataDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--use-gl=angle',
        '--enable-unsafe-swiftshader',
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
  const url = `http://127.0.0.1:${server.address().port}/`;
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'itcs-webgl-e2e-'));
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

    if (process.env.OFFICE_COLD_START) {
      // Native focus is checked separately by the headed input suite.
      await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });
      await cdp.send('Page.bringToFront');
      await runProductionOfficeContract({
        navigate: async url => {
          await cdp.send('Page.navigate', { url });
          await cdp.send('Page.bringToFront');
        },
        activate: () => cdp.send('Page.bringToFront'),
        evaluate: cdp.evalJs,
        preload: source => cdp.send('Page.addScriptToEvaluateOnNewDocument', { source }),
      });
      return;
    }

    const loaded = new Promise(res => cdp.on('Page.loadEventFired', res));
    await cdp.send('Page.navigate', { url });
    await loaded;
    if (process.env.OFFICE_HEADED) {
      await cdp.send('Page.bringToFront');
      // The preview assertions do not exercise native pointer lock.
      await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    }

    for (let i = 0; i < 45; i++) {
      if (await cdp.evalJs('Boolean(globalThis.__ITCS_PROD__)')) break;
      await new Promise(r => setTimeout(r, 150));
    }
    const bootMs = Date.now() - t0;

    // 1. タイトル→WebGL2 3Dオフィス起動 & 各施設同視点スクリーンショット撮影
    await cdp.evalJs('document.getElementById("btn-new-technical").click()');
    await new Promise(r => setTimeout(r, 500));

    // 自席（PC正対・Raycast照準プロンプト表示確認）
    await cdp.evalJs('globalThis.__ITCS_PROD__.office3D.updateSettings({ reducedMotion: true }); globalThis.__ITCS_PROD__.office3D.teleportToFacility("player_desk");');
    for (let attempt = 0; attempt < 40; attempt++) {
      const ready = await cdp.evalJs('globalThis.__ITCS_PROD__.office3D.getAimedTarget()?.kind === "pc"');
      if (ready) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    const deskInspect = await cdp.evalJs(`(() => {
      const o = globalThis.__ITCS_PROD__.office3D;
      return {
        stats: o.getFrameStats(),
        aimed: o.getAimedTarget(),
        promptText: document.querySelector('.fps-interact-prompt')?.textContent || '',
        npcs: o.getNpcStates(),
      };
    })()`);
    assert.equal(deskInspect.stats.backend, 'webgl2', 'WebGL2 backend must be active');
    assert.ok(deskInspect.stats.framesRendered >= 1, await cdp.evalJs(
      'JSON.stringify({ visible: document.visibilityState, focused: document.hasFocus(), active: document.activeElement?.id })',
    ));
    assert.equal(deskInspect.aimed?.kind, 'pc', 'Looking at player desk should aim at PC');
    assert.match(deskInspect.promptText, /PCを使用/);
    assert.equal(deskInspect.npcs.length, 3);
    await cdp.screenshot(shot('after-01-player-desk.png'));

    // 研修・会議スペース（ホワイトボード）
    await cdp.evalJs('globalThis.__ITCS_PROD__.office3D.teleportToFacility("training_room");');
    await new Promise(r => setTimeout(r, 250));
    await cdp.screenshot(shot('after-02-training-room.png'));

    // サーバールーム（42Uラック・曲面LANケーブル・状態LED）
    await cdp.evalJs('globalThis.__ITCS_PROD__.office3D.teleportToFacility("server_room");');
    await new Promise(r => setTimeout(r, 250));
    await cdp.screenshot(shot('after-03-server-room.png'));

    // ネットワーク機器検証スペース
    await cdp.evalJs('globalThis.__ITCS_PROD__.office3D.teleportToFacility("lab_room");');
    await new Promise(r => setTimeout(r, 250));
    const labAimed = await cdp.evalJs('globalThis.__ITCS_PROD__.office3D.getAimedTarget()');
    assert.equal(labAimed?.kind, 'netlab', 'Lab spawn should aim at network lab bench');
    await cdp.screenshot(shot('after-04-lab-room.png'));

    // 上司の席（立ち上がり向き変更NPC確認）
    await cdp.evalJs('globalThis.__ITCS_PROD__.office3D.teleportToFacility("mentor_desk");');
    await new Promise(r => setTimeout(r, 350));
    const mentorState = await cdp.evalJs('globalThis.__ITCS_PROD__.office3D.getNpcStates().find(n => n.id === "npc_mentor")');
    assert.equal(mentorState.state, 'standing_engage', 'Mentor NPC should stand and face player when near');
    await cdp.screenshot(shot('after-05-mentor-npc.png'));

    // 2. 壁越し操作禁止チェック（研修室とサーバールームの間の壁越しにラックを操作できないこと）
    const wallOcclude = await cdp.evalJs(`(() => {
      const o = globalThis.__ITCS_PROD__.office3D;
      o.setPlayerPose({ x: 9.4, z: -1.1, yaw: Math.PI, pitch: 0 });
      return true;
    })()`);
    assert.equal(wallOcclude, true);
    await new Promise(r => setTimeout(r, 150));
    const behindWallAimed = await cdp.evalJs('globalThis.__ITCS_PROD__.office3D.getAimedTarget()');
    assert.equal(behindWallAimed, null, 'Wall must block raycast interaction to server rack behind it');

    // 3. WASD自由移動＋Shift速歩き＋ドア開閉＋復帰(R)＋グラフィック設定UI変更＆保存
    await cdp.evalJs('globalThis.__ITCS_PROD__.office3D.teleportToFacility("player_desk"); globalThis.__ITCS_PROD__.office3D.updateSettings({ reducedMotion: false });');
    const poseBefore = await cdp.evalJs('globalThis.__ITCS_PROD__.office3D.getPlayerPose()');
    await cdp.evalJs(`(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyS', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ShiftLeft', bubbles: true }));
    })()`);
    await new Promise(r => setTimeout(r, 420));
    await cdp.evalJs(`(() => {
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyS', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'ShiftLeft', bubbles: true }));
    })()`);
    const poseAfterWalk = await cdp.evalJs('globalThis.__ITCS_PROD__.office3D.getPlayerPose()');
    assert.ok(Math.hypot(poseAfterWalk.x - poseBefore.x, poseAfterWalk.z - poseBefore.z) > 0.4, 'WASD+Shift movement must move player');

    // ドア開閉 & 復帰(R)
    const doorToggle = await cdp.evalJs(`(() => {
      const o = globalThis.__ITCS_PROD__.office3D;
      const closed = o.toggleDoor('door_server');
      const reopened = o.toggleDoor('door_server');
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR', bubbles: true }));
      return { closed, reopened, poseAfterR: o.getPlayerPose() };
    })()`);
    assert.equal(doorToggle.closed, false);
    assert.equal(doorToggle.reopened, true);
    assert.ok(Math.abs(doorToggle.poseAfterR.x - (-1.2)) < 0.05);

    // グラフィック設定モーダルを開いて撮影＆品質・FOV・音量変更
    await cdp.evalJs('document.getElementById("office-settings-btn").click();');
    await new Promise(r => setTimeout(r, 150));
    await cdp.screenshot(shot('after-06-settings-modal.png'));
    const settingsChanged = await cdp.evalJs(`(() => {
      const o = globalThis.__ITCS_PROD__.office3D;
      o.updateSettings({ quality: 'high', fov: 80, mouseSensitivity: 1.35, volume: 0.25 });
      o.closeSettings();
      return o.getSettings();
    })()`);
    assert.equal(settingsChanged.quality, 'high');
    assert.equal(settingsChanged.fov, 80);

    // FPS測定（800ms連続描画）
    await new Promise(r => setTimeout(r, 800));
    const perfStats = await cdp.evalJs('globalThis.__ITCS_PROD__.office3D.getFrameStats()');

    // 4. 自席PCを E キーで操作 → デスクトップ遷移 → 3職種業務＆パケット可視化＆視覚教材 → 3D復帰確認
    await cdp.evalJs('globalThis.__ITCS_PROD__.office3D.updateSettings({ reducedMotion: true }); globalThis.__ITCS_PROD__.office3D.teleportToFacility("player_desk");');
    await new Promise(r => setTimeout(r, 200));
    await cdp.evalJs('window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyE", bubbles: true }));');
    await new Promise(r => setTimeout(r, 220));
    const desktopFlow = await cdp.evalJs(`(() => {
      const p = globalThis.__ITCS_PROD__;
      const desktopOpen = !document.getElementById('desktop-view').classList.contains('hidden');
      // 3職種（PG / DBE / NE）の業務確認
      p.bridge.dispatchCodex('advance');
      p.bridge.selectCodexTask('CT-01');
      p.bridge.dispatchCodex('start', { taskId: 'CT-01' });
      const ct01 = p.bridge.dispatchCodex('command', { taskId: 'CT-01', line: 'pwd' }).code;
      p.bridge.selectCodexTask('CT-06');
      p.bridge.dispatchCodex('start', { taskId: 'CT-06' });
      const ct06 = Boolean(p.bridge.checkActiveCodexPublic());

      // NE-02 解決＆承認
      p.bridge.selectNetworkJob('NE-02');
      p.bridge.networkSimulator.updateDevice('PC-OPS', { gateway: '10.20.1.1' });
      const ne02Pass = p.bridge.submitNetworkJob('WebGLオフィスからPC操作で復旧').passed;

      // パケット可視化＆視覚教材ラボ
      p.openDeepLink({ app: 'network', job: 'NE-09', tab: 'topology' });
      document.querySelector('[data-net-trace-btn]').click();
      const hasHdr = document.querySelectorAll('.hdr-row').length >= 1;
      p.openDeepLink({ app: 'docs', docsTab: 'visual', lesson: 'vl-net-l2l3' });
      const vlCount = p.visualLearning.getCatalog().length;

      // 3Dオフィス復帰
      document.getElementById('desktop-to-office').click();
      const backToOffice = !document.getElementById('office-view').classList.contains('hidden');
      return { desktopOpen, ct01, ct06, ne02Pass, hasHdr, vlCount, backToOffice };
    })()`);
    assert.equal(desktopFlow.desktopOpen, true);
    assert.equal(desktopFlow.ct01, 'OK');
    assert.equal(desktopFlow.ct06, true);
    assert.equal(desktopFlow.ne02Pass, true);
    assert.equal(desktopFlow.hasHdr, true);
    assert.ok(desktopFlow.vlCount >= 9, `Expected >=9 visual lessons, got ${desktopFlow.vlCount}`);
    assert.equal(desktopFlow.backToOffice, true);

    // 5. IndexedDB保存 ＋ グラフィック設定保存 → リロード → 復元 + 800x600 小画面検証
    await cdp.evalJs('globalThis.__ITCS_PROD__.bridge.saveToSlot("1")');
    await new Promise(r => setTimeout(r, 150));
    const reloaded = new Promise(res => cdp.on('Page.loadEventFired', res));
    await cdp.send('Page.reload');
    await reloaded;
    for (let i = 0; i < 45; i++) {
      if (await cdp.evalJs('Boolean(globalThis.__ITCS_PROD__)')) break;
      await new Promise(r => setTimeout(r, 150));
    }
    await cdp.evalJs('document.getElementById("btn-load-slot").click()');
    await new Promise(r => setTimeout(r, 260));
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor: 1, mobile: false });
    await new Promise(r => setTimeout(r, 150));

    const restoredCheck = await cdp.evalJs(`(() => {
      const p = globalThis.__ITCS_PROD__;
      const savedSettings = p.office3D.getSettings();
      const area = document.getElementById('desktop-area').getBoundingClientRect();
      const wins = [...document.querySelectorAll('.os-window:not(.minimized)')].map(el => el.getBoundingClientRect());
      return {
        completed: p.bridge.getNetworkProgress().completedIds,
        restoredFov: savedSettings.fov,
        restoredQuality: savedSettings.quality,
        fits800: wins.every(r => r.width <= area.width + 2 && r.height <= area.height + 2),
      };
    })()`);
    assert.ok(restoredCheck.completed.includes('NE-02'));
    assert.equal(restoredCheck.restoredFov, 80);
    assert.equal(restoredCheck.restoredQuality, 'high');
    assert.equal(restoredCheck.fits800, true);
    assert.deepEqual(errors, [], `Chrome errors: ${errors.join('; ')}`);

    if (process.env.OFFICE_PROFILE_REPEATS) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });
    }
    if (process.env.OFFICE_HEADED) {
      await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
      const { windowId } = await cdp.send('Browser.getWindowForTarget');
      await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
      await cdp.send('Page.bringToFront');
    }
    await runProductionOfficeContract({
      navigate: url => cdp.send('Page.navigate', { url }),
      evaluate: cdp.evalJs,
      preload: source => cdp.send('Page.addScriptToEvaluateOnNewDocument', { source }),
      input: process.env.OFFICE_HEADED ? {
        async click(point) {
          await cdp.send('Page.bringToFront');
          await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
          await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
        },
        move: point => cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point }),
        async hold(key, ms) {
          const params = { key, code: 'Key' + key.toUpperCase() };
          await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...params });
          await new Promise(resolve => setTimeout(resolve, ms));
          await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...params });
        },
        async key(key) {
          const code = key.length === 1 ? 'Key' + key.toUpperCase() : key;
          await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code });
          await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code });
        },
      } : null,
    });
    console.log('CHROME_BROWSER_E2E_PASS:', JSON.stringify({
      browser: path.basename(bin),
      bootMs,
      perf: perfStats,
      viewports: ['1280x820:OK', '800x600:OK'],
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
  console.error('CHROME_WEBGL_E2E_FAIL:', err);
  process.exit(1);
});
