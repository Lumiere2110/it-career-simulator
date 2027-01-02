// Task 8: Firefox Headless (WebDriver BiDi) による実ブラウザー品質保証
// 起動・Codex v7ロード・3Dオフィス・仮想デスクトップ・パケット可視化・視覚教材・保存復元・複数画面サイズ・スクリーンショットを検証。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { runProductionOfficeContract } from './office-production-contract.mjs';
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
        '--headless',
        `--remote-debugging-port=${port}`,
        '--profile',
        profileDir,
        '--no-remote',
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
  const port = server.address().port;
  const url = `http://127.0.0.1:${port}/`;
  const bidiPort = await getFreePort();
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'itcs-ff-e2e-'));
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
    const ctx = tree.contexts[0].context;

    await bidi.send('browsingContext.setViewport', { context: ctx, viewport: { width: 1280, height: 820 } });
    await bidi.send('browsingContext.navigate', { context: ctx, url, wait: 'complete' });

    for (let i = 0; i < 45; i++) {
      if (await bidi.evalJs(ctx, 'Boolean(globalThis.__ITCS_PROD__)')) break;
      await new Promise(r => setTimeout(r, 150));
    }
    const bootMs = Date.now() - t0;

    // 1. 3Dオフィス起動・6施設・快適設定 + キーボード Alt+O デスクトップ遷移
    const step1 = await bidi.evalJs(ctx, `(() => {
      document.getElementById('btn-new-technical').click();
      const p = globalThis.__ITCS_PROD__;
      p.office3D.teleportToFacility('server_room');
      p.office3D.updateSettings({ cameraMode: 'fixed', reducedMotion: true });
      p.office3D.updateSettings({ cameraMode: 'free', reducedMotion: false });
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', altKey: true, bubbles: true }));
      return {
        packVersion: p.bridge.pack.version,
        visualLessons: p.visualLearning.getCatalog().length,
        desktopOpen: !document.getElementById('desktop-view').classList.contains('hidden'),
      };
    })()`);
    assert.equal(step1.packVersion, 7);
    assert.equal(step1.visualLessons, 6);
    assert.equal(step1.desktopOpen, true);

    // 2. パケット可視化 (NE-09 ACL + DNS + DHCP) & 視覚教材 & NE-02 提出・承認
    const step2 = await bidi.evalJs(ctx, `(() => {
      const p = globalThis.__ITCS_PROD__;
      p.openDeepLink({ app: 'network', job: 'NE-09', tab: 'topology' });
      document.querySelector('[data-net-trace-btn]').click();
      const hasHdr = document.querySelectorAll('.hdr-row').length >= 1;
      const hasAcl = document.querySelector('[data-win-app="network"]').textContent.includes('ACL');

      // 視覚教材ラボ確認
      p.openDeepLink({ app: 'docs', docsTab: 'visual', lesson: 'vl-net-l2l3' });
      document.querySelector('[data-vl-predict="mac-ttl"]')?.click();
      const vlOk = (document.querySelector('#visual-learning-mount')?.textContent || '').includes('予測と一致');

      // NE-02 解決＆承認
      p.bridge.selectNetworkJob('NE-02');
      p.bridge.networkSimulator.updateDevice('PC-OPS', { gateway: '10.20.1.1' });
      const ne02Pass = p.bridge.submitNetworkJob('Firefox確認OK').passed;

      // 撮影用に2画面分割
      p.openDeepLink({ app: 'network', job: 'NE-09', tab: 'topology' });
      p.wm.openApp('review');
      p.wm.snapSplit('network', 'left');
      p.wm.snapSplit('review', 'right');
      document.querySelector('[data-net-trace-btn]').click();
      return { hasHdr, hasAcl, vlOk, ne02Pass };
    })()`);
    assert.equal(step2.hasHdr, true);
    assert.equal(step2.hasAcl, true);
    assert.equal(step2.vlOk, true);
    assert.equal(step2.ne02Pass, true);

    if (shotsDir) {
      await new Promise(r => setTimeout(r, 150));
      const { data } = await bidi.send('browsingContext.captureScreenshot', { context: ctx });
      fs.writeFileSync(shot('firefox-01-desktop-visualizer.png'), Buffer.from(data, 'base64'));
    }

    // 3. IndexedDB保存 → リロード → 復元 + 小画面 800x600 フィット確認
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
        fits800: wins.every(r => r.width <= area.width + 2 && r.height <= area.height + 2),
      };
    })()`);
    assert.equal(step3.restored, true);
    assert.equal(step3.fits800, true);

    const ffErrors = bidi.events
      .filter(e => e.method === 'log.entryAdded' && e.params?.level === 'error')
      .map(e => e.params.text);
    assert.deepEqual(ffErrors, [], `Firefox console errors: ${ffErrors.join('; ')}`);

    await runProductionOfficeContract({
      navigate: url => bidi.send('browsingContext.navigate', { context: ctx, url, wait: 'complete' }),
      evaluate: expr => bidi.evalJs(ctx, expr),
      preload: source => bidi.send('script.addPreloadScript', { functionDeclaration: '() => { ' + source + ' }' }),
    });
    console.log('FIREFOX_BROWSER_E2E_PASS:', JSON.stringify({
      browser: 'firefox.exe',
      protocol: 'WebDriver BiDi',
      bootMs,
      packVersion: step1.packVersion,
      visualLessons: step1.visualLessons,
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
  console.error('FIREFOX_BROWSER_E2E_FAIL:', err);
  process.exit(1);
});
