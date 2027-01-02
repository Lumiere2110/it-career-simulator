import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene } from '../../src/ui/vendor/three.module.min.mjs';
import { createOfficeNpcs } from '../../src/ui/office3d/npc.mjs';
import { ALL_NE_JOBS, applyGeminiNetworkCurriculum, validateGeminiNetworkCurriculum } from '../../src/network/jobs/index.mjs';
import { NetworkSimulator } from '../../src/network/simulator.mjs';

import {
  DEFAULT_KEY_BINDINGS,
  getFacilityAtPosition,
  isPositionWalkable,
  normalizeOfficeSettings,
  OFFICE_DOORS,
  OFFICE_FACILITIES,
  OFFICE_FURNITURE_AND_ACTORS,
  OFFICE_WALLS,
  QUALITY_PRESETS,
  resolveOfficeCollision,
  UNSTUCK_SPAWN,
} from '../../src/ui/office3d/config.mjs';

test('Phase 3: 全6施設の初期スポーン地点と復帰地点(UNSTUCK)が安全に歩行可能である', () => {
  assert.equal(OFFICE_FACILITIES.length, 6);
  const allOpen = new Set(OFFICE_DOORS.map(d => d.id));
  for (const f of OFFICE_FACILITIES) {
    assert.equal(
      isPositionWalkable(f.spawn.x, f.spawn.z, allOpen),
      true,
      `Facility ${f.id} spawn (${f.spawn.x}, ${f.spawn.z}) must be collision-free`,
    );
    assert.equal(getFacilityAtPosition(f.spawn.x, f.spawn.z).id, f.id);
  }
  assert.equal(isPositionWalkable(UNSTUCK_SPAWN.x, UNSTUCK_SPAWN.z, allOpen), true);
});

test('Phase 3: 壁・家具・NPC・動的ドア当たり判定・壁スライド・高速移動すり抜け防止が機能する', () => {
  const allOpen = new Set(OFFICE_DOORS.map(d => d.id));
  const allClosed = new Set();

  // 1. 高速移動すり抜け防止（研修室とサーバールーム間の厚0.18m壁を1フレームで5m突き抜けようとしても止まる）
  const tunnel = resolveOfficeCollision(7.0, -1.2, 7.0, 3.8, 0.36, allOpen);
  assert.equal(tunnel.blocked, true);
  assert.ok(tunnel.z < -0.1, `Must not tunnel through wall at z=-0.1 (got z=${tunnel.z})`);

  // 2. 壁に沿った斜めスライド移動（東壁 x=11 に向かって斜め移動するとXは止まりZ方向へ滑らかに進む）
  const slide = resolveOfficeCollision(9.8, 0.6, 12.0, 1.4, 0.36, allOpen);
  assert.equal(slide.blocked, true);
  assert.ok(slide.x <= 10.55);
  assert.ok(slide.z > 1.0, 'Diagonal movement against wall must slide along Z');

  // 3. 動的ドア当たり判定: 閉じているときは通過不可、開いているときはスムーズ通過可能
  const closedDoor = resolveOfficeCollision(2.6, 1.8, 4.6, 1.8, 0.36, allClosed);
  assert.equal(closedDoor.blocked, true);
  assert.ok(closedDoor.x < 3.6, 'Closed server door must block entry');

  const openDoor = resolveOfficeCollision(2.6, 1.8, 4.6, 1.8, 0.36, allOpen);
  assert.equal(openDoor.blocked, false);
  assert.ok(Math.abs(openDoor.x - 4.6) < 1e-9, 'Open server door must allow passage');

  // 4. NPC・サーバーラックとの衝突防止
  const rackA = OFFICE_FURNITURE_AND_ACTORS.find(o => o.id === 'server_rack_a');
  const rackHit = resolveOfficeCollision(7.5, rackA.z, rackA.x, rackA.z, 0.36, allOpen);
  assert.equal(rackHit.blocked, true);
  assert.ok(rackHit.x < rackA.x - rackA.w / 2);

  assert.ok(OFFICE_WALLS.length >= 6);
});

test('Phase 10: グラフィック・操作・キー割り当て・音量設定の正規化とプリセット適用が正しい', () => {
  for (const key of ['low', 'medium', 'high']) {
    const preset = QUALITY_PRESETS[key];
    const norm = normalizeOfficeSettings({ quality: key, ...preset });
    assert.equal(norm.quality, key);
    assert.equal(norm.shadowQuality, preset.shadowQuality);
    assert.equal(norm.maxFps, preset.maxFps);
  }

  // 極端な不正値は安全範囲へクランプ
  const clamped = normalizeOfficeSettings({
    resolutionScale: 99,
    mouseSensitivity: -5,
    fov: 180,
    drawDistance: 500,
    volume: 10,
    keyBindings: { interact: 'KeyF' },
  });
  assert.equal(clamped.resolutionScale, 1.5);
  assert.equal(clamped.mouseSensitivity, 0.25);
  assert.equal(clamped.fov, 100);
  assert.equal(clamped.drawDistance, 65);
  assert.equal(clamped.volume, 1);
  assert.equal(clamped.keyBindings.interact, 'KeyF');
  assert.equal(clamped.keyBindings.forward, DEFAULT_KEY_BINDINGS.forward);
});

