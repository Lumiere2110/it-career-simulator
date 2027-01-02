import { loadVisualCatalog } from './visual-learning/catalog.mjs';
import { createVisualLearningRenderer } from './visual-learning/renderer.mjs';
import { createProductionOffice3D, OFFICE_FACILITIES } from './office-3d.mjs';
import { createDesktopWindowManager, PRODUCTION_APPS } from './window-manager.mjs';
import { createMentorDemoController } from './mentor-demo.mjs';

const byId = id => document.getElementById(id);
const appIds = new Set(PRODUCTION_APPS.map(app => app.id));

export function validDesktopLayout(raw) {
  if (!raw || !Array.isArray(raw.openApps) || !raw.geometry) return null;
  const openApps = [...new Set(raw.openApps.filter(id => appIds.has(id)))];
  const geometry = {};
  for (const id of openApps) {
    const g = raw.geometry[id];
    if (![g?.x, g?.y, g?.w, g?.h].every(n => Number.isFinite(n) && n >= 0 && n <= 4096) || g.w < 180 || g.h < 120) continue;
    geometry[id] = { x: g.x, y: g.y, w: g.w, h: g.h, minimized: g.minimized === true, maximized: g.maximized === true };
  }
  return { openApps, focusedId: openApps.includes(raw.focusedId) ? raw.focusedId : 'tasks', geometry };
}

