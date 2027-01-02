// Phase 8: 関節付きアニメーションNPC（上司・開発同僚・巡回DB/インフラ同僚）
// 着席・立ち・歩行・PCキーボード入力・会話時の向き変更・待機呼吸・業務状態連動アクションを実装

import * as THREE from '../vendor/three.module.min.mjs';

function createHumanoid(geometry, { shirtHex, pantsHex, hairHex, tieHex = null }) {
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xf1c7a5, roughness: 0.65 });
  const shirtMat = new THREE.MeshStandardMaterial({ color: shirtHex, roughness: 0.72 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: pantsHex, roughness: 0.8 });
  const hairMat = new THREE.MeshStandardMaterial({ color: hairHex, roughness: 0.82 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: 0x1e242c, roughness: 0.55 });

  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  // 骨盤・胴体
  const hips = new THREE.Mesh(geometry.hips, pantsMat);
  hips.position.y = 0.86;
  hips.castShadow = true;
  body.add(hips);

  const torso = new THREE.Mesh(geometry.torso, shirtMat);
  torso.position.y = 1.2;
  torso.castShadow = true;
  body.add(torso);

  if (tieHex) {
    const tie = new THREE.Mesh(
      geometry.tie,
      new THREE.MeshStandardMaterial({ color: tieHex, roughness: 0.6 }),
    );
    tie.position.set(0, 1.22, 0.13);
    body.add(tie);
  }

  // 頭部ピボット（会話時の視線・頷き用）
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 1.5, 0);
  const neck = new THREE.Mesh(geometry.neck, skinMat);
  neck.position.y = 0.02;
  headPivot.add(neck);
  const head = new THREE.Mesh(geometry.head, skinMat);
  head.position.y = 0.16;
  head.castShadow = true;
  headPivot.add(head);
  const hair = new THREE.Mesh(geometry.hair, hairMat);
  hair.position.set(0, 0.18, -0.01);
  headPivot.add(hair);
  // 目（正面 +Z 向き）
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x1e293b });
  for (const ex of [-0.045, 0.045]) {
    const eye = new THREE.Mesh(geometry.eye, eyeMat);
    eye.position.set(ex, 0.17, 0.124);
    headPivot.add(eye);
  }
  body.add(headPivot);

  // 左右腕ピボット（キーボードタイピング・歩行スイング用）
  const makeArm = side => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.27, 1.4, 0);
    const upper = new THREE.Mesh(geometry.upperArm, shirtMat);
    upper.position.y = -0.14;
    upper.castShadow = true;
    shoulder.add(upper);

    const elbow = new THREE.Group();
    elbow.position.set(0, -0.28, 0);
    const lower = new THREE.Mesh(geometry.lowerArm, shirtMat);
    lower.position.y = -0.12;
    elbow.add(lower);
    const hand = new THREE.Mesh(geometry.hand, skinMat);
    hand.position.y = -0.27;
    elbow.add(hand);
    shoulder.add(elbow);
    body.add(shoulder);
    return { shoulder, elbow };
  };
  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);

  // 左右脚ピボット（着席曲げ・歩行スイング用）
  const makeLeg = side => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.11, 0.82, 0);
    const thigh = new THREE.Mesh(geometry.thigh, pantsMat);
    thigh.position.y = -0.2;
    thigh.castShadow = true;
    hip.add(thigh);
    const knee = new THREE.Group();
    knee.position.set(0, -0.4, 0);
    const shin = new THREE.Mesh(geometry.shin, pantsMat);
    shin.position.y = -0.18;
    knee.add(shin);
    const shoe = new THREE.Mesh(geometry.shoe, shoeMat);
    shoe.position.set(0, -0.38, 0.04);
    knee.add(shoe);
    hip.add(knee);
    body.add(hip);
    return { hip, knee };
  };
  const leftLeg = makeLeg(-1);
  const rightLeg = makeLeg(1);

  return { root, body, headPivot, leftArm, rightArm, leftLeg, rightLeg };
}

