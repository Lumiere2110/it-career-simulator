// Production UI Entry Module — connects directly to Codex v7 (src/core) + Claude Code (src/virtual) + Antigravity (src/network & src/ui)
import { addNetworkCareer } from '../core/network-career.mjs';
import { dbeIds } from '../core/dbe-plans.mjs';
import { createIntegratedPack, integratedIds } from '../core/virtual-pack.mjs';
import { createSqlJsEngine } from '../virtual/db/engine-sqljs.mjs';
import { createWasmEngine } from '../virtual/db/engine-wasm.mjs';
import { createCoreBridge, createIndexedDbStorage } from './core-bridge.mjs';
import { createProductionOffice3D, OFFICE_FACILITIES } from './office-3d.mjs';
import {
  loadNpcDialogueCatalog,
  OFFICE_TECH_SHELF_DOCS,
  OFFICE_WHITEBOARD_TOPICS,
  resolveDialogueText,
} from './office3d/config.mjs';
import { createDesktopWindowManager } from './window-manager.mjs';
import { createMentorDemoController } from './mentor-demo.mjs';
import { createNetworkVisualizer } from './network-visualizer.mjs';
import { createVisualLearningRenderer } from './visual-learning/renderer.mjs';
import { validateVisualLesson } from './visual-learning/schema.mjs';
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
  const [baseRes, termRes, netRes, variantsRes] = await Promise.all([
    fetch('/fixtures/foundation-pack.json'),
    fetch('/fixtures/terminal-lessons.json'),
    fetch('/fixtures/network-lessons.json'),
    fetch('/fixtures/dbe-variants.json'),
  ]);
  const [base, termLessons, netLessons, variants] = await Promise.all([
    baseRes.json(),
    termRes.json(),
    netRes.json(),
    variantsRes.ok ? variantsRes.json() : null,
  ]);
  const allIds = [...integratedIds, ...dbeIds];
  const records = new Map(
    await Promise.all(
      allIds.map(async id => {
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
  let dbeEngine = null;
  try {
    const wasmRes = await fetch('/src/virtual/db/vendor/sqlite3.wasm');
    if (wasmRes.ok) {
      dbeEngine = await createWasmEngine({
        wasm: await wasmRes.arrayBuffer(),
        now: () => performance.now(),
      });
    }
  } catch {
    dbeEngine = null;
  }
  const integrated = createIntegratedPack(
    base,
    termLessons,
    netLessons,
    records,
    sqlEngine,
    dbeEngine && variants ? { dbeEngine, variants } : {},
  );
  return addNetworkCareer(integrated);
}

async function loadExternalVisualLessons() {
  try {
    const res = await fetch('/assets/ui/visual-lessons/index.json');
    if (!res.ok) return [];
    const manifest = await res.json();
    const loaded = await Promise.all(
      (manifest.lessons || []).map(async file => {
        const r = await fetch(`/assets/ui/visual-lessons/${file}`);
        if (!r.ok) return null;
        const json = await r.json();
        return validateVisualLesson(json).valid ? json : null;
      }),
    );
    return loaded.filter(Boolean);
  } catch {
    return [];
  }
}

function parseHashDeepLink() {
  const raw = (window.location.hash || '').replace(/^#/, '');
  if (!raw) return null;
  const params = new URLSearchParams(raw);
  const app = params.get('app');
  if (!app) return null;
  return {
    app,
    job: params.get('job') || null,
    tab: params.get('tab') || null,
    device: params.get('device') || null,
    docsTab: params.get('docsTab') || null,
    lesson: params.get('lesson') || null,
  };
}

async function bootstrap() {
  const [pack, visualLessons, dialogueCatalog] = await Promise.all([
    loadCodexIntegratedPack(),
    loadExternalVisualLessons(),
    loadNpcDialogueCatalog(),
  ]);
  const storage = typeof indexedDB !== 'undefined' ? createIndexedDbStorage() : null;
  const bridge = createCoreBridge({ pack, storageAdapter: storage });
  const visualLearning = createVisualLearningRenderer({ lessons: visualLessons, onToast: showToast });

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

  function openDeepLink({ app, job, tab, device, docsTab, lesson } = {}) {
    if (!bridge.getGameState()) bridge.startCodexGame('technical');
    if (job) {
      bridge.selectNetworkJob(job);
      networkVisualizer.resetForJob();
    }
    setViewMode('desktop');
    const opts = {};
    if (tab) opts.subTab = tab;
    if (device) opts.deviceId = device;
    if (docsTab) opts.docsTab = docsTab;
    if (lesson) opts.lesson = lesson;
    wm.openApp(app || 'tasks', opts);
    syncHeaderState();
  }

  const apps = createProductionApps({
    bridge,
    networkVisualizer,
    mentorDemo,
    visualLearning,
    openApp: (id, opts) => {
      if (viewMode !== 'desktop') setViewMode('desktop');
      wm.openApp(id, opts);
    },
    openDeepLink,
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

  function closeInteractCard() {
    const card = document.getElementById('office-interact-card');
    if (card.classList.contains('hidden')) return;
    card.classList.add('hidden');
    office3D?.setInteractionPanelOpen?.(false);
    document.getElementById('office-canvas')?.focus();
  }

  function handleOfficeInteract(obj) {
    const card = document.getElementById('office-interact-card');
    const title = document.getElementById('oi-title');
    const body = document.getElementById('oi-body');
    const actions = document.getElementById('oi-actions');
    const job = bridge.getNetworkJob();

    if (obj.kind === 'pc') {
      closeInteractCard();
      setViewMode('desktop');
      if (wm.getOpenApps().length === 0) { wm.openApp('tasks'); wm.openApp('network'); }
      return;
    }
    card.classList.remove('hidden');
    office3D?.setInteractionPanelOpen?.(true, ['mentor', 'colleague'].includes(obj.kind) ? obj.id : null);
    title.textContent = obj.label;
    actions.innerHTML = '';

    if (obj.kind === 'mentor' || obj.kind === 'colleague') {
      const npcId = obj.kind === 'mentor' ? 'npc_mentor' : (obj.id === 'npc_colleague_db' ? 'npc_colleague_db' : 'npc_colleague');
      const npc = dialogueCatalog.npcs[npcId];
      const vars = { taskTitle: job?.title || '', phase: bridge.getGameState()?.phase || '研修' };
      const renderNode = nodeId => {
        const node = nodeId !== 'root' ? npc?.nodes?.[nodeId] : null;
        const raw = node
          ? (vars.taskTitle && node.textWithTask ? node.textWithTask : node.textNoTask ?? node.text ?? '')
          : (vars.taskTitle && npc?.greetingWithTask ? npc.greetingWithTask : npc?.greetingNoTask ?? '');
        title.textContent = npc?.roleLabel ? `${npc.name} — ${npc.roleLabel}` : (npc?.name || obj.label);
        body.textContent = resolveDialogueText(raw, vars);
        actions.replaceChildren();
        const choices = node ? (node.choices ?? []) : (npc?.choices ?? []);
        for (const c of choices) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'btn btn-secondary btn-xs';
          b.textContent = c.label;
          b.addEventListener('click', () => renderNode(c.id));
          actions.appendChild(b);
        }
        if (obj.kind === 'mentor') {
          const demoBtn = document.createElement('button');
          demoBtn.type = 'button';
          demoBtn.className = 'btn btn-primary btn-xs';
          demoBtn.textContent = 'PCで上司の実演を見る';
          demoBtn.addEventListener('click', () => { closeInteractCard(); setViewMode('desktop'); mentorDemo.start(job.demoSteps || []); });
          actions.appendChild(demoBtn);
        }
      };
      renderNode('root');
    } else if (obj.kind === 'whiteboard') {
      let activeIdx = 0;
      const drawWb = () => {
        const t = OFFICE_WHITEBOARD_TOPICS[activeIdx];
        title.textContent = `研修室ホワイトボード — ${t.heading}`;
        body.textContent = `${t.nodes.join(' → ')} ／ ${t.note}`;
        actions.replaceChildren();
        OFFICE_WHITEBOARD_TOPICS.forEach((topic, idx) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = idx === activeIdx ? 'btn btn-primary btn-xs' : 'btn btn-secondary btn-xs';
          b.textContent = topic.label;
          b.addEventListener('click', () => { activeIdx = idx; drawWb(); });
          actions.appendChild(b);
        });
      };
      drawWb();
    } else if (obj.kind === 'bookshelf') {
      let catIdx = 0;
      const drawShelf = () => {
        const g = OFFICE_TECH_SHELF_DOCS[catIdx];
        title.textContent = `${obj.label || '社内技術書棚'}（${g.category}）`;
        body.textContent = g.items.map(i => `【${i.title}】${i.body}`).join(' ／ ');
        actions.replaceChildren();
        OFFICE_TECH_SHELF_DOCS.forEach((grp, idx) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = idx === catIdx ? 'btn btn-primary btn-xs' : 'btn btn-secondary btn-xs';
          b.textContent = grp.category;
          b.addEventListener('click', () => { catIdx = idx; drawShelf(); });
          actions.appendChild(b);
        });
      };
      drawShelf();
    } else if (obj.kind === 'rack' || obj.kind === 'netlab' || obj.kind === 'netdevice') {
      const linkSummary = bridge.networkSimulator.state.links.map(l => `${l.id}: ${l.a.deviceId}⇔${l.b.deviceId} (${l.up ? 'UP' : 'DOWN'})`).join(' / ');
      body.textContent = `実状態連動中（${job.id}）: ${linkSummary}`;
    } else if (obj.kind === 'meeting') {
      title.textContent = obj.label || '会議設備';
      body.textContent = '大型プレゼンモニターと会議スピーカーフォンです。研修・仕様確認・レビュー準備に利用します。';
    } else if (obj.kind === 'directory') {
      title.textContent = obj.label || 'オフィスフロア案内板';
      body.textContent = '移動先の施設を選ぶと3D空間内で直接移動できます。';
      for (const fac of OFFICE_FACILITIES) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn btn-secondary btn-xs';
        b.textContent = fac.name;
        b.addEventListener('click', () => { closeInteractCard(); office3D.teleportToFacility(fac.id); });
        actions.appendChild(b);
      }
    } else {
      body.textContent = '設備を確認しました。';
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

  // 3Dオフィス快適設定（カメラ切替・酔い軽減・詳細グラフィック/操作設定パネル）
  document.getElementById('office-cam-mode')?.addEventListener('change', e => {
    office3D.updateSettings({ cameraMode: e.target.value });
    showToast(e.target.value === 'fixed' ? '固定視点モードへ切り替えました（画面酔い軽減）。' : '一人称自由移動モードへ切り替えました。', 'ok');
  });
  document.getElementById('office-reduced-motion')?.addEventListener('change', e => {
    office3D.updateSettings({ reducedMotion: e.target.checked });
  });
  document.getElementById('office-settings-btn')?.addEventListener('click', () => {
    office3D.openSettings();
  });
  // 仮想デスクトップ内の控えめなタイピング音・クリック音連携（音量/ミュート設定に連動）
  document.getElementById('desktop-view')?.addEventListener('keydown', e => {
    if (e.key.length === 1 || e.key === 'Enter' || e.key === 'Backspace') office3D.playKeySound?.();
  });
  document.getElementById('desktop-view')?.addEventListener('mousedown', e => {
    if (e.target.closest('button, a, .desktop-icon')) office3D.playClickSound?.();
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
  document.getElementById('oi-close').addEventListener('click', closeInteractCard);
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
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && viewMode !== 'title') {
      e.preventDefault();
      doSave();
    } else if (e.key === 'Escape') {
      glossaryPop.classList.add('hidden');
      document.getElementById('app-launcher').classList.add('hidden');
      closeInteractCard();
    }
  });

  window.addEventListener('hashchange', () => {
    const dl = parseHashDeepLink();
    if (dl) openDeepLink(dl);
  });

  const initialDeepLink = parseHashDeepLink();
  if (initialDeepLink) openDeepLink(initialDeepLink);

  globalThis.__ITCS_PROD__ = { bridge, wm, office3D, mentorDemo, networkVisualizer, visualLearning, setViewMode, openDeepLink };
}

bootstrap().catch(err => {
  showToast(`初期化エラー: ${err.message}`, 'warn');
  console.error(err);
});
