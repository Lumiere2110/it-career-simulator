import { dbeIds } from '../../src/core/dbe-plans.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import initSqlJs from 'sql.js';

import { createIntegratedPack, integratedIds } from '../../src/core/virtual-pack.mjs';
import { createSqlJsEngine } from '../../src/virtual/db/engine-sqljs.mjs';
import { createCoreBridge } from '../../src/ui/core-bridge.mjs';
import { OFFICE_FACILITIES, OFFICE_FURNITURE_AND_ACTORS } from '../../src/ui/office-3d.mjs';
import { PRODUCTION_APPS } from '../../src/ui/window-manager.mjs';
import { createMentorDemoController } from '../../src/ui/mentor-demo.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

async function loadRealPack() {
  const readJson = rel => JSON.parse(fs.readFileSync(path.join(rootDir, rel), 'utf8'));
  const base = readJson('fixtures/foundation-pack.json');
  const term = readJson('fixtures/terminal-lessons.json');
  const net = readJson('fixtures/network-lessons.json');
  const records = new Map(
    [...integratedIds, ...dbeIds].map(id => [
      id,
      {
        task: readJson(`src/virtual/training/tasks/${id}.json`),
        cases: readJson(`src/virtual/training/cases/${id}.json`),
      },
    ]),
  );
  const sql = await initSqlJs();
  return createIntegratedPack(base, term, net, records, createSqlJsEngine(sql));
}

test('本番UIブリッジがCodexゲーム基盤・Claude仮想ワークスペース・保存復元と正しく接続する', async () => {
  const pack = await loadRealPack();
  const mem = new Map();
  const bridge = createCoreBridge({
    pack,
    storageAdapter: {
      putCodex: async (k, v) => mem.set('c:' + k, v),
      getCodex: async k => mem.get('c:' + k),
      putUiExt: async (k, v) => mem.set('u:' + k, v),
      getUiExt: async k => mem.get('u:' + k),
    },
  });

  // Codex基盤の開始 → 共通研修段階へ進行 → CT-01仮想端末コマンド実行
  bridge.startCodexGame('technical');
  assert.equal(bridge.dispatchCodex('advance').code, 'OK');
  bridge.selectCodexTask('CT-01');
  assert.equal(bridge.dispatchCodex('start', { taskId: 'CT-01' }).code, 'OK');
  const pwd = bridge.dispatchCodex('command', { taskId: 'CT-01', line: 'pwd' });
  assert.equal(pwd.code, 'OK');

  // ネットワーク優先業務 NE-02 を誤答提出（差し戻し）→ 修正再提出（承認）
  bridge.selectNetworkJob('NE-02');
  const rev1 = bridge.submitNetworkJob('');
  assert.equal(rev1.passed, false);
  bridge.networkSimulator.updateDevice('PC-OPS', { gateway: '10.20.1.1' });
  const rev2 = bridge.submitNetworkJob('GWを10.20.1.1へ修正し疎通確認');
  assert.equal(rev2.passed, true);
  assert.equal(bridge.getNetworkProgress().reviewHistory['NE-02'].length, 2);

  // 保存・復元（Codexセーブ + ネットワーク状態 + ウィンドウ配置）
  bridge.setWindowLayoutState({ openApps: ['tasks', 'network'], focusedId: 'network', geometry: {} });
  await bridge.saveToSlot('1');

  const bridge2 = createCoreBridge({
    pack,
    storageAdapter: {
      putCodex: async (k, v) => mem.set('c:' + k, v),
      getCodex: async k => mem.get('c:' + k),
      putUiExt: async (k, v) => mem.set('u:' + k, v),
      getUiExt: async k => mem.get('u:' + k),
    },
  });
  await bridge2.loadFromSlot('1');
  assert.equal(bridge2.getGameState().phase, 'common');
  assert.ok(bridge2.getNetworkProgress().completedIds.includes('NE-02'));
  assert.deepEqual(bridge2.getWindowLayoutState().openApps, ['tasks', 'network']);
});

test('上司実演コントローラーは隔離環境で動作し、プレイヤーの作業状態を変更しない', async () => {
  const pack = await loadRealPack();
  const bridge = createCoreBridge({ pack });
  bridge.startCodexGame('technical');
  bridge.selectNetworkJob('NE-02');
  const beforeCodexRev = bridge.getGameState().revision;
  const beforeNetJson = bridge.networkSimulator.serialize();

  const openedApps = [];
  const demo = createMentorDemoController({
    spotlightEl: null,
    cursorEl: null,
    captionBarEl: null,
    onOpenApp: appId => openedApps.push(appId),
  });
  demo.start(bridge.getNetworkJob('NE-02').demoSteps, { autoMode: false });
  demo.next();
  demo.prev();
  demo.restart();
  demo.stop(true);

  assert.ok(openedApps.length >= 2);
  assert.equal(bridge.getGameState().revision, beforeCodexRev, 'Demo must not mutate Codex state');
  assert.equal(bridge.networkSimulator.serialize(), beforeNetJson, 'Demo must not mutate player network state');
});

test('本番3Dオフィス6施設・11業務アプリ定義および非ゲーム化ルール（XP/レベル/タイマーなし）を満たす', () => {
  assert.equal(OFFICE_FACILITIES.length, 6);
  for (const id of ['player_desk', 'mentor_desk', 'colleague_desks', 'training_room', 'server_room', 'lab_room']) {
    assert.ok(OFFICE_FACILITIES.some(f => f.id === id), `Missing facility: ${id}`);
  }
  assert.ok(OFFICE_FURNITURE_AND_ACTORS.some(o => o.kind === 'pc'));
  assert.ok(OFFICE_FURNITURE_AND_ACTORS.some(o => o.kind === 'mentor'));
  assert.ok(OFFICE_FURNITURE_AND_ACTORS.some(o => o.kind === 'whiteboard'));
  assert.ok(OFFICE_FURNITURE_AND_ACTORS.some(o => o.kind === 'rack'));
  assert.ok(OFFICE_FURNITURE_AND_ACTORS.some(o => o.kind === 'netlab'));

  assert.equal(PRODUCTION_APPS.length, 11);
  for (const id of ['files', 'editor', 'terminal', 'sql', 'network', 'git', 'chat', 'mail', 'tasks', 'docs', 'review']) {
    assert.ok(PRODUCTION_APPS.some(a => a.id === id), `Missing production app: ${id}`);
  }

  const uiDir = path.join(rootDir, 'src/ui');
  for (const file of fs.readdirSync(uiDir).filter(f => f.endsWith('.mjs') || f.endsWith('.html'))) {
    const content = fs.readFileSync(path.join(uiDir, file), 'utf8');
    for (const pat of [/経験値/, /\bXP\b/, /スキルレベル/, /残り時間/]) {
      assert.equal(pat.test(content), false, `Forbidden gamification term ${pat} found in src/ui/${file}`);
    }
  }
});
