import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene } from '../../src/ui/vendor/three.module.min.mjs';
import { createOfficeNpcs } from '../../src/ui/office3d/npc.mjs';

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