export function createOfficeShell({ root, getContext, createOffice = createProductionOffice3D }) {
  const titleHost = byId('title-game');
  const panels = new Map();
  let mode = 'title';
  const visualHost = document.createElement('section');
  visualHost.className = 'career-panel';
  visualHost.textContent = '視覚教材を読み込んでいます。';
  let visual;
  let visualLoading;
  function mountVisual(host) {
    host.append(visualHost);
    if (visualLoading) return;
    visualLoading = loadVisualCatalog().then(lessons => {
      if (!lessons.length) {
        visualHost.textContent = '現在表示できる視覚教材はありません。';
        return;
      }
      visual = createVisualLearningRenderer({ lessons });
      try { visual.render(visualHost); }
      catch { visualHost.textContent = '視覚教材を表示できませんでした。'; }
    });
  }
  let wm;
  let office;
  let officeActive = false;
  const interactionPanel = byId('office-dialogue');
  const interactionTitle = byId('office-dialogue-title');
  const interactionText = byId('office-dialogue-text');
  const interactionAction = byId('office-dialogue-action');
  const interactionClose = byId('office-dialogue-close');
  function syncOfficeActivity() {
    const active = mode === 'office' && !document.hidden && document.hasFocus();
    if (active === officeActive) return;
    officeActive = active;
    office?.setActive(active);
  }
  function navigate(view) {
    const changed = mode !== view;
    if (view !== 'office') closeInteraction(false);
    mode = view;
    for (const name of ['title', 'office', 'desktop']) byId(name + '-view').classList.toggle('hidden', name !== view);
    if (view !== 'office' && document.pointerLockElement === canvas) document.exitPointerLock();
    if (changed && view === 'office') (office ? canvas : byId('office-open-pc')).focus();
    if (changed && view === 'desktop') byId('desktop-to-office').focus();
    syncOfficeActivity();
    if (view !== 'desktop') {
      byId('app-launcher').classList.add('hidden');
      visual?.stopPlay();
    }
    if (view === 'desktop' && !wm.getOpenApps().includes('tasks')) wm.openApp('tasks');
  }
  function renderApp(id, host) {
    if (id === 'tasks') {
      if (mode !== 'title' && root.parentElement !== host) host.replaceChildren(root);
      return;
    }
    const panel = panels.get(id)?.element;
    if (id === 'docs') {
      if (panel && panel.parentElement !== host) host.prepend(panel);
      if (visualHost.parentElement !== host) mountVisual(host);
      return;
    }
    if (panel) {
      if (panel.parentElement !== host) host.replaceChildren(panel);
      return;
    }
    const message = document.createElement('p');
    message.textContent = '業務管理で対応する業務を選択してください。';
    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'btn btn-secondary';
    link.textContent = '業務管理を開く';
    link.onclick = () => wm.openApp('tasks');
    host.replaceChildren(message, link);
  }
  const restoreClosedPanels = ({ openApps }) => {
    if (!openApps.includes('docs')) visual?.stopPlay();
    for (const [id, { anchor, element }] of panels) {
      if (!openApps.includes(id) && anchor.parentNode && anchor.nextSibling !== element) anchor.after(element);
    }
  };
  wm = createDesktopWindowManager({
    areaEl: byId('desktop-area'), iconsEl: byId('desktop-icons'),
    taskbarEl: byId('tb-windows'), launcherEl: byId('app-launcher'),
    renderers: Object.fromEntries([...appIds].map(id => [id, host => renderApp(id, host)])),
    onLayoutChange: restoreClosedPanels,
  });
  const mentor = createMentorDemoController({
    spotlightEl: byId('demo-spotlight'), cursorEl: byId('demo-ghost-cursor'),
    captionBarEl: byId('demo-caption-bar'),
    onOpenApp: id => { navigate('desktop'); wm.openApp(appIds.has(id) ? id : 'tasks'); },
  });
  function openMentorDemo() {
    const task = getContext()?.task;
    const steps = (task?.guidance ?? []).filter(item => item.mode === 'demonstration')
      .map(item => ({ title: task.title, caption: item.text, appId: 'tasks', selector: '#app' }));
    navigate('desktop');
    wm.openApp('chat');
    if (steps.length) mentor.start(steps);
  }
  function openPc() { navigate('desktop'); wm.openApp('tasks'); }
  function closeInteraction(restoreFocus = true) {
    if (!interactionPanel || interactionPanel.classList.contains('hidden')) return;
    interactionPanel.classList.add('hidden');
    interactionAction.onclick = null;
    office?.setInteractionPanelOpen?.(false);
    if (restoreFocus && mode === 'office') (office ? canvas : byId('office-mentor')).focus();
  }
  function showInteraction(obj) {
    const task = getContext()?.task;
    const title = task?.title;
    let heading, message, action;
    switch (obj.kind) {
      case 'mentor':
        heading = '佐藤（上司）';
        message = title ? '「' + title + '」は仕様と完了条件を確認してから取りかかろう。困ったらいつでも相談してね。'
          : 'お疲れさま。自席のPCで業務管理を確認して、今日の仕事を始めよう。';
        action = openMentorDemo;
        break;
      case 'colleague':
        heading = obj.id === 'npc_colleague_db' ? '同僚（DB・運用担当）' : '同僚（PG担当）';
        message = obj.id === 'npc_colleague_db'
          ? 'データを変更する前は、対象行とバックアップを確認しておこう。困ったときは声をかけてね。'
          : 'お疲れさま！ 作業を始める前に仕様書を確認して、変更したらテストしておこう。';
        break;
      case 'whiteboard':
        heading = '研修室のホワイトボード';
        message = title ? '現在の業務：' + title + '。仕様確認 → 作業 → 動作確認 → 提出・レビュー。'
          : '業務の流れ：仕様確認 → 作業 → 動作確認 → 提出・レビュー。';
        break;
      case 'rack':
        heading = obj.label || 'サーバーラック';
        message = obj.id === 'server_rack_a'
          ? 'ファイアウォールやルーターを収容するラック。機器の表示灯やケーブル接続を目視で確認する設備です。'
          : 'Web・データベースサーバーを収容するラック。機器の表示灯やケーブル接続を目視で確認する設備です。';
        break;
      case 'netlab':
        heading = 'ネットワーク検証台';
        message = 'ルーターやスイッチの設定・接続を本番環境に反映する前に検証する場所です。詳細な設定作業は自席のネットワーク管理から行えます。';
        break;
      default:
        heading = obj.label || '設備';
        message = '設備を確認しました。';
    }
    interactionTitle.textContent = heading;
    interactionText.textContent = message;
    interactionAction.classList.toggle('hidden', !action);
    interactionAction.onclick = action || null;
    interactionPanel.classList.remove('hidden');
    office?.setInteractionPanelOpen?.(true, ['mentor', 'colleague'].includes(obj.kind) ? obj.id : null);
    interactionClose.focus();
  }
  interactionClose.onclick = () => closeInteraction();
  function talkToMentor() { showInteraction({ kind: 'mentor', id: 'npc_mentor' }); }
  const canvas = byId('office-canvas');
  try {
    office = createOffice(canvas, {
      canPrepareShaders: () => mode === 'title',
      onRoomChange: facility => {
        byId('office-room-badge').textContent = facility.name;
        for (const button of byId('office-room-pills').children) {
          button.classList.toggle('active', button.dataset.goFac === facility.id);
        }
      },
      onInteract: obj => {
        if (obj.kind === 'pc') return openPc();
        showInteraction(obj);
      },
      onSettingsChange: next => { byId('office-low-motion').checked = next.reducedMotion; },
      getStatus: () => {
        const task = getContext()?.task;
        return { objectiveRoomId: task?.phase === 'common' ? 'training_room' : 'player_desk',
          hasFault: false, summary: task?.id ?? '' };
      },
    });
  } catch {
    office = null;
  }
  if (!office) {
    byId('office-stage').classList.add('hidden');
    byId('office-fallback').classList.remove('hidden');
  }
  const topbarRight = byId('office-open-pc')?.parentElement;
  if (topbarRight && office) {
    const settingsBtn = document.createElement('button');
    settingsBtn.type = 'button';
    settingsBtn.className = 'btn btn-secondary';
    settingsBtn.id = 'office-settings-btn';
    settingsBtn.textContent = '⚙ 3D設定';
    settingsBtn.onclick = () => { closeInteraction(false); office.openSettings(); };
    topbarRight.insertBefore(settingsBtn, byId('office-mentor'));
  }
  for (const facility of OFFICE_FACILITIES) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'room-pill';
    button.dataset.goFac = facility.id;
    button.textContent = facility.name;
    button.disabled = !office;
    button.onclick = () => { closeInteraction(false); office.teleportToFacility(facility.id); };
    byId('office-room-pills').append(button);
  }
  const settings = byId('office-low-motion');
  settings.checked = office?.getSettings().reducedMotion ?? false;
  settings.disabled = !office;
  settings.onchange = () => office?.updateSettings({ reducedMotion: settings.checked });
  canvas.addEventListener('focus', syncOfficeActivity);
  canvas.addEventListener('pointerdown', syncOfficeActivity, { capture: true });
  window.addEventListener('blur', syncOfficeActivity);
  window.addEventListener('focus', syncOfficeActivity);
  document.addEventListener('visibilitychange', syncOfficeActivity);
  byId('office-open-pc').onclick = openPc;
  byId('office-mentor').onclick = talkToMentor;
  byId('desktop-to-office').onclick = () => { mentor.stop(); navigate('office'); };
  byId('btn-launcher').onclick = () => byId('app-launcher').classList.toggle('hidden');
  window.addEventListener('keydown', event => {
    if (mode === 'office' && !interactionPanel.classList.contains('hidden') && event.key === 'Escape') {
      event.preventDefault();
      closeInteraction();
      return;
    }
    if (!event.altKey || event.repeat || event.isComposing || mode === 'title') return;
    if (event.key.toLowerCase() === 'o') {
      event.preventDefault();
      if (mode === 'office') openPc();
      else { mentor.stop(); navigate('office'); }
    } else if (mode === 'desktop' && event.key === 'Tab') {
      event.preventDefault();
      wm.cycleWindow();
    }
  });
  titleHost.append(root);
  navigate('title');
  return {
    start() {
      mentor.stop();
      navigate('office');
      office?.teleportToFacility('player_desk');
      // Keep the workspace attached while the desktop is hidden.
      for (const id of wm.getOpenApps()) wm.close(id);
      titleHost.append(root);
    },
    load(layout) {
      mentor.stop();
      navigate('desktop');
      wm.restoreLayout(validDesktopLayout(layout) ?? { openApps: ['tasks'] });
      if (!wm.getOpenApps().includes('tasks')) wm.openApp('tasks');
    },
    reveal(id) { navigate('desktop'); wm.openApp(id); },
    layout: () => wm.exportLayout(),
    beforeRender() {
      for (const { element } of panels.values()) element.remove();
      panels.clear();
    },
    afterRender() {
      for (const element of root.querySelectorAll('[data-work-app]')) {
        const anchor = document.createComment('work app');
        element.before(anchor);
        panels.set(element.dataset.workApp, { element, anchor });
      }
      const context = getContext();
      byId('desktop-task-badge').textContent = context?.task?.id ?? context?.phase ?? '業務管理';
      wm.refreshAll();
      restoreClosedPanels(wm.exportLayout());
    },
  };
}
