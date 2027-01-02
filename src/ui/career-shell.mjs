import { loadVisualCatalog } from './visual-learning/catalog.mjs';
import { createVisualLearningRenderer } from './visual-learning/renderer.mjs';
import { createProductionOffice3D, OFFICE_FACILITIES } from './office-3d.mjs';
import {
  DEFAULT_NPC_DIALOGUES,
  OFFICE_TECH_SHELF_DOCS,
  OFFICE_WHITEBOARD_TOPICS,
  resolveDialogueText,
  validateNpcDialogueCatalog,
} from './office3d/config.mjs';
import { createDesktopWindowManager, PRODUCTION_APPS } from './window-manager.mjs';
import { createMentorDemoController } from './mentor-demo.mjs';

const byId = id => document.getElementById(id);
const appIds = new Set(PRODUCTION_APPS.map(app => app.id));

function parseLiveTopology(ctx, root) {
  const direct = ctx?.topology ?? ctx?.networkState;
  if (direct && typeof direct === 'object' && direct.devices && Array.isArray(direct.links)) {
    return direct;
  }
  const textarea = root?.querySelector?.('[data-work-app="network"] textarea');
  const raw = typeof ctx?.workspace === 'string' ? ctx.workspace : textarea?.value;
  if (typeof raw !== 'string' || !raw.trim().startsWith('{')) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.devices && Array.isArray(parsed.links)) {
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

function hasTopologyLinkOrIfDown(topology) {
  if (!topology) return false;
  if ((topology.links || []).some(link => link.up === false)) return true;
  for (const dev of Object.values(topology.devices || {})) {
    if (dev?.up === false) return true;
    if ((dev?.interfaces || []).some(iface => iface.up === false)) return true;
  }
  return false;
}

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

export function createOfficeShell({ root, getContext, createOffice = createProductionOffice3D, dialogueCatalog = null }) {
  const titleHost = byId('title-game');
  const panels = new Map();
  let mode = 'title';
  let activeDialogues = validateNpcDialogueCatalog(dialogueCatalog) ? dialogueCatalog : DEFAULT_NPC_DIALOGUES;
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
  const interactionBody = document.createElement('div');
  interactionBody.id = 'office-dialogue-body';
  interactionBody.className = 'office-dialogue-body hidden';
  if (interactionPanel) {
    const actionsRow = interactionAction?.parentElement;
    if (actionsRow && actionsRow.parentElement === interactionPanel) {
      interactionPanel.insertBefore(interactionBody, actionsRow);
    } else {
      interactionPanel.append(interactionBody);
    }
  }
  function resolveDialogueCatalog() {
    const ext = getContext()?.dialogues;
    if (validateNpcDialogueCatalog(ext)) return ext;
    return activeDialogues;
  }
  function makeEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }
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
    interactionBody.classList.add('hidden');
    interactionBody.replaceChildren();
    interactionAction.onclick = null;
    office?.setInteractionPanelOpen?.(false);
    if (restoreFocus && mode === 'office') (office ? canvas : byId('office-mentor')).focus();
  }
  function renderNpcConversation(npcId, ctx) {
    const catalog = resolveDialogueCatalog();
    const npc = catalog.npcs[npcId] || DEFAULT_NPC_DIALOGUES.npcs[npcId] || DEFAULT_NPC_DIALOGUES.npcs.npc_mentor;
    const topology = parseLiveTopology(ctx, root);
    const hasFault = hasTopologyLinkOrIfDown(topology);
    const vars = { taskTitle: ctx?.task?.title || '', phase: ctx?.phase || '研修' };
    const statusPrefix = (nodeId) => {
      if (nodeId !== 'root') return '';
      if (hasFault && (npcId === 'npc_mentor' || npcId === 'npc_colleague_db')) {
        return '【実機検知】リンクまたはIFのDOWNを確認しています。サーバールームやネットワーク管理で物理状態から切り分けましょう。 ';
      }
      if (ctx?.phase === '共通研修' && npcId === 'npc_mentor') {
        return '共通研修フェーズだね。研修室のホワイトボードも参考にしながら進めてみて。 ';
      }
      return '';
    };
    const showNode = nodeId => {
      const node = nodeId && nodeId !== 'root' ? npc.nodes?.[nodeId] : null;
      const rawText = node
        ? (vars.taskTitle && node.textWithTask ? node.textWithTask : node.textNoTask ?? node.text ?? '')
        : (vars.taskTitle && npc.greetingWithTask ? npc.greetingWithTask : npc.greetingNoTask ?? npc.greeting ?? '');
      interactionTitle.textContent = npc.roleLabel ? `${npc.name} — ${npc.roleLabel}` : npc.name;
      interactionText.textContent = statusPrefix(nodeId) + resolveDialogueText(rawText, vars);
      const choices = node ? (node.choices ?? []) : (npc.choices ?? []);
      interactionBody.replaceChildren();
      if (choices.length) {
        const list = makeEl('div', 'dialogue-choices');
        for (const choice of choices) {
          const btn = makeEl('button', 'dialogue-choice-btn', choice.label);
          btn.type = 'button';
          btn.dataset.dialogueChoice = choice.id;
          btn.onclick = () => showNode(choice.id);
          list.append(btn);
        }
        interactionBody.append(list);
        interactionBody.classList.remove('hidden');
      } else {
        interactionBody.classList.add('hidden');
      }
    };
    showNode('root');
  }
  function renderWhiteboardPanel(ctx) {
    const taskTitle = ctx?.task?.title;
    interactionTitle.textContent = '研修室のホワイトボード';
    interactionText.textContent = taskTitle
      ? `現在の業務：${taskTitle}（3D画面内で図解を確認できます）`
      : '研修用の図解ボードです。下のタブで業務の流れや切り分け手順を確認できます。';
    let activeId = OFFICE_WHITEBOARD_TOPICS[0].id;
    const draw = () => {
      const topic = OFFICE_WHITEBOARD_TOPICS.find(t => t.id === activeId) || OFFICE_WHITEBOARD_TOPICS[0];
      interactionBody.replaceChildren();
      const tabs = makeEl('div', 'office-subtabs');
      for (const t of OFFICE_WHITEBOARD_TOPICS) {
        const btn = makeEl('button', t.id === activeId ? 'office-subtab active' : 'office-subtab', t.label);
        btn.type = 'button';
        btn.dataset.wbTopic = t.id;
        btn.onclick = () => { activeId = t.id; draw(); };
        tabs.append(btn);
      }
      const board = makeEl('div', 'wb-board');
      board.append(makeEl('div', 'wb-board-title', topic.heading));
      const flow = makeEl('div', 'wb-flow');
      topic.nodes.forEach((label, idx) => {
        if (idx > 0) flow.append(makeEl('span', 'wb-arrow', '→'));
        flow.append(makeEl('span', 'wb-node', label));
      });
      board.append(flow, makeEl('p', 'wb-note', topic.note));
      interactionBody.append(tabs, board);
      interactionBody.classList.remove('hidden');
    };
    draw();
  }
  function renderHardwarePanel(obj, ctx) {
    const topology = parseLiveTopology(ctx, root);
    const isLab = obj.kind === 'netlab';
    const isNetDev = obj.kind === 'netdevice';
    const isRackA = obj.id === 'server_rack_a';
    interactionTitle.textContent = obj.label || (isNetDev ? '検証用ルーター・スイッチ' : isLab ? 'ネットワーク検証台' : 'サーバーラック');
    interactionBody.replaceChildren();
    if (!topology) {
      interactionText.textContent = isNetDev
        ? '検証用のルーター・L2/L3スイッチ・FWスタックです。現在ネットワーク業務が未開始のため、機器設定は未接続です。'
        : isLab
          ? 'ルーターやスイッチの検証用作業台です。現在ネットワーク業務が未開始のため、実機状態は未接続です。'
          : isRackA
            ? 'ファイアウォール・ルーター・スイッチ収容区画です。現在ネットワーク業務が未開始のため、機器の稼働状態は未接続です。'
            : 'Web・App・DBサーバー収容区画です。現在ネットワーク業務が未開始のため、機器の稼働状態は未接続です。';
      const notice = makeEl('div', 'hw-empty-notice', '実状態未接続：自席PCでネットワーク業務を開始すると、構成モデル上の機器・表示灯・リンク状態がここに反映されます。');
      interactionBody.append(notice);
      interactionBody.classList.remove('hidden');
      return;
    }
    const allDevs = Object.values(topology.devices || {});
    const filteredDevs = isLab
      ? allDevs
      : (isRackA || isNetDev)
        ? allDevs.filter(d => ['firewall', 'router', 'l2-switch', 'l3-switch'].includes(d.type))
        : allDevs.filter(d => ['server', 'pc'].includes(d.type));
    const shownDevs = filteredDevs.length ? filteredDevs : allDevs;
    const shownIds = new Set(shownDevs.map(d => d.id));
    const links = (topology.links || []).filter(l => isLab || shownIds.has(l.a?.deviceId) || shownIds.has(l.b?.deviceId));
    interactionText.textContent = `実状態連動中（${topology.name || topology.id || '仮想ネットワーク'}）：機器 ${shownDevs.length}台 / 接続リンク ${links.length}本`;

    const grid = makeEl('div', 'hw-list');
    for (const dev of shownDevs) {
      const card = makeEl('div', 'hw-card');
      const devUp = dev.up !== false;
      const head = makeEl('div', 'hw-card-head');
      head.append(
        makeEl('span', devUp ? 'hw-led hw-led-up' : 'hw-led hw-led-down'),
        makeEl('strong', '', `${dev.name || dev.id} (${dev.type})`),
      );
      card.append(head);
      const ifSummary = (dev.interfaces || [])
        .map(i => `${i.name}:${i.ip ? `${i.ip}/${i.cidr}` : `V${i.accessVlan || 1}`}[${i.up === false ? 'DOWN' : 'UP'}]`)
        .join(' / ');
      card.append(makeEl('div', 'hw-card-meta', ifSummary || 'インターフェース情報なし'));
      grid.append(card);
    }
    interactionBody.append(grid);
    if (links.length) {
      const linkBox = makeEl('div', 'hw-links');
      linkBox.append(makeEl('strong', 'hw-links-title', 'ケーブル・リンク状態'));
      for (const l of links) {
        const up = l.up !== false;
        const row = makeEl('div', 'hw-link-row');
        row.append(
          makeEl('span', up ? 'hw-led hw-led-up' : 'hw-led hw-led-down'),
          makeEl('span', '', `${l.a?.deviceId}:${l.a?.ifName} ⇔ ${l.b?.deviceId}:${l.b?.ifName}（${up ? (l.stpState === 'blocking' ? 'STP遮断' : 'UP') : 'DOWN'}）`),
        );
        linkBox.append(row);
      }
      interactionBody.append(linkBox);
    }
    interactionBody.classList.remove('hidden');
  }
  function renderBookshelfPanel(obj) {
    interactionTitle.textContent = obj.label || '社内技術書棚';
    interactionText.textContent = '業務中に確認できる社内技術メモです。分野を選んで要点を確認できます。';
    let activeCat = OFFICE_TECH_SHELF_DOCS[0].id;
    const draw = () => {
      const group = OFFICE_TECH_SHELF_DOCS.find(c => c.id === activeCat) || OFFICE_TECH_SHELF_DOCS[0];
      interactionBody.replaceChildren();
      const tabs = makeEl('div', 'office-subtabs');
      for (const c of OFFICE_TECH_SHELF_DOCS) {
        const btn = makeEl('button', c.id === activeCat ? 'office-subtab active' : 'office-subtab', c.category);
        btn.type = 'button';
        btn.dataset.shelfCat = c.id;
        btn.onclick = () => { activeCat = c.id; draw(); };
        tabs.append(btn);
      }
      const list = makeEl('div', 'shelf-list');
      for (const item of group.items) {
        const card = makeEl('div', 'shelf-item');
        card.append(makeEl('strong', '', item.title), makeEl('div', 'shelf-item-body', item.body));
        list.append(card);
      }
      interactionBody.append(tabs, list);
      interactionBody.classList.remove('hidden');
    };
    draw();
  }
  function renderMeetingEquipmentPanel(obj, ctx) {
    interactionTitle.textContent = obj.label || '会議設備';
    interactionText.textContent = ctx?.task?.title
      ? `現在の議題候補：「${ctx.task.title}」の仕様確認・レビュー準備に利用できる会議設備です。`
      : '大型モニターとスピーカーフォンを備えた研修・レビュー用会議設備です。';
    interactionBody.replaceChildren();
    const list = makeEl('div', 'shelf-list');
    for (const [t, b] of [
      ['プレゼンモニター', '画面共有で仕様書・構成図・レビュー観点をチーム全体で確認します。'],
      ['会議スピーカーフォン', '他職種メンバー（PG・DB・NW）との要件確認・障害連絡に使用します。'],
      ['研修・レビューの進め方', '必須要件 → 動作確認 → 推奨改善の順で確認すると手戻りが減ります。'],
    ]) {
      const card = makeEl('div', 'shelf-item');
      card.append(makeEl('strong', '', t), makeEl('div', 'shelf-item-body', b));
      list.append(card);
    }
    interactionBody.append(list);
    interactionBody.classList.remove('hidden');
  }
  function renderDirectoryPanel(obj) {
    interactionTitle.textContent = obj.label || 'オフィスフロア案内板';
    interactionText.textContent = '各施設へ移動したい場合は下のボタンから直接向かえます（3D空間内の移動のみ）。';
    interactionBody.replaceChildren();
    const list = makeEl('div', 'dialogue-choices');
    for (const fac of OFFICE_FACILITIES) {
      const btn = makeEl('button', 'dialogue-choice-btn', `${fac.name}（${fac.signText}）`);
      btn.type = 'button';
      btn.dataset.dirFacility = fac.id;
      btn.onclick = () => {
        closeInteraction(true);
        office?.teleportToFacility(fac.id);
      };
      list.append(btn);
    }
    interactionBody.append(list);
    interactionBody.classList.remove('hidden');
  }
  function showInteraction(obj) {
    const ctx = getContext() || {};
    let action = null;
    interactionBody.replaceChildren();
    interactionBody.classList.add('hidden');
    switch (obj.kind) {
      case 'mentor':
        renderNpcConversation('npc_mentor', ctx);
        action = openMentorDemo;
        break;
      case 'colleague':
        renderNpcConversation(obj.id === 'npc_colleague_db' ? 'npc_colleague_db' : 'npc_colleague', ctx);
        break;
      case 'whiteboard':
        renderWhiteboardPanel(ctx);
        break;
      case 'meeting':
        renderMeetingEquipmentPanel(obj, ctx);
        break;
      case 'directory':
        renderDirectoryPanel(obj);
        break;
      case 'rack':
      case 'netlab':
      case 'netdevice':
        renderHardwarePanel(obj, ctx);
        break;
      case 'bookshelf':
        renderBookshelfPanel(obj);
        break;
      default:
        interactionTitle.textContent = obj.label || '設備';
        interactionText.textContent = '設備を確認しました。';
    }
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
        const ctx = getContext() || {};
        const task = ctx.task;
        const topology = parseLiveTopology(ctx, root);
        return {
          objectiveRoomId: task?.phase === 'common' ? 'training_room' : 'player_desk',
          hasFault: hasTopologyLinkOrIfDown(topology),
          summary: task?.id ?? '',
        };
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
    setDialogueCatalog(catalog) {
      if (validateNpcDialogueCatalog(catalog)) activeDialogues = catalog;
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
