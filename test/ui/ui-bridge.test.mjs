import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import initSqlJs from 'sql.js';

import { addNetworkCareer } from '../../src/core/network-career.mjs';
import { dbeIds } from '../../src/core/dbe-plans.mjs';
import { createIntegratedPack, integratedIds } from '../../src/core/virtual-pack.mjs';
import { createSqlJsEngine } from '../../src/virtual/db/engine-sqljs.mjs';
import { createCoreBridge } from '../../src/ui/core-bridge.mjs';
import {
  OFFICE_FACILITIES,
  OFFICE_FURNITURE_AND_ACTORS,
  resolveOfficeCollision,
} from '../../src/ui/office-3d.mjs';
import { PRODUCTION_APPS } from '../../src/ui/window-manager.mjs';
import { createMentorDemoController, explainMistake } from '../../src/ui/mentor-demo.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

async function loadRealV7Pack() {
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
  return addNetworkCareer(createIntegratedPack(base, term, net, records, createSqlJsEngine(sql)));
}

test('本番UIブリッジがCodex v7ゲーム基盤・Claude仮想ワークスペース・再提出差分・保存復元と正しく接続する', async () => {
  const pack = await loadRealV7Pack();
  assert.equal(pack.version, 7);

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

  // ネットワーク優先業務 NE-02 を誤答提出（差し戻し）→ 再提出差分確認 → 修正再提出（承認）
  bridge.selectNetworkJob('NE-02');
  const rev1 = bridge.submitNetworkJob('');
  assert.equal(rev1.passed, false);
  assert.equal(bridge.getResubmissionDiff('NE-02').length, 0);

  bridge.networkSimulator.updateDevice('PC-OPS', { gateway: '10.20.1.1' });
  const resubDiff = bridge.getResubmissionDiff('NE-02');
  assert.ok(resubDiff.length >= 1, 'Resubmission diff should record gateway fix');

  const rev2 = bridge.submitNetworkJob('GWを10.20.1.1へ修正し疎通確認');
  assert.equal(rev2.passed, true);
  assert.equal(bridge.getNetworkProgress().reviewHistory['NE-02'].length, 2);
  assert.ok(bridge.getNetworkProgress().reviewHistory['NE-02'][0].changedSinceLast.length >= 1);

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

test('Task 5 回帰テスト: 上司実演コントローラーは隔離環境で動作し、Codex・仮想FS・ネットワーク作業状態を一切変更しない', async () => {
  const pack = await loadRealV7Pack();
  const bridge = createCoreBridge({ pack });
  bridge.startCodexGame('technical');
  bridge.dispatchCodex('advance');
  bridge.selectCodexTask('CT-01');
  bridge.dispatchCodex('start', { taskId: 'CT-01' });
  bridge.selectNetworkJob('NE-09');

  const beforeCodexJson = JSON.stringify(bridge.getGameState());
  const beforeNetJson = bridge.networkSimulator.serialize();

  const openedApps = [];
  let handedOff = false;
  const demo = createMentorDemoController({
    spotlightEl: null,
    cursorEl: null,
    captionBarEl: null,
    onOpenApp: appId => openedApps.push(appId),
    onHandoffToIndependent: () => { handedOff = true; },
  });

  demo.start([
    ...bridge.getNetworkJob('NE-09').demoSteps,
    { title: 'コマンド実演', caption: '仮想サンドボックスでコマンド例を表示します。', appId: 'terminal', demoCommand: 'show acl' },
  ], { autoMode: false });
  demo.next();
  demo.pause();
  demo.prev();
  demo.restart();
  demo.stop(true);

  assert.equal(handedOff, true);
  assert.ok(openedApps.length >= 2);
  assert.equal(JSON.stringify(bridge.getGameState()), beforeCodexJson, 'Demo must NEVER mutate Codex/virtualFS state');
  assert.equal(bridge.networkSimulator.serialize(), beforeNetJson, 'Demo must NEVER mutate player network state');

  // 誤操作に応じた説明が返ること
  assert.match(explainMistake('ステートレスACLの戻り通信が暗黙拒否').title, /ステートレス/);
  assert.match(explainMistake('ゲートウェイ誤り').title, /ゲートウェイ/);
  assert.match(explainMistake('過剰な permit any any').title, /最小権限/);
});

test('Task 3: 3Dオフィス6施設・AABB当たり判定（什器・壁すり抜け防止）および非ゲーム化ルールを満たす', () => {
  assert.equal(OFFICE_FACILITIES.length, 6);
  for (const id of ['player_desk', 'mentor_desk', 'colleague_desks', 'training_room', 'server_room', 'lab_room']) {
    assert.ok(OFFICE_FACILITIES.some(f => f.id === id), `Missing facility: ${id}`);
  }
  assert.ok(OFFICE_FURNITURE_AND_ACTORS.some(o => o.kind === 'pc'));
  assert.ok(OFFICE_FURNITURE_AND_ACTORS.some(o => o.kind === 'mentor'));
  assert.ok(OFFICE_FURNITURE_AND_ACTORS.some(o => o.kind === 'whiteboard'));
  assert.ok(OFFICE_FURNITURE_AND_ACTORS.some(o => o.kind === 'rack'));
  assert.ok(OFFICE_FURNITURE_AND_ACTORS.some(o => o.kind === 'netlab'));

  // AABB当たり判定: 自席デスクへ突っ込むとブロックされる
  const desk = OFFICE_FURNITURE_AND_ACTORS.find(o => o.id === 'player_desk_table');
  const deskHit = resolveOfficeCollision(-6.1, desk.z, desk.x, desk.z);
  assert.equal(deskHit.blocked, true);
  assert.ok(deskHit.x > desk.x + desk.w / 2);

  // 壁外 (-15, 0) へ移動してもブロックされる
  const wallHit = resolveOfficeCollision(-4.2, 0.0, -15.0, 0.0);
  assert.equal(wallHit.blocked, true);
  assert.ok(wallHit.x > -11.0);

  // 通路内の正常移動は許可される
  const freeMove = resolveOfficeCollision(-1.2, 0.4, -0.7, 0.4);
  assert.equal(freeMove.blocked, false);
  assert.equal(freeMove.x, -0.7);

  assert.equal(PRODUCTION_APPS.length, 11);
  for (const id of ['files', 'editor', 'terminal', 'sql', 'network', 'git', 'chat', 'mail', 'tasks', 'docs', 'review']) {
    assert.ok(PRODUCTION_APPS.some(a => a.id === id), `Missing production app: ${id}`);
  }

  // 非ゲーム化ポリシー: src/ui 配下（サブディレクトリ含む）にXP/スキルレベル/残り時間なし
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(ent =>
    ent.isDirectory() ? walk(path.join(dir, ent.name)) : [path.join(dir, ent.name)],
  );
  for (const file of walk(path.join(rootDir, 'src/ui')).filter(f => f.endsWith('.mjs') || f.endsWith('.html'))) {
    const content = fs.readFileSync(file, 'utf8');
    for (const pat of [/経験値/, /\bXP\b/, /スキルレベル/, /残り時間/]) {
      assert.equal(pat.test(content), false, `Forbidden gamification term ${pat} found in ${file}`);
    }
  }
});