test('NPCは形状を共有し、関節・材質・照準対象は個別に維持する', () => {
  const scene = new Scene();
  const targets = [];
  const controller = createOfficeNpcs(scene, targets);
  const arms = controller.npcs.map(({ rig }) => rig.leftArm.shoulder.children[0]);
  assert.equal(new Set(arms.map(arm => arm.geometry)).size, 1);
  assert.equal(new Set(arms.map(arm => arm.material)).size, 3);
  assert.equal(new Set(arms.map(arm => arm.parent)).size, 3);
  assert.equal(new Set(arms.map(arm => arm.userData.interactMeta.id)).size, 3);
  assert.ok(arms.every(arm => targets.includes(arm)));
  let disposals = 0;
  arms[0].geometry.addEventListener('dispose', () => disposals++);
  controller.dispose();
  assert.equal(disposals, 1);
  assert.equal(scene.children.length, 0);
});

test('Task 3 & 4: NPC会話アニメーション・本棚インタラクション登録・Gemini NE教材オーバーレイが動作する', () => {
  const scene = new Scene();
  const targets = [];
  const controller = createOfficeNpcs(scene, targets);
  // 会話対象指定時は talking 状態へ遷移してプレイヤー方向へ回転・ジェスチャーする
  controller.update(0.1, 1.2, { x: -6.0, z: 3.2 }, { hasFault: false }, 'npc_mentor');
  const states = controller.getNpcStates();
  assert.equal(states.find(s => s.id === 'npc_mentor').state, 'talking');
  controller.update(0.1, 1.5, { x: -1.1, z: -2.2 }, { hasFault: false }, 'npc_colleague');
  assert.equal(controller.getNpcStates().find(s => s.id === 'npc_colleague').state, 'talking');
  controller.dispose();

  // 本棚がインタラクション可能として登録されている
  const shelves = OFFICE_FURNITURE_AND_ACTORS.filter(o => o.kind === 'bookshelf');
  assert.equal(shelves.length, 2);

  // Task 7: 全15 NE業務に実機差異説明があり、Gemini正式教材の非破壊オーバーレイが可能
  assert.equal(ALL_NE_JOBS.length, 15);
  for (const job of ALL_NE_JOBS) {
    assert.ok(job.simplificationDisclosure, `${job.id} must declare simplificationDisclosure`);
  }
  const overlaid = applyGeminiNetworkCurriculum([
    { id: 'NE-03', title: 'NE-03：DHCP設計と運用（Gemini正式版）', official: true },
  ], ALL_NE_JOBS);
  assert.equal(overlaid.find(j => j.id === 'NE-03').formalStatus, 'gemini_official');
  assert.equal(overlaid.find(j => j.id === 'NE-03').provisional, false);
  // 元カタログは非破壊
  assert.equal(ALL_NE_JOBS.find(j => j.id === 'NE-03').provisional, true);

  // Task 5: Gemini教材バリデーター（正常通過・未知ID/プロトタイプ汚染拒否）
  assert.equal(validateGeminiNetworkCurriculum([{ id: 'NE-03', title: 'ok' }]).valid, true);
  assert.equal(validateGeminiNetworkCurriculum([{ id: 'NE-999', title: 'bad' }]).valid, false);
});

test('Task 4 & 5: NPC資料閲覧サイクル(reading_doc)・巡回、およびNE-14/15外部GW整合による実ACL評価', () => {
  const scene = new Scene();
  const targets = [];
  const controller = createOfficeNpcs(scene, targets);
  // プレイヤーが離れている時間帯に資料閲覧サイクルへ入りクリップボードを表示する
  controller.update(0.1, 12.0, { x: 8.0, z: -4.0 }, { hasFault: false }, null);
  const mentor = controller.npcs.find(n => n.id === 'npc_mentor');
  assert.equal(mentor.state, 'reading_doc');
  assert.equal(mentor.rig.clipboard.visible, true);
  // 会話開始時は資料を閉じてプレイヤーへ向き直る
  controller.update(0.1, 12.2, { x: -6.0, z: 3.2 }, { hasFault: false }, 'npc_mentor');
  assert.equal(mentor.state, 'talking');
  assert.equal(mentor.rig.clipboard.visible, false);
  // 巡回NPCは実移動距離に連動して歩行し、プレイヤー近接時はめり込まず停止する
  const dbNpc = controller.npcs.find(n => n.id === 'npc_colleague_db');
  dbNpc.wpIndex = 1;
  dbNpc.pauseTimer = 0;
  const startWalkDist = dbNpc.walkDist || 0;
  controller.update(0.2, 2.0, { x: -8.0, z: -4.0 }, { hasFault: false }, null);
  assert.ok(dbNpc.walkDist > startWalkDist, 'Patrolling NPC must accumulate real walk distance for anti-sliding stride');
  controller.dispose();

  // NE-14 / NE-15: 外部PCのGWがDMZ-FW(203.0.113.10)を指しているため、DB向けACL誤許可が確実に検知される
  for (const jobId of ['NE-14', 'NE-15']) {
    const job = ALL_NE_JOBS.find(j => j.id === jobId);
    const sim = new NetworkSimulator(job.initialTopology);
    const fw = sim.getDevice('DMZ-FW');
    fw.acl.rules[0].enabled = false; // DENY-DB を無効化
    fw.acl.rules.push({ id: 'BAD-ALLOW-DB', direction: 'in', action: 'permit', protocol: 'TCP', srcCidr: '203.0.113.0/24', dstCidr: '172.16.30.10/32', dstPort: 5432, enabled: true });
    const srcId = jobId === 'NE-14' ? 'EXT-PC' : 'EXT-CLIENT';
    const dbTrace = sim.tracePacket({ srcDeviceId: srcId, dstIp: '172.16.30.10', protocol: 'TCP', dstPort: 5432 });
    assert.equal(dbTrace.delivered, true, `${jobId}: external DB traffic must traverse DMZ-FW ACL when permitted`);
    assert.equal(job.evaluate(sim).passed, false, `${jobId}: permitting external DB access must fail evaluation`);
  }
});
