import test from 'node:test';
import assert from 'node:assert/strict';
import { createOfficeShell } from '../../src/ui/career-shell.mjs';

// WebGL は別のブラウザーテストで確認する。ここでは実際のオフィスシェルに
// インタラクションを注入し、表示先・入力停止・フォーカスを検証する。
class Element {
  constructor(id = '') {
    this.id = id; this.children = []; this.dataset = {}; this.style = {}; this.events = {};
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
  querySelectorAll() { return []; }
  querySelector(key) { this.sub ??= new Map(); if (!this.sub.has(key)) this.sub.set(key, new Element()); return this.sub.get(key); }
  focus() { document.activeElement = this; }
}

test('3Dの設備・会話はPCを開かず、明示的なPC操作だけがデスクトップに遷移する', t => {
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
  let callbacks; const panelEvents = [];
  const office = {
    setActive() {}, teleportToFacility() {}, getSettings: () => ({reducedMotion:false}),
    setInteractionPanelOpen: (...args) => panelEvents.push(args),
  };
  const shell = createOfficeShell({
    root: byId('app'), getContext: () => ({ task: { title: '研修', guidance: [] } }),
    createOffice: (_canvas, opts) => { callbacks = opts; return office; },
  });
  shell.start();
  const hidden = id => byId(id).classList.contains('hidden');
  for (const obj of [
    {kind:'mentor',id:'npc_mentor'}, {kind:'colleague',id:'npc_colleague'},
    {kind:'colleague',id:'npc_colleague_db'}, {kind:'whiteboard',id:'training_whiteboard'},
    {kind:'rack',id:'server_rack_a'}, {kind:'rack',id:'server_rack_b'},
    {kind:'netlab',id:'network_lab_bench'},
  ]) {
    callbacks.onInteract(obj);
    assert.equal(hidden('desktop-view'), true, obj.id);
    assert.equal(hidden('office-view'), false, obj.id);
    assert.equal(hidden('office-dialogue'), false, obj.id);
    assert.ok(byId('office-dialogue-text').textContent, obj.id);
    assert.equal(panelEvents.at(-1)[0], true);
    assert.equal(hidden('office-dialogue-action'), obj.kind !== 'mentor');
    win.events.keydown[0]({key:'Escape',preventDefault() {}});
    assert.equal(hidden('office-dialogue'), true);
    assert.equal(panelEvents.at(-1)[0], false);
    assert.equal(doc.activeElement.id, 'office-canvas');
  }
  byId('office-mentor').onclick();
  assert.equal(hidden('desktop-view'),true);
  byId('office-dialogue-close').onclick();
  callbacks.onInteract({kind:'pc',id:'player_pc'});
  assert.equal(hidden('desktop-view'), false);
  assert.equal(hidden('office-dialogue'), true);
  assert.ok(shell.layout().openApps.includes('tasks'));
  byId('desktop-to-office').onclick();
  assert.equal(hidden('office-view'), false);
});
