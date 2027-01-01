// Task 6: 本番向け仮想デスクトップ ウィンドウマネージャー（移動・リサイズ・最小化/最大化・2画面分割・状態保存）

export const PRODUCTION_APPS = [
  { id: 'tasks', title: '業務管理', icon: '📋', w: 780, h: 520 },
  { id: 'network', title: 'ネットワーク管理', icon: '🌐', w: 880, h: 580 },
  { id: 'terminal', title: 'ターミナル', icon: '⌨', w: 660, h: 430 },
  { id: 'files', title: 'ファイル管理', icon: '📁', w: 620, h: 430 },
  { id: 'editor', title: 'コードエディター', icon: '📝', w: 680, h: 460 },
  { id: 'sql', title: 'SQL管理', icon: '🗄', w: 660, h: 450 },
  { id: 'git', title: 'Git管理', icon: '🔀', w: 640, h: 450 },
  { id: 'chat', title: '社内チャット', icon: '💬', w: 580, h: 430 },
  { id: 'mail', title: '社内メール', icon: '✉', w: 600, h: 430 },
  { id: 'docs', title: '社内技術資料', icon: '📘', w: 680, h: 470 },
  { id: 'review', title: '提出・レビュー', icon: '✅', w: 700, h: 500 },
];

export function createDesktopWindowManager({ areaEl, iconsEl, taskbarEl, launcherEl, renderers, onLayoutChange }) {
  const windows = new Map();
  let topZ = 20;
  let focusedId = null;
  let cascade = 0;

  const getMeta = id => PRODUCTION_APPS.find(a => a.id === id) || PRODUCTION_APPS[0];

  function exportLayout() {
    const geometry = {};
    for (const [id, w] of windows) {
      geometry[id] = { x: w.x, y: w.y, w: w.w, h: w.h, minimized: w.minimized, maximized: w.maximized };
    }
    return { openApps: [...windows.keys()], focusedId, geometry };
  }

  function emitLayout() {
    if (onLayoutChange) onLayoutChange(exportLayout());
  }

  function renderIconsAndLauncher() {
    iconsEl.innerHTML = PRODUCTION_APPS.map(
      a => `<button type="button" class="desktop-icon" data-open-app="${a.id}"><span>${a.icon}</span><span>${a.title}</span></button>`,
    ).join('');
    iconsEl.querySelectorAll('[data-open-app]').forEach(btn => btn.addEventListener('click', () => openApp(btn.dataset.openApp)));

    launcherEl.innerHTML = `
      <div class="launcher-head">
        <strong>業務アプリランチャー（11種）</strong>
        <span class="badge badge-info">WorkOS</span>
      </div>
      <div class="launcher-grid">
        ${PRODUCTION_APPS.map(a => `<button type="button" class="launcher-item" data-launch="${a.id}"><span>${a.icon}</span><span>${a.title}</span></button>`).join('')}
      </div>
    `;
    launcherEl.querySelectorAll('[data-launch]').forEach(btn => {
      btn.addEventListener('click', () => {
        launcherEl.classList.add('hidden');
        openApp(btn.dataset.launch);
      });
    });
  }

  function renderTaskbar() {
    taskbarEl.innerHTML = '';
    for (const [id, win] of windows) {
      const meta = getMeta(id);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tb-item';
      if (focusedId === id && !win.minimized) btn.classList.add('active');
      if (win.minimized) btn.classList.add('minimized');
      btn.innerHTML = `<span>${meta.icon}</span><span>${meta.title}</span>`;
      btn.addEventListener('click', () => {
        if (win.minimized) {
          win.minimized = false;
          win.el.classList.remove('minimized');
          focus(id);
        } else if (focusedId === id) {
          minimize(id);
        } else {
          focus(id);
        }
      });
      taskbarEl.appendChild(btn);
    }
  }

  function fitViewport(win) {
    const width = areaEl.clientWidth;
    const height = areaEl.clientHeight;
    if (!width || !height || win.maximized) return;
    win.w = Math.min(win.w, width);
    win.h = Math.min(win.h, height);
    win.x = Math.max(0, Math.min(win.x, width - win.w));
    win.y = Math.max(0, Math.min(win.y, height - win.h));
  }

  function applyGeo(win) {
    fitViewport(win);
    win.el.style.left = `${win.x}px`;
    win.el.style.top = `${win.y}px`;
    win.el.style.width = `${win.w}px`;
    win.el.style.height = `${win.h}px`;
  }

  function focus(id) {
    const win = windows.get(id);
    if (!win) return;
    topZ += 1;
    win.z = topZ;
    win.el.style.zIndex = String(topZ);
    focusedId = id;
    for (const [k, w] of windows) w.el.classList.toggle('focused', k === id);
    renderTaskbar();
    emitLayout();
  }

  function minimize(id) {
    const win = windows.get(id);
    if (!win) return;
    win.minimized = true;
    win.el.classList.add('minimized');
    if (focusedId === id) focusedId = null;
    renderTaskbar();
    emitLayout();
  }

  function toggleMaximize(id) {
    const win = windows.get(id);
    if (!win) return;
    win.maximized = !win.maximized;
    win.el.classList.toggle('maximized', win.maximized);
    focus(id);
  }

  function snapSplit(id, side) {
    const win = windows.get(id);
    if (!win) return;
    const cw = areaEl.clientWidth || 1000;
    const ch = areaEl.clientHeight || 600;
    win.maximized = false;
    win.el.classList.remove('maximized');
    win.x = side === 'left' ? 0 : Math.floor(cw / 2);
    win.y = 0;
    win.w = Math.floor(cw / 2);
    win.h = ch;
    applyGeo(win);
    focus(id);
  }

  function close(id) {
    const win = windows.get(id);
    if (!win) return;
    win.el.remove();
    windows.delete(id);
    if (focusedId === id) {
      const rem = [...windows.keys()];
      focusedId = rem.at(-1) || null;
      if (focusedId) focus(focusedId);
    }
    renderTaskbar();
    emitLayout();
  }

  function bindDragResize(win) {
    const head = win.el.querySelector('.os-win-head');
    const handle = win.el.querySelector('.os-win-resize');
    head.addEventListener('mousedown', e => {
      if (e.target.closest('button')) return;
      focus(win.id);
      if (win.maximized) return;
      const sx = e.clientX; const sy = e.clientY;
      const ox = win.x; const oy = win.y;
      const onMove = ev => {
        win.x = Math.max(0, Math.min((areaEl.clientWidth || 1000) - 100, ox + (ev.clientX - sx)));
        win.y = Math.max(0, Math.min((areaEl.clientHeight || 600) - 50, oy + (ev.clientY - sy)));
        applyGeo(win);
      };
      const onUp = () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); emitLayout(); };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
    handle.addEventListener('mousedown', e => {
      e.stopPropagation();
      focus(win.id);
      if (win.maximized) return;
      const sx = e.clientX; const sy = e.clientY;
      const ow = win.w; const oh = win.h;
      const onMove = ev => {
        win.w = Math.max(340, Math.min((areaEl.clientWidth || 1000) - win.x, ow + (ev.clientX - sx)));
        win.h = Math.max(220, Math.min((areaEl.clientHeight || 600) - win.y, oh + (ev.clientY - sy)));
        applyGeo(win);
      };
      const onUp = () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); emitLayout(); };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  }

  function openApp(id, opts = {}) {
    const meta = getMeta(id);
    let win = windows.get(id);
    if (!win) {
      const el = document.createElement('section');
      el.className = 'os-window';
      el.dataset.winApp = id;
      el.innerHTML = `
        <div class="os-win-head">
          <strong>${meta.icon} ${meta.title}</strong>
          <div class="window-actions">
            <button type="button" class="win-btn" data-act="left" title="左半分">◧</button>
            <button type="button" class="win-btn" data-act="right" title="右半分">◨</button>
            <button type="button" class="win-btn" data-act="min" title="最小化">_</button>
            <button type="button" class="win-btn" data-act="max" title="最大化">□</button>
            <button type="button" class="win-btn close" data-act="close" title="閉じる">✕</button>
          </div>
        </div>
        <div class="os-win-body"></div>
        <div class="os-win-resize"></div>
      `;
      const cw = areaEl.clientWidth || 1000;
      const ch = areaEl.clientHeight || 600;
      const w = Math.min(meta.w, Math.max(1, cw - 36));
      const h = Math.min(meta.h, Math.max(1, ch - 28));
      const x = Math.min(cw - w - 8, 110 + (cascade % 5) * 24);
      const y = Math.min(ch - h - 8, 14 + (cascade % 5) * 20);
      cascade += 1;

      win = { id, el, bodyEl: el.querySelector('.os-win-body'), x, y, w, h, z: topZ, minimized: false, maximized: false };
      applyGeo(win);
      el.addEventListener('mousedown', () => focus(id));
      el.querySelector('[data-act="left"]').addEventListener('click', () => snapSplit(id, 'left'));
      el.querySelector('[data-act="right"]').addEventListener('click', () => snapSplit(id, 'right'));
      el.querySelector('[data-act="min"]').addEventListener('click', () => minimize(id));
      el.querySelector('[data-act="max"]').addEventListener('click', () => toggleMaximize(id));
      el.querySelector('[data-act="close"]').addEventListener('click', () => close(id));
      bindDragResize(win);
      areaEl.appendChild(el);
      windows.set(id, win);
    }
    win.minimized = false;
    win.el.classList.remove('minimized');
    focus(id);
    if (renderers[id]) renderers[id](win.bodyEl, opts);
    return win;
  }

  function restoreLayout(layout) {
    if (!layout?.openApps) return;
    for (const id of [...windows.keys()]) close(id);
    for (const id of layout.openApps) {
      const win = openApp(id);
      const g = layout.geometry?.[id];
      if (g) {
        Object.assign(win, { x: g.x, y: g.y, w: g.w, h: g.h, minimized: Boolean(g.minimized), maximized: Boolean(g.maximized) });
        applyGeo(win);
        win.el.classList.toggle('minimized', win.minimized);
        win.el.classList.toggle('maximized', win.maximized);
      }
    }
    if (layout.focusedId && windows.has(layout.focusedId)) focus(layout.focusedId);
  }

  function refreshAll() {
    for (const [id, win] of windows) {
      if (renderers[id]) renderers[id](win.bodyEl, {});
    }
  }

  function cycleWindow() {
    const ids = [...windows.keys()];
    if (!ids.length) return;
    const next = ids[(ids.indexOf(focusedId) + 1) % ids.length];
    const win = windows.get(next);
    if (win) {
      win.minimized = false;
      win.el.classList.remove('minimized');
      focus(next);
    }
  }

  window.addEventListener('resize', () => {
    const cw = areaEl.clientWidth;
    const ch = areaEl.clientHeight;
    if (!cw || !ch) return;
    for (const win of windows.values()) {
      if (!win.maximized) applyGeo(win);
    }
  });

  renderIconsAndLauncher();

  return {
    openApp,
    close,
    minimize,
    toggleMaximize,
    snapSplit,
    focus,
    cycleWindow,
    refreshAll,
    exportLayout,
    restoreLayout,
    getOpenApps: () => [...windows.keys()],
    getFocusedId: () => focusedId,
  };
}
