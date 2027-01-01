import { dbeIds } from '../core/dbe-plans.mjs';
// Production UI Entry Module — connects directly to Codex (src/core) + Claude Code (src/virtual) + Antigravity (src/network & src/ui)
import { createIntegratedPack, integratedIds } from '../core/virtual-pack.mjs';
import { createSqlJsEngine } from '../virtual/db/engine-sqljs.mjs';
import { createCoreBridge, createIndexedDbStorage } from './core-bridge.mjs';
import { createProductionOffice3D, OFFICE_FACILITIES } from './office-3d.mjs';
import { createDesktopWindowManager } from './window-manager.mjs';
import { createMentorDemoController } from './mentor-demo.mjs';
import { createNetworkVisualizer } from './network-visualizer.mjs';
import { createProductionApps, GLOSSARY_DB } from './production-apps.mjs';

function showToast(msg, tone = '') {
  const host = document.getElementById('toast-container');
  if (!host) return;
  const el = document.createElement('div');
  el.className = 'toast' + (tone ? ' ' + tone : '');
  el.textContent = msg;
  host.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

async function loadCodexIntegratedPack() {
  const [baseRes, termRes, netRes] = await Promise.all([
    fetch('/fixtures/foundation-pack.json'),
    fetch('/fixtures/terminal-lessons.json'),
    fetch('/fixtures/network-lessons.json'),
  ]);
  const [base, termLessons, netLessons] = await Promise.all([baseRes.json(), termRes.json(), netRes.json()]);
  const records = new Map(
    await Promise.all(
      [...integratedIds, ...dbeIds].map(async id => {
        const [t, c] = await Promise.all([
          fetch(`/src/virtual/training/tasks/${id}.json`).then(r => r.json()),
          fetch(`/src/virtual/training/cases/${id}.json`).then(r => r.json()),
        ]);
        return [id, { task: t, cases: c }];
      }),
    ),
  );
  let sqlEngine = null;
  if (typeof globalThis.initSqlJs === 'function') {
    const sql = await globalThis.initSqlJs({ locateFile: () => '/sqlite/sql-wasm.wasm' });
    sqlEngine = createSqlJsEngine(sql);
  }
  return createIntegratedPack(base, termLessons, netLessons, records, sqlEngine);
}

async function bootstrap() {
  const pack = await loadCodexIntegratedPack();
  const storage = typeof indexedDB !== 'undefined' ? createIndexedDbStorage() : null;
  const bridge = createCoreBridge({ pack, storageAdapter: storage });

  let viewMode = 'title'; // 'title' | 'office' | 'desktop'
  let selectedSlot = '1';

  const setViewMode = mode => {
    viewMode = mode;
    document.getElementById('title-view').classList.toggle('hidden', mode !== 'title');
    document.getElementById('office-view').classList.toggle('hidden', mode !== 'office');
    document.getElementById('desktop-view').classList.toggle('hidden', mode !== 'desktop');
    office3D.setActive(mode === 'office');
    if (mode !== 'desktop') document.getElementById('app-launcher').classList.add('hidden');
  };

  let wm;
  const mentorDemo = createMentorDemoController({
    spotlightEl: document.getElementById('demo-spotlight'),
    cursorEl: document.getElementById('demo-ghost-cursor'),
    captionBarEl: document.getElementById('demo-caption-bar'),
    onOpenApp: (appId, opts) => {
      if (viewMode !== 'desktop') setViewMode('desktop');
      wm.openApp(appId, opts);
    },
    onHandoffToIndependent: () => showToast('自主作業へ切り替えました。自分の操作で課題を進めてください。', 'ok'),
  });

  const networkVisualizer = createNetworkVisualizer({
    bridge,
    onToast: showToast,
    onChange: () => wm.refreshAll(),
  });

  const apps = createProductionApps({
    bridge,
    networkVisualizer,
    mentorDemo,
    openApp: (id, opts) => {
      if (viewMode !== 'desktop') setViewMode('desktop');
      wm.openApp(id, opts);
    },
    onToast: showToast,
    onRefresh: () => {
      wm.refreshAll();
      syncHeaderState();
    },
  });

  wm = createDesktopWindowManager({
    areaEl: document.getElementById('desktop-area'),
    iconsEl: document.getElementById('desktop-icons'),
    taskbarEl: document.getElementById('tb-windows'),
    launcherEl: document.getElementById('app-launcher'),
    renderers: apps,
    onLayoutChange: layout => bridge.setWindowLayoutState(layout),
  });

  function renderFacilityPills(currentId) {
    const job = bridge.getNetworkJob();
    const wrap = document.getElementById('office-room-pills');
    wrap.innerHTML = OFFICE_FACILITIES.map(
      f => `<button type="button" class="room-pill ${f.id === currentId ? 'active' : ''} ${f.id === job.objectiveLocation ? 'objective' : ''}" data-go-fac="${f.id}">${f.id === job.objectiveLocation ? '★ ' : ''}${f.name}</button>`,
    ).join('');
    wrap.querySelectorAll('[data-go-fac]').forEach(b => b.addEventListener('click', () => office3D.teleportToFacility(b.dataset.goFac)));
  }

  function handleOfficeInteract(obj) {
    const card = document.getElementById('office-interact-card');
    const title = document.getElementById('oi-title');
    const body = document.getElementById('oi-body');
    const actions = document.getElementById('oi-actions');
    const job = bridge.getNetworkJob();

    if (obj.kind === 'pc') {
      card.classList.add('hidden');
      setViewMode('desktop');
      if (wm.getOpenApps().length === 0) { wm.openApp('tasks'); wm.openApp('network'); }
      return;
    }
    card.classList.remove('hidden');
    title.textContent = obj.label;
    actions.innerHTML = '';

    if (obj.kind === 'mentor') {
      body.textContent = `佐藤（上司）：現在の担当は ${job.title} です。隔離環境での実演を見ることも、そのままPCで作業することもできます。`;
      actions.innerHTML = '<button type="button" class="btn btn-primary btn-xs" id="oi-demo">PCで上司の実演を見る</button><button type="button" class="btn btn-secondary btn-xs" id="oi-pc">PCで作業する</button>';
      actions.querySelector('#oi-demo').addEventListener('click', () => { card.classList.add('hidden'); setViewMode('desktop'); mentorDemo.start(job.demoSteps || []); });
      actions.querySelector('#oi-pc').addEventListener('click', () => { card.classList.add('hidden'); setViewMode('desktop'); wm.openApp('network'); });
    } else if (obj.kind === 'whiteboard') {
      body.textContent = '研修室ホワイトボード：共通研修 CT-05（ネットワーク基礎）または CT-07（セキュリティ基礎）を開始できます。';
      actions.innerHTML = '<button type="button" class="btn btn-primary btn-xs" id="oi-ct05">CT-05 ネットワーク基礎</button><button type="button" class="btn btn-secondary btn-xs" id="oi-ct07">CT-07 セキュリティ基礎</button>';
      actions.querySelector('#oi-ct05').addEventListener('click', () => { card.classList.add('hidden'); bridge.selectNetworkJob('CT-05'); networkVisualizer.resetForJob(); setViewMode('desktop'); wm.openApp('network'); });
      actions.querySelector('#oi-ct07').addEventListener('click', () => { card.classList.add('hidden'); bridge.selectNetworkJob('CT-07'); networkVisualizer.resetForJob(); setViewMode('desktop'); wm.openApp('network'); });
    } else if (obj.kind === 'rack' || obj.kind === 'netlab') {
      const linkSummary = bridge.networkSimulator.state.links.map(l => `${l.id}: ${l.a.deviceId}⇔${l.b.deviceId} (${l.up ? 'UP' : 'DOWN'})`).join(' / ');
      body.textContent = `物理機器状態（${job.id}）: ${linkSummary}`;
      actions.innerHTML = '<button type="button" class="btn btn-primary btn-xs" id="oi-nw">PCのネットワーク管理で構成編集</button>';
      actions.querySelector('#oi-nw').addEventListener('click', () => { card.classList.add('hidden'); setViewMode('desktop'); wm.openApp('network', { subTab: 'config' }); });
    } else {
      body.textContent = '同僚（PG/DB連携）：共通研修の仮想端末・Git・SQLite WASMおよびPJ-01連携成果物をPCの業務管理から確認できます。';
      actions.innerHTML = '<button type="button" class="btn btn-primary btn-xs" id="oi-tasks">業務管理を開く</button>';
      actions.querySelector('#oi-tasks').addEventListener('click', () => { card.classList.add('hidden'); setViewMode('desktop'); wm.openApp('tasks'); });
    }
  }

  const office3D = createProductionOffice3D(document.getElementById('office-canvas'), {
    onRoomChange: f => {
      document.getElementById('office-room-badge').textContent = f.name;
      renderFacilityPills(f.id);
    },
    onInteract: handleOfficeInteract,
    getStatus: () => {
      const job = bridge.getNetworkJob();
      const hasFault = !job.evaluate(bridge.networkSimulator).passed;
      return { objectiveRoomId: job.objectiveLocation || 'player_desk', hasFault, summary: job.id };
    },
  });

  function syncHeaderState() {
    const job = bridge.getNetworkJob();
    const gs = bridge.getGameState();
    document.getElementById('office-task-badge').textContent = `NW: ${job.id} / Codex: ${gs?.phase || '-'}`;
    document.getElementById('desktop-task-badge').textContent = `NW: ${job.id} (${bridge.getNetworkProgress().completedIds.length}/${bridge.networkCatalog.length}承認)`;
    renderFacilityPills(office3D.getCurrentFacility().id);
  }

  bridge.subscribe(() => {
    syncHeaderState();
    wm.refreshAll();
  });

  // タイトル・ナビ・保存復元・用語ポップオーバー配線
  document.getElementById('btn-new-technical').addEventListener('click', () => {
    bridge.startCodexGame('technical');
    bridge.selectNetworkJob('NE-01');
    networkVisualizer.resetForJob();
    office3D.teleportToFacility('player_desk');
    setViewMode('office');
  });
  document.getElementById('btn-new-player').addEventListener('click', () => {
    bridge.startCodexGame('player');
    bridge.selectNetworkJob('CT-05');
    networkVisualizer.resetForJob();
    office3D.teleportToFacility('training_room');
    setViewMode('office');
  });
  document.getElementById('btn-load-slot').addEventListener('click', async () => {
    try {
      const loaded = await bridge.loadFromSlot(selectedSlot);
      if (!loaded) { showToast(`スロット ${selectedSlot} は空です。`, 'warn'); return; }
      networkVisualizer.resetForJob();
      setViewMode('desktop');
      wm.restoreLayout(bridge.getWindowLayoutState());
      showToast(`スロット ${selectedSlot} から復元しました。`, 'ok');
    } catch (e) {
      showToast(`読み込み失敗: ${e.message}`, 'warn');
    }
  });
  document.getElementById('slot-select').addEventListener('change', e => { selectedSlot = e.target.value; });

  const doSave = async () => {
    try {
      await bridge.saveToSlot(selectedSlot);
      showToast(`スロット ${selectedSlot} へ保存しました（Codexセーブ + UI/NW状態）。`, 'ok');
    } catch (e) {
      showToast(`保存失敗: ${e.message}`, 'warn');
    }
  };
  document.getElementById('office-save-btn').addEventListener('click', doSave);
  document.getElementById('desktop-save-btn').addEventListener('click', doSave);
  document.getElementById('office-open-pc').addEventListener('click', () => {
    setViewMode('desktop');
    if (wm.getOpenApps().length === 0) { wm.openApp('tasks'); wm.openApp('network'); }
  });
  document.getElementById('desktop-to-office').addEventListener('click', () => setViewMode('office'));
  document.getElementById('oi-close').addEventListener('click', () => document.getElementById('office-interact-card').classList.add('hidden'));
  document.getElementById('btn-launcher').addEventListener('click', e => {
    e.stopPropagation();
    document.getElementById('app-launcher').classList.toggle('hidden');
  });

  // インライン用語ポップオーバー
  const glossaryPop = document.getElementById('glossary-popover');
  document.addEventListener('click', e => {
    const term = e.target.closest('.glossary-term');
    if (term && GLOSSARY_DB[term.dataset.term]) {
      const entry = GLOSSARY_DB[term.dataset.term];
      glossaryPop.innerHTML = `<strong>📖 ${entry.term}</strong><p style="margin:5px 0;">${entry.short}</p><div style="font-size:12px; color:var(--text-sub);">${entry.example}</div>`;
      glossaryPop.classList.remove('hidden');
      const r = term.getBoundingClientRect();
      glossaryPop.style.left = `${Math.min(window.innerWidth - 340, Math.max(10, r.left))}px`;
      glossaryPop.style.top = `${Math.min(window.innerHeight - 140, r.bottom + 6)}px`;
      return;
    }
    if (!e.target.closest('#glossary-popover')) glossaryPop.classList.add('hidden');
    if (!e.target.closest('#app-launcher') && !e.target.closest('#btn-launcher')) {
      document.getElementById('app-launcher').classList.add('hidden');
    }
  });

  window.addEventListener('keydown', e => {
    if (e.altKey && e.key.toLowerCase() === 'o') {
      e.preventDefault();
      if (viewMode === 'office') setViewMode('desktop');
      else if (viewMode === 'desktop') setViewMode('office');
    } else if (e.altKey && e.key === 'Tab' && viewMode === 'desktop') {
      e.preventDefault();
      wm.cycleWindow();
    }
  });

  globalThis.__ITCS_PROD__ = { bridge, wm, office3D, mentorDemo, networkVisualizer, setViewMode };
}

bootstrap().catch(err => {
  showToast(`初期化エラー: ${err.message}`, 'warn');
  console.error(err);
});