function lerpAngle(a, b, t) {
  let diff = ((b - a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  return a + diff * t;
}

export function createOfficeNpcs(scene, interactablesOut) {
  // Leave materials and transforms on each rig; the unmodified vertices are shared.
  const geometry = {
    hips: new THREE.BoxGeometry(0.36, 0.16, 0.22),
    torso: new THREE.BoxGeometry(0.42, 0.52, 0.24),
    tie: new THREE.BoxGeometry(0.06, 0.34, 0.02),
    neck: new THREE.CylinderGeometry(0.055, 0.06, 0.08, 8),
    head: new THREE.SphereGeometry(0.135, 14, 12),
    hair: new THREE.SphereGeometry(0.142, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.58),
    eye: new THREE.SphereGeometry(0.014, 6, 6),
    upperArm: new THREE.BoxGeometry(0.11, 0.3, 0.11),
    lowerArm: new THREE.BoxGeometry(0.095, 0.26, 0.095),
    hand: new THREE.BoxGeometry(0.08, 0.08, 0.08),
    thigh: new THREE.BoxGeometry(0.14, 0.42, 0.14),
    shin: new THREE.BoxGeometry(0.12, 0.38, 0.12),
    shoe: new THREE.BoxGeometry(0.12, 0.07, 0.22),
  };
  const npcs = [];

  const registerNpc = (rig, meta) => {
    rig.root.traverse(c => {
      if (c.isMesh) {
        c.userData.interactMeta = meta;
        interactablesOut.push(c);
      }
    });
  };

  // 1. 上司（佐藤）：上司席で着席・PC作業 / プレイヤー接近や障害発生時は立ち上がって向き直る
  const mentorRig = createHumanoid(geometry, { shirtHex: 0x2c4a70, pantsHex: 0x1e293b, hairHex: 0x27272a, tieHex: 0x991b1b });
  mentorRig.root.position.set(-9.35, 0, 3.2);
  mentorRig.root.rotation.y = Math.PI / 2;
  scene.add(mentorRig.root);
  registerNpc(mentorRig, {
    id: 'npc_mentor', kind: 'mentor', roomId: 'mentor_desk',
    label: '上司（佐藤）', promptAction: '上司と話す',
  });
  npcs.push({
    id: 'npc_mentor',
    role: 'mentor',
    rig: mentorRig,
    basePos: { x: -9.35, z: 3.2 },
    baseYaw: Math.PI / 2,
    state: 'seated_typing',
  });

  // 2. 同僚A（PG担当）：チーム席で着席＆キーボード入力アニメーション
  const pgRig = createHumanoid(geometry, { shirtHex: 0x3b6e5c, pantsHex: 0x334155, hairHex: 0x1c1917 });
  pgRig.root.position.set(-1.1, 0, -4.45);
  pgRig.root.rotation.y = Math.PI;
  scene.add(pgRig.root);
  registerNpc(pgRig, {
    id: 'npc_colleague', kind: 'colleague', roomId: 'colleague_desks',
    label: '同僚（プログラマー担当）', promptAction: '同僚と話す',
  });
  npcs.push({
    id: 'npc_colleague',
    role: 'colleague_pg',
    rig: pgRig,
    basePos: { x: -1.1, z: -4.45 },
    baseYaw: Math.PI,
    state: 'seated_typing',
  });

  // 3. 同僚B（DB/インフラ担当）：中央通路〜検証ラボ前を巡回歩行し、話しかけられると立ち止まって向き直る
  const dbRig = createHumanoid(geometry, { shirtHex: 0x4b5563, pantsHex: 0x1f2937, hairHex: 0x292524, tieHex: 0x2563eb });
  const waypoints = [
    { x: 1.6, z: -2.6, pause: 3.2 },
    { x: 1.6, z: 1.8, pause: 2.5 },
    { x: 0.4, z: 4.1, pause: 3.5 },
    { x: -2.2, z: 1.2, pause: 2.4 },
    { x: -1.6, z: -2.4, pause: 2.8 },
  ];
  dbRig.root.position.set(waypoints[0].x, 0, waypoints[0].z);
  scene.add(dbRig.root);
  registerNpc(dbRig, {
    id: 'npc_colleague_db', kind: 'colleague', roomId: 'colleague_desks',
    label: '同僚（DB・インフラ連携）', promptAction: '同僚と話す',
  });
  npcs.push({
    id: 'npc_colleague_db',
    role: 'colleague_db',
    rig: dbRig,
    waypoints,
    wpIndex: 0,
    pauseTimer: 2.0,
    state: 'walking',
  });

  function applySeatedTyping(rig, elapsed, phase = 0) {
    rig.body.position.y = -0.34;
    rig.leftLeg.hip.rotation.x = -1.45;
    rig.leftLeg.knee.rotation.x = 1.45;
    rig.rightLeg.hip.rotation.x = -1.45;
    rig.rightLeg.knee.rotation.x = 1.45;
    rig.leftArm.shoulder.rotation.x = -0.85 + Math.sin(elapsed * 9 + phase) * 0.06;
    rig.leftArm.elbow.rotation.x = -0.75 + Math.sin(elapsed * 11 + phase) * 0.08;
    rig.rightArm.shoulder.rotation.x = -0.85 + Math.cos(elapsed * 9.5 + phase) * 0.06;
    rig.rightArm.elbow.rotation.x = -0.75 + Math.cos(elapsed * 10.5 + phase) * 0.08;
    rig.headPivot.rotation.x = 0.08 + Math.sin(elapsed * 1.4 + phase) * 0.03;
  }

  function applyStandingIdle(rig, elapsed, phase = 0, alertMode = false) {
    rig.body.position.y = Math.sin(elapsed * 2.2 + phase) * 0.012;
    rig.leftLeg.hip.rotation.x = 0;
    rig.leftLeg.knee.rotation.x = 0;
    rig.rightLeg.hip.rotation.x = 0;
    rig.rightLeg.knee.rotation.x = 0;
    rig.leftArm.shoulder.rotation.x = alertMode ? -0.45 : Math.sin(elapsed * 1.6 + phase) * 0.04;
    rig.leftArm.elbow.rotation.x = alertMode ? -0.55 : -0.1;
    rig.rightArm.shoulder.rotation.x = Math.cos(elapsed * 1.6 + phase) * 0.04;
    rig.rightArm.elbow.rotation.x = -0.1;
    rig.headPivot.rotation.x = Math.sin(elapsed * 1.8 + phase) * 0.05;
  }

  function applyWalkCycle(rig, elapsed) {
    const stride = Math.sin(elapsed * 6.2);
    rig.body.position.y = Math.abs(Math.cos(elapsed * 6.2)) * 0.025;
    rig.leftLeg.hip.rotation.x = stride * 0.48;
    rig.leftLeg.knee.rotation.x = Math.max(0, -stride * 0.45);
    rig.rightLeg.hip.rotation.x = -stride * 0.48;
    rig.rightLeg.knee.rotation.x = Math.max(0, stride * 0.45);
    rig.leftArm.shoulder.rotation.x = -stride * 0.35;
    rig.leftArm.elbow.rotation.x = -0.18;
    rig.rightArm.shoulder.rotation.x = stride * 0.35;
    rig.rightArm.elbow.rotation.x = -0.18;
    rig.headPivot.rotation.x = 0;
  }

  function update(dt, elapsed, playerPos, status, talkingNpcId = null) {
    for (let i = 0; i < npcs.length; i++) {
      const npc = npcs[i];
      const { rig } = npc;
      const dist = Math.hypot(playerPos.x - rig.root.position.x, playerPos.z - rig.root.position.z);
      const facePlayerYaw = Math.atan2(playerPos.x - rig.root.position.x, playerPos.z - rig.root.position.z);
      const isNear = dist < 3.6 || talkingNpcId === npc.id;

      if (npc.role === 'mentor') {
        if (isNear || status?.hasFault) {
          // プレイヤー接近時または障害発生時は立ち上がってこちらを向く
          npc.state = 'standing_engage';
          applyStandingIdle(rig, elapsed, 0, Boolean(status?.hasFault));
          rig.root.rotation.y = lerpAngle(rig.root.rotation.y, isNear ? facePlayerYaw : npc.baseYaw, Math.min(1, dt * 6));
        } else {
          npc.state = 'seated_typing';
          applySeatedTyping(rig, elapsed, 0.2);
          rig.root.rotation.y = lerpAngle(rig.root.rotation.y, npc.baseYaw, Math.min(1, dt * 5));
        }
      } else if (npc.role === 'colleague_pg') {
        applySeatedTyping(rig, elapsed, 1.5);
        if (isNear) {
          const relYaw = ((facePlayerYaw - npc.baseYaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
          rig.headPivot.rotation.y = Math.max(-0.85, Math.min(0.85, relYaw));
        } else {
          rig.headPivot.rotation.y = Math.sin(elapsed * 0.7) * 0.25;
        }
      } else if (npc.role === 'colleague_db') {
        if (isNear) {
          npc.state = 'talking';
          applyStandingIdle(rig, elapsed, 2.3, false);
          rig.root.rotation.y = lerpAngle(rig.root.rotation.y, facePlayerYaw, Math.min(1, dt * 6.5));
        } else if (npc.pauseTimer > 0) {
          npc.state = 'idle';
          npc.pauseTimer -= dt;
          applyStandingIdle(rig, elapsed, 2.3, false);
        } else {
          npc.state = 'walking';
          const target = npc.waypoints[npc.wpIndex];
          const dx = target.x - rig.root.position.x;
          const dz = target.z - rig.root.position.z;
          const d = Math.hypot(dx, dz);
          if (d < 0.14) {
            npc.pauseTimer = target.pause;
            npc.wpIndex = (npc.wpIndex + 1) % npc.waypoints.length;
          } else {
            const speed = 1.25;
            rig.root.position.x += (dx / d) * speed * dt;
            rig.root.position.z += (dz / d) * speed * dt;
            const walkYaw = Math.atan2(dx, dz);
            rig.root.rotation.y = lerpAngle(rig.root.rotation.y, walkYaw, Math.min(1, dt * 7));
            applyWalkCycle(rig, elapsed);
          }
        }
      }
    }
  }

  function dispose() {
    const materials = new Set();
    for (const npc of npcs) {
      npc.rig.root.traverse(obj => {
        if (obj.material) materials.add(obj.material);
      });
      scene.remove(npc.rig.root);
    }
    for (const meshGeometry of Object.values(geometry)) meshGeometry.dispose();
    for (const material of materials) material.dispose();
  }

  return {
    npcs,
    update,
    dispose,
    getNpcStates: () => npcs.map(n => ({ id: n.id, state: n.state, x: n.rig.root.position.x, z: n.rig.root.position.z })),
  };
}
