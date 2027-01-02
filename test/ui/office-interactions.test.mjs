import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createOfficeShell } from '../../src/ui/career-shell.mjs';
import {
  DEFAULT_NPC_DIALOGUES,
  loadNpcDialogueCatalog,
  validateNpcDialogueCatalog,
} from '../../src/ui/office3d/config.mjs';

// WebGL は別のブラウザーテストで確認する。ここでは実際のオフィスシェルに
// インタラクションを注入し、表示先・入力停止・フォーカス・会話分岐・実機状態連動を検証する。
class Element {
  constructor(id = '') {
    this.id = id; this.children = []; this.dataset = {}; this.style = {}; this.events = {};
    this.textContent = '';
    const classes = new Set();
    this.classList = { add: (...items) => items.forEach(x => classes.add(x)), remove: (...items) => items.forEach(x => classes.delete(x)),
      contains: x => classes.has(x), toggle: (x, on = !classes.has(x)) => on ? classes.add(x) : classes.delete(x) };
  }
  append(...children) { for (const c of children) { c.remove(); c.parentElement = this; this.children.push(c); } }
  appendChild(child) { this.append(child); }
  replaceChildren(...children) { for (const child of [...this.children]) child.remove(); this.append(...children); }
  remove() { if (this.parentElement) { const arr = this.parentElement.children; arr.splice(arr.indexOf(this), 1); this.parentElement = null; } }
  insertBefore(child) { this.append(child); }
  contains(child) { return child === this || this.children.some(c => c.contains(child)); }
  setAttribute() {}
  addEventListener(type, cb) { (this.events[type] ||= []).push(cb); }
  querySelectorAll(sel) {
    const out = [];
    const walk = node => {
      for (const c of node.children) {
        if (sel === '[data-dialogue-choice]' && c.dataset.dialogueChoice) out.push(c);
        else if (sel === '[data-wb-topic]' && c.dataset.wbTopic) out.push(c);
        else if (sel === '[data-shelf-cat]' && c.dataset.shelfCat) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(key) {
    if (key === '[data-work-app="network"] textarea') return this.networkTextarea ?? null;
    this.sub ??= new Map();
    if (!this.sub.has(key)) this.sub.set(key, new Element());
    return this.sub.get(key);
  }
  focus() { document.activeElement = this; }
}

function createMockHarness(t, getContextImpl) {
  const elements = new Map();
  const byId = id => { if (!elements.has(id)) elements.set(id, new Element(id)); return elements.get(id); };
  const win = new Element();
  const doc = new Element();
  Object.assign(doc, { getElementById: byId, createElement: () => new Element(), hidden: false, hasFocus: () => true });
  const oldDoc = globalThis.document, oldWin = globalThis.window;
  globalThis.document = doc; globalThis.window = win;
  t.after(() => { globalThis.document = oldDoc; globalThis.window = oldWin; });
  byId('office-dialogue').classList.add('hidden');
  const topbar = new Element(); topbar.append(byId('office-open-pc'), byId('office-mentor'));
  let callbacks;
  const panelEvents = [];
  const office = {
    setActive() {}, teleportToFacility() {}, getSettings: () => ({ reducedMotion: false }),
    setInteractionPanelOpen: (...args) => panelEvents.push(args),
  };
  const shell = createOfficeShell({
    root: byId('app'),
    getContext: getContextImpl,
    createOffice: (_canvas, opts) => { callbacks = opts; return office; },
  });
  shell.start();
  return { byId, win, doc, shell, callbacks, panelEvents };
}

test('3Dの設備・会話（本棚含む全対象）はPCを開かず、明示的なPC操作だけがデスクトップに遷移する', t => {
  const { byId, win, doc, shell, callbacks, panelEvents } = createMockHarness(t, () => ({ task: { title: '研修', guidance: [] } }));
  const hidden = id => byId(id).classList.contains('hidden');
  for (const obj of [
    { kind: 'mentor', id: 'npc_mentor' }, { kind: 'colleague', id: 'npc_colleague' },
    { kind: 'colleague', id: 'npc_colleague_db' }, { kind: 'whiteboard', id: 'training_whiteboard' },
    { kind: 'meeting', id: 'meeting_equipment' }, { kind: 'directory', id: 'office_directory' },
    { kind: 'rack', id: 'server_rack_a' }, { kind: 'rack', id: 'server_rack_b' },
    { kind: 'netlab', id: 'network_lab_bench' }, { kind: 'netdevice', id: 'lab_router_switch' },
    { kind: 'bookshelf', id: 'player_shelf' }, { kind: 'bookshelf', id: 'mentor_shelf' },
  ]) {
    callbacks.onInteract(obj);
    assert.equal(hidden('desktop-view'), true, obj.id);
    assert.equal(hidden('office-view'), false, obj.id);
    assert.equal(hidden('office-dialogue'), false, obj.id);
    assert.ok(byId('office-dialogue-text').textContent, obj.id);
    assert.equal(panelEvents.at(-1)[0], true);
    assert.equal(hidden('office-dialogue-action'), obj.kind !== 'mentor');
    for (const fn of win.events.keydown) fn({ key: 'Escape', preventDefault() {} });
    assert.equal(hidden('office-dialogue'), true);
    assert.equal(panelEvents.at(-1)[0], false);
    assert.equal(doc.activeElement.id, 'office-canvas');
  }
  byId('office-mentor').onclick();
  assert.equal(hidden('desktop-view'), true);
  byId('office-dialogue-close').onclick();
  callbacks.onInteract({ kind: 'pc', id: 'player_pc' });
  assert.equal(hidden('desktop-view'), false);
  assert.equal(hidden('office-dialogue'), true);
  assert.ok(shell.layout().openApps.includes('tasks'));
  byId('desktop-to-office').onclick();
  assert.equal(hidden('office-view'), false);
});

test('Task 3 & 4: NPC会話選択肢・ホワイトボード・本棚・実状態連動サーバーラックが3D内で正しく動作し未取得障害を捏造しない', t => {
  let activeTopology = null;
  const { byId, callbacks } = createMockHarness(t, () => ({
    task: { id: 'NE-02', title: 'NE-02：基本疎通障害' },
    phase: '実務',
    topology: activeTopology,
  }));
  const hidden = id => byId(id).classList.contains('hidden');

  // 1. 上司との選択肢分岐会話（短文で切り替わり、PCへ遷移しない）
  callbacks.onInteract({ kind: 'mentor', id: 'npc_mentor' });
  const initialGreeting = byId('office-dialogue-text').textContent;
  const choices = byId('office-dialogue').querySelectorAll('[data-dialogue-choice]');
  assert.ok(choices.length >= 2, 'Mentor must provide conversation choices');
  choices[0].onclick();
  assert.notEqual(byId('office-dialogue-text').textContent, initialGreeting);
  assert.equal(hidden('desktop-view'), true);

  // 2. ホワイトボードの図解タブ切替（3D画面内完結）
  callbacks.onInteract({ kind: 'whiteboard', id: 'training_whiteboard' });
  const wbTabs = byId('office-dialogue').querySelectorAll('[data-wb-topic]');
  assert.ok(wbTabs.length >= 3);
  wbTabs[1].onclick();
  assert.equal(hidden('desktop-view'), true);

  // 3. 技術書棚のカテゴリ切替（3D画面内完結）
  callbacks.onInteract({ kind: 'bookshelf', id: 'player_shelf' });
  const shelfTabs = byId('office-dialogue').querySelectorAll('[data-shelf-cat]');
  assert.ok(shelfTabs.length >= 3);
  shelfTabs[2].onclick();
  assert.equal(hidden('desktop-view'), true);

  // 4. ネットワーク業務未接続時のサーバーラック：未取得の障害を捏造せず正直に表示
  callbacks.onInteract({ kind: 'rack', id: 'server_rack_a' });
  assert.match(byId('office-dialogue-text').textContent, /未接続/);
  assert.equal(callbacks.getStatus().hasFault, false);

  // 5. 実トポロジー接続時のサーバーラック：実機器・リンク状態をそのまま反映
  activeTopology = {
    id: 'topo-ne02',
    name: 'NE-02 構成',
    devices: {
      'RTR-01': { id: 'RTR-01', name: 'RTR-01', type: 'router', interfaces: [{ name: 'gi0/0', ip: '10.20.1.1', cidr: 24, up: true }] },
      'SRV-01': { id: 'SRV-01', name: 'SRV-01', type: 'server', interfaces: [{ name: 'eth0', ip: '10.20.2.10', cidr: 24, up: true }] },
    },
    links: [{ id: 'l1', a: { deviceId: 'RTR-01', ifName: 'gi0/0' }, b: { deviceId: 'SRV-01', ifName: 'eth0' }, up: false }],
  };
  callbacks.onInteract({ kind: 'rack', id: 'server_rack_a' });
  assert.match(byId('office-dialogue-text').textContent, /実状態連動中/);
  assert.equal(callbacks.getStatus().hasFault, true);

  // 6. 実障害検知時は上司・DB同僚の会話にも実状態に応じた案内が付加され、PCへは強制遷移しない
  callbacks.onInteract({ kind: 'mentor', id: 'npc_mentor' });
  assert.match(byId('office-dialogue-text').textContent, /実機検知/);
  assert.equal(hidden('desktop-view'), true);
});

test('Task 3: Gemini外部会話JSON（assets/ui/npc-dialogues.json）のスキーマ検証と安全なフォールバック', async () => {
  const rawJson = JSON.parse(await fs.readFile(new URL('../../assets/ui/npc-dialogues.json', import.meta.url), 'utf8'));
  assert.equal(validateNpcDialogueCatalog(rawJson), true);

  const loaded = await loadNpcDialogueCatalog({
    request: async () => ({ ok: true, text: async () => JSON.stringify(rawJson) }),
  });
  assert.equal(loaded.source, 'default-office-dialogues');
  assert.ok(loaded.npcs.npc_mentor && loaded.npcs.npc_colleague && loaded.npcs.npc_colleague_db);

  // 不正JSON・プロトタイプ汚染・404時は安全に組み込みデフォルトへフォールバック
  assert.equal(validateNpcDialogueCatalog({ schemaVersion: 1, npcs: { __proto__: { name: 'x', greetingNoTask: 'y' } } }), false);
  const fallback = await loadNpcDialogueCatalog({
    request: async () => ({ ok: false, text: async () => '' }),
  });
  assert.equal(fallback, DEFAULT_NPC_DIALOGUES);
});
