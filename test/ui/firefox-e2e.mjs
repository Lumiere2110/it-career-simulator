// Phase 12 & Task 8: Firefox Headless (WebDriver BiDi) WebGL2 3Dオフィス・デスクトップ実機品質保証
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { installOfficeWebGLProbe, runProductionOfficeContract } from './office-production-contract.mjs';
import { createPreviewServer } from '../../src/ui/serve-preview.mjs';

function findFirefox() {
  const bins = [
    'C:\\Program Files\\Mozilla Firefox\\firefox.exe',
    'C:\\Program Files (x86)\\Mozilla Firefox\\firefox.exe',
  ];
  return bins.find(p => fs.existsSync(p)) || null;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
    s.on('error', reject);
  });
}

function launchFirefoxBiDi(bin, port, profileDir) {
  return new Promise((resolve, reject) => {
    const proc = spawn(
      bin,
      [
        ...(process.env.OFFICE_HEADED ? ['--wait-for-browser', '--no-remote'] : ['--headless']),
        `--remote-debugging-port=${port}`,
        '--profile',
        profileDir,
        'about:blank',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let out = '';
    const timer = setTimeout(() => { proc.kill(); reject(new Error('Firefox BiDi startup timeout:\n' + out)); }, 20000);
    const check = chunk => {
      out += chunk.toString();
      const m = out.match(/WebDriver BiDi listening on (ws:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve({ proc, wsUrl: `${m[1]}/session` }); }
    };
    proc.stdout.on('data', check);
    proc.stderr.on('data', check);
    proc.on('exit', code => { clearTimeout(timer); reject(new Error(`Firefox exited (${code}): ${out}`)); });
  });
}

async function createBiDi(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
  let id = 1;
  const pending = new Map();
  const events = [];
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      if (m.type === 'error') reject(new Error(`${m.error}: ${m.message}`));
      else resolve(m.result);
    } else if (m.type === 'event') {
      events.push(m);
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const reqId = id++;
    pending.set(reqId, { resolve, reject });
    ws.send(JSON.stringify({ id: reqId, method, params }));
  });

  function decodeBiDiVal(v) {
    if (!v || typeof v !== 'object') return v;
    if (v.type === 'undefined' || v.type === 'null') return null;
    if (['string', 'number', 'boolean'].includes(v.type)) return v.value;
    if (v.type === 'array') return (v.value || []).map(decodeBiDiVal);
    if (v.type === 'object') return Object.fromEntries((v.value || []).map(([k, val]) => [k, decodeBiDiVal(val)]));
    return v.value;
  }

  return {
    send,
    events,
    async evalJs(context, expr) {
      const r = await send('script.evaluate', {
        expression: expr,
        target: { context },
        awaitPromise: true,
        resultOwnership: 'none',
      });
      if (r.type === 'exception') {
        throw new Error(`Firefox JS exception: ${r.exceptionDetails?.text}`);
      }
      return decodeBiDiVal(r.result);
    },
    close: () => ws.close(),
  };
}

async function main() {
  const bin = findFirefox();
  assert.ok(bin, 'Firefox is required');
  const shotsDir = process.env.CAPTURE_SHOTS_DIR || '';
  if (shotsDir) fs.mkdirSync(shotsDir, { recursive: true });
  const shot = name => (shotsDir ? path.join(shotsDir, name) : null);

  const server = createPreviewServer();
  await new Promise(res => server.listen(0, '127.0.0.1', res));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const bidiPort = await getFreePort();
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'itcs-ff-webgl-'));
  let proc = null;
  let bidi = null;

  try {
    const t0 = Date.now();
    const launched = await launchFirefoxBiDi(bin, bidiPort, profileDir);
    proc = launched.proc;
    bidi = await createBiDi(launched.wsUrl);
    await bidi.send('session.new', { capabilities: {} });
    await bidi.send('session.subscribe', { events: ['log.entryAdded'] });
    const tree = await bidi.send('browsingContext.getTree', {});
    const ctx = process.env.OFFICE_HEADED
      ? (await bidi.send('browsingContext.create', { type: 'window' })).context
      : tree.contexts.find(item => item.url === 'about:blank')?.context ??
        (await bidi.send('browsingContext.create', { type: 'tab' })).context;

    if (process.env.OFFICE_COLD_START) {
      await bidi.send('browsingContext.setViewport', { context: ctx, viewport: { width: 1280, height: 820, devicePixelRatio: 1 } });
      await runProductionOfficeContract({
        navigate: async url => {
          await bidi.send('browsingContext.navigate', { context: ctx, url, wait: 'complete' });
          await bidi.send('browsingContext.activate', { context: ctx });
        },
        evaluate: expr => bidi.evalJs(ctx, expr),
        preload: source => bidi.send('script.addPreloadScript', { functionDeclaration: '() => { ' + source + ' }' }),
      });
      return;
    }

    if (process.env.OFFICE_PROFILE) {
      await bidi.send('script.addPreloadScript', { functionDeclaration: installOfficeWebGLProbe.toString() });
    }
    await bidi.send('browsingContext.setViewport', { context: ctx, viewport: { width: 1280, height: 820 } });
    await bidi.send('browsingContext.navigate', { context: ctx, url, wait: 'complete' });

    for (let i = 0; i < 45; i++) {
      if (await bidi.evalJs(ctx, 'Boolean(globalThis.__ITCS_PROD__)')) break;
      await new Promise(r => setTimeout(r, 150));
    }
    const bootMs = Date.now() - t0;

    // 1. 3Dオフィス WebGL起動・各施設移動・Raycast照準・ドア開閉・設定変更
    await bidi.evalJs(ctx, `(() => {
      document.getElementById('btn-new-technical').click();
      globalThis.__ITCS_PROD__.office3D.updateSettings({ reducedMotion: true });
      globalThis.__ITCS_PROD__.office3D.teleportToFacility('player_desk');
    })()`);
    await new Promise(r => setTimeout(r, 600));

    if (process.env.OFFICE_PROFILE) {
      console.log('FIREFOX_PREVIEW_WEBGL_CALLS:', JSON.stringify(await bidi.evalJs(ctx, 'window.readOfficeWebGLProbe?.()')));
    }
    const officeCheck = await bidi.evalJs(ctx, `(() => {
      const o = globalThis.__ITCS_PROD__.office3D;
      const s = o.getFrameStats();
      const aimed = o.getAimedTarget();
      const closed = o.toggleDoor('door_training');
      const reopened = o.toggleDoor('door_training');
      o.updateSettings({ fov: 78, quality: 'medium' });
      return {
        backend: s.backend,
        frames: s.framesRendered,
        fps: s.fps,
        avgFrameMs: s.avgFrameMs,
        startup: performance.getEntriesByType("measure").filter(entry => entry.name.startsWith("office-")).map(entry => [entry.name, Math.round(entry.duration)]),
        drawCalls: s.drawCalls,
        triangles: s.triangles,
        gpu: s.gpu.renderer,
        aimedKind: aimed?.kind || null,
        doorToggled: closed === false && reopened === true,
      };
    })()`);
    assert.equal(officeCheck.backend, 'webgl2');
    assert.ok(officeCheck.frames >= 1);
    assert.equal(officeCheck.aimedKind, 'pc');
    assert.equal(officeCheck.doorToggled, true);

    // Measure presented frames after shader compilation and initial uploads.
    await new Promise(resolve => setTimeout(resolve, 1800));
    const framesBefore = await bidi.evalJs(ctx, 'globalThis.__ITCS_PROD__.office3D.getFrameStats().framesRendered');
    const sampleStart = performance.now();
    await new Promise(resolve => setTimeout(resolve, 1200));
    const steady = await bidi.evalJs(ctx, 'globalThis.__ITCS_PROD__.office3D.getFrameStats()');
    officeCheck.warmFps = Math.round(1000 * (steady.framesRendered - framesBefore) / (performance.now() - sampleStart));
    officeCheck.warmAvgFrameMs = steady.avgFrameMs;

    if (shotsDir) {
      const { data } = await bidi.send('browsingContext.captureScreenshot', { context: ctx });
      fs.writeFileSync(shot('firefox-after-office.png'), Buffer.from(data, 'base64'));
    }

    const beforeWalk = await bidi.evalJs(ctx, 'globalThis.__ITCS_PROD__.office3D.getPlayerPose()');
    await bidi.evalJs(ctx, 'window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyS" }))');
    await new Promise(resolve => setTimeout(resolve, 400));
    const afterWalk = await bidi.evalJs(ctx, `(() => {
      window.dispatchEvent(new KeyboardEvent("keyup", { code: "KeyS" }));
      const office = globalThis.__ITCS_PROD__.office3D;
      const pose = office.getPlayerPose();
      office.teleportToFacility('player_desk');
      return pose;
    })()`);
    assert.ok(Math.hypot(afterWalk.x - beforeWalk.x, afterWalk.z - beforeWalk.z) > 0.2);
    await new Promise(resolve => setTimeout(resolve, 150));

    // 2. EキーでPC操作へ移行 → 業務・パケット可視化・視覚教材 → 保存＆リロード復元 + 800x600
    const step2 = await bidi.evalJs(ctx, `(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE', bubbles: true }));
      const p = globalThis.__ITCS_PROD__;
      const desktopOpen = !document.getElementById('desktop-view').classList.contains('hidden');
      p.openDeepLink({ app: 'network', job: 'NE-09', tab: 'topology' });
      document.querySelector('[data-net-trace-btn]').click();
      const hasHdr = document.querySelectorAll('.hdr-row').length >= 1;
      p.bridge.selectNetworkJob('NE-02');
      p.bridge.networkSimulator.updateDevice('PC-OPS', { gateway: '10.20.1.1' });
      const ne02Pass = p.bridge.submitNetworkJob('Firefox WebGL OK').passed;
      return { desktopOpen, hasHdr, ne02Pass };
    })()`);
    assert.equal(step2.desktopOpen, true);
    assert.equal(step2.hasHdr, true);
    assert.equal(step2.ne02Pass, true);

    await bidi.evalJs(ctx, 'globalThis.__ITCS_PROD__.bridge.saveToSlot("2")');
    await new Promise(r => setTimeout(r, 180));
    await bidi.send('browsingContext.reload', { context: ctx, wait: 'complete' });
    for (let i = 0; i < 45; i++) {
      if (await bidi.evalJs(ctx, 'Boolean(globalThis.__ITCS_PROD__)')) break;
      await new Promise(r => setTimeout(r, 150));
    }
    await bidi.evalJs(ctx, `(() => {
      const sel = document.getElementById('slot-select');
      sel.value = '2';
      sel.dispatchEvent(new Event('change'));
      document.getElementById('btn-load-slot').click();
    })()`);
    await new Promise(r => setTimeout(r, 260));
    await bidi.send('browsingContext.setViewport', { context: ctx, viewport: { width: 800, height: 600 } });
    await new Promise(r => setTimeout(r, 150));

    const step3 = await bidi.evalJs(ctx, `(() => {
      const p = globalThis.__ITCS_PROD__;
      const area = document.getElementById('desktop-area').getBoundingClientRect();
      const wins = [...document.querySelectorAll('.os-window:not(.minimized)')].map(el => el.getBoundingClientRect());
      return {
        restored: p.bridge.getNetworkProgress().completedIds.includes('NE-02'),
        restoredFov: p.office3D.getSettings().fov,
        fits800: wins.every(r => r.width <= area.width + 2 && r.height <= area.height + 2),
      };
    })()`);
    assert.equal(step3.restored, true);
    assert.equal(step3.restoredFov, 78);
    assert.equal(step3.fits800, true);

    const ffErrors = bidi.events
      .filter(e => e.method === 'log.entryAdded' && e.params?.level === 'error')
      .map(e => e.params.text);
    assert.deepEqual(ffErrors, [], `Firefox console errors: ${ffErrors.join('; ')}`);

    if (process.env.OFFICE_PROFILE_REPEATS) {
      await bidi.send('browsingContext.setViewport', { context: ctx, viewport: { width: 1280, height: 820, devicePixelRatio: 1 } });
    }
    await runProductionOfficeContract({
      navigate: async url => {
        await bidi.send('browsingContext.navigate', { context: ctx, url, wait: 'complete' });
        await bidi.send('browsingContext.activate', { context: ctx });
        if (process.env.OFFICE_HEADED) {
          const state = await bidi.evalJs(ctx, '({ focused: document.hasFocus(), active: document.activeElement?.tagName, visible: document.visibilityState })');
          console.log('FIREFOX_PRODUCTION_FOCUS:', JSON.stringify(state));
        }
      },
      evaluate: expr => bidi.evalJs(ctx, expr),
      preload: source => bidi.send('script.addPreloadScript', { functionDeclaration: '() => { ' + source + ' }' }),
      input: process.env.OFFICE_HEADED ? {
        click: point => bidi.send('input.performActions', { context: ctx, actions: [{
          type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: [
            { type: 'pointerMove', ...point }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 },
          ],
        }] }),
        move: point => bidi.send('input.performActions', { context: ctx, actions: [{
          type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: [{ type: 'pointerMove', ...point }],
        }] }),
        hold: (value, duration) => bidi.send('input.performActions', { context: ctx, actions: [{
          type: 'key', id: 'keyboard', actions: [{ type: 'keyDown', value }, { type: 'pause', duration }, { type: 'keyUp', value }],
        }] }),
        key: key => bidi.send('input.performActions', { context: ctx, actions: [{
          type: 'key', id: 'keyboard', actions: [{ type: 'keyDown', value: key === 'Escape' ? '\uE00C' : key }, { type: 'keyUp', value: key === 'Escape' ? '\uE00C' : key }],
        }] }),
      } : null,
    });
    console.log('FIREFOX_BROWSER_E2E_PASS:', JSON.stringify({
      browser: 'firefox.exe',
      protocol: 'WebDriver BiDi',
      bootMs,
      perf: officeCheck,
      viewports: ['1280x820:OK', '800x600:OK'],
      screenshotsCaptured: Boolean(shotsDir),
    }));
  } finally {
    if (bidi) {
      try { await bidi.send('session.end', {}); } catch {}
      bidi.close();
    }
    if (proc) proc.kill();
    server.close();
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch(err => {
  console.error('FIREFOX_WEBGL_E2E_FAIL:', err);
  process.exit(1);
});
