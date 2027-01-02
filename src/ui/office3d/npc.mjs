// Phase 8: 関節付きアニメーションNPC（上司・開発同僚・巡回DB/インフラ同僚）
// 着席・立ち・歩行・PCキーボード入力・会話時の向き変更・待機呼吸・業務状態連動アクションを実装

import * as THREE from '../vendor/three.module.min.mjs';

function createHumanoid(geometry, { shirtHex, pantsHex, hairHex, tieHex = null, glasses = false, badgeHex = 0x2563eb }) {
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xf2c9a6, roughness: 0.62 });
  const shirtMat = new THREE.MeshStandardMaterial({ color: shirtHex, roughness: 0.68 });
  const collarMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.72 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: pantsHex, roughness: 0.76 });
  const hairMat = new THREE.MeshStandardMaterial({ color: hairHex, roughness: 0.78 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: 0x27303c, roughness: 0.5 });
  const badgeMat = new THREE.MeshStandardMaterial({ color: badgeHex, roughness: 0.45 });
  const docMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.85 });
  const clipMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.55 });
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x1e293b });
  const browMat = new THREE.MeshBasicMaterial({ color: hairHex });
  const mouthMat = new THREE.MeshBasicMaterial({ color: 0xb97a63 });

  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  // 骨盤・胴体・襟元シャツ・社員証IDバッジ
  const hips = new THREE.Mesh(geometry.hips, pantsMat);
  hips.position.y = 0.86;
  hips.castShadow = true;
  body.add(hips);

  const torso = new THREE.Mesh(geometry.torso, shirtMat);
  torso.position.y = 1.2;
  torso.castShadow = true;
  body.add(torso);

  const collar = new THREE.Mesh(geometry.collar, collarMat);
  collar.position.set(0, 1.43, 0.04);
  body.add(collar);

  const badge = new THREE.Mesh(geometry.badge, badgeMat);
  badge.position.set(-0.11, 1.23, 0.128);
  body.add(badge);

  if (tieHex) {
    const tie = new THREE.Mesh(
      geometry.tie,
      new THREE.MeshStandardMaterial({ color: tieHex, roughness: 0.55 }),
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
  const hairBack = new THREE.Mesh(geometry.hairBack, hairMat);
  hairBack.position.set(0, 0.15, -0.068);
  headPivot.add(hairBack);

  // 耳・目・眉・口（正面 +Z 向き）
  for (const sx of [-1, 1]) {
    const ear = new THREE.Mesh(geometry.ear, skinMat);
    ear.position.set(sx * 0.132, 0.155, -0.005);
    headPivot.add(ear);

    const eye = new THREE.Mesh(geometry.eye, eyeMat);
    eye.position.set(sx * 0.044, 0.17, 0.124);
    headPivot.add(eye);

    const brow = new THREE.Mesh(geometry.brow, browMat);
    brow.position.set(sx * 0.044, 0.195, 0.123);
    headPivot.add(brow);
  }
  const mouth = new THREE.Mesh(geometry.mouth, mouthMat);
  mouth.position.set(0, 0.115, 0.124);
  headPivot.add(mouth);

  if (glasses) {
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.3, metalness: 0.45 });
    const lensMat = new THREE.MeshPhysicalMaterial({ color: 0xe0f2fe, roughness: 0.1, transparent: true, opacity: 0.28 });
    for (const sx of [-0.044, 0.044]) {
      const topBar = new THREE.Mesh(geometry.glassesBar, frameMat);
      topBar.position.set(sx, 0.184, 0.133);
      headPivot.add(topBar);
      const lens = new THREE.Mesh(geometry.glassesLens, lensMat);
      lens.position.set(sx, 0.17, 0.131);
      headPivot.add(lens);
    }
    const bridge = new THREE.Mesh(geometry.glassesBridge, frameMat);
    bridge.position.set(0, 0.18, 0.134);
    headPivot.add(bridge);
  }
  body.add(headPivot);

  // 左右腕ピボット（キーボードタイピング・会話ジェスチャー・歩行スイング用）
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

  // 資料確認・点検用クリップボード（reading_doc 行動時のみ表示）
  const clipboard = new THREE.Group();
  clipboard.position.set(-0.04, -0.26, 0.09);
  clipboard.rotation.x = -0.75;
  const boardMesh = new THREE.Mesh(geometry.clipBoard, clipMat);
  const pageMesh = new THREE.Mesh(geometry.clipPage, docMat);
  pageMesh.position.z = 0.009;
  clipboard.add(boardMesh, pageMesh);
  clipboard.visible = false;
  rightArm.elbow.add(clipboard);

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

  return { root, body, headPivot, leftArm, rightArm, leftLeg, rightLeg, clipboard };
}

function lerpAngle(a, b, t) {
  let diff = ((b - a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  return a + diff * t;
}

export function createOfficeNpcs(scene, interactablesOut) {
  // Leave materials and transforms on each rig; the unmodified vertices are shared.
  const geometry = {
    hips: new THREE.BoxGeometry(0.35, 0.15, 0.21),
    torso: new THREE.CylinderGeometry(0.19, 0.175, 0.52, 10),
    collar: new THREE.BoxGeometry(0.17, 0.075, 0.17),
    badge: new THREE.BoxGeometry(0.055, 0.08, 0.014),
    tie: new THREE.BoxGeometry(0.05, 0.31, 0.018),
    neck: new THREE.CylinderGeometry(0.052, 0.058, 0.08, 8),
    head: new THREE.SphereGeometry(0.132, 14, 12),
    hair: new THREE.SphereGeometry(0.14, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.58),
    hairBack: new THREE.BoxGeometry(0.23, 0.145, 0.135),
    ear: new THREE.SphereGeometry(0.022, 6, 6),
    eye: new THREE.SphereGeometry(0.013, 6, 6),
    brow: new THREE.BoxGeometry(0.036, 0.009, 0.008),
    mouth: new THREE.BoxGeometry(0.042, 0.009, 0.008),
    glassesBar: new THREE.BoxGeometry(0.056, 0.007, 0.008),
    glassesLens: new THREE.BoxGeometry(0.052, 0.026, 0.004),
    glassesBridge: new THREE.BoxGeometry(0.032, 0.007, 0.008),
    upperArm: new THREE.CylinderGeometry(0.056, 0.048, 0.3, 8),
    lowerArm: new THREE.CylinderGeometry(0.046, 0.038, 0.26, 8),
    hand: new THREE.SphereGeometry(0.042, 8, 6),
    thigh: new THREE.CylinderGeometry(0.072, 0.06, 0.42, 8),
    shin: new THREE.CylinderGeometry(0.058, 0.048, 0.38, 8),
    shoe: new THREE.BoxGeometry(0.115, 0.07, 0.22),
    clipBoard: new THREE.BoxGeometry(0.2, 0.26, 0.012),
    clipPage: new THREE.BoxGeometry(0.175, 0.23, 0.005),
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
  const mentorRig = createHumanoid(geometry, {
    shirtHex: 0x2b4570, pantsHex: 0x273449, hairHex: 0x27272a, tieHex: 0x9f1239, glasses: true, badgeHex: 0x1d4ed8,
  });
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

  // 2. 同僚A（高橋・PG担当）：チーム席で着席＆キーボード入力アニメーション
  const pgRig = createHumanoid(geometry, {
    shirtHex: 0x2f6b5e, pantsHex: 0x3b485a, hairHex: 0x26201c, badgeHex: 0x0f766e,
  });
  pgRig.root.position.set(-1.1, 0, -4.45);
  pgRig.root.rotation.y = Math.PI;
  scene.add(pgRig.root);
  registerNpc(pgRig, {
    id: 'npc_colleague', kind: 'colleague', roomId: 'colleague_desks',
    label: '同僚（高橋・PG担当）', promptAction: '同僚と話す',
  });
  npcs.push({
    id: 'npc_colleague',
    role: 'colleague_pg',
    rig: pgRig,
    basePos: { x: -1.1, z: -4.45 },
    baseYaw: Math.PI,
    state: 'seated_typing',
  });

  // 3. 同僚B（鈴木・DB/インフラ担当）：チーム席〜サーバールーム前〜検証ラボ前〜上司席付近を巡回し、各地点で資料点検（reading_doc）を行う
  const dbRig = createHumanoid(geometry, {
    shirtHex: 0x3e5470, pantsHex: 0x2a3444, hairHex: 0x292524, tieHex: 0x2563eb, badgeHex: 0x0284c7,
  });
  const waypoints = [
    { x: 1.6, z: -2.6, pause: 3.4, action: 'reading_doc', lookYaw: Math.PI },
    { x: 2.5, z: -1.6, pause: 3.2, action: 'reading_doc', lookYaw: Math.PI / 2 }, // 会議室前確認
    { x: 2.3, z: 1.8, pause: 3.4, action: 'reading_doc', lookYaw: Math.PI / 2 },  // サーバールーム前確認
    { x: 0.4, z: 4.1, pause: 3.6, action: 'reading_doc', lookYaw: 0 },            // 検証ラボ設備確認
    { x: -3.6, z: 2.4, pause: 2.8, action: 'idle', lookYaw: -Math.PI / 2 },       // 上司席付近立ち寄り
    { x: -1.6, z: -2.4, pause: 2.8, action: 'reading_doc', lookYaw: Math.PI },
  ];
  dbRig.root.position.set(waypoints[0].x, 0, waypoints[0].z);
  scene.add(dbRig.root);
  registerNpc(dbRig, {
    id: 'npc_colleague_db', kind: 'colleague', roomId: 'colleague_desks',
    label: '同僚（鈴木・DB/運用担当）', promptAction: '同僚と話す',
  });
  npcs.push({
    id: 'npc_colleague_db',
    role: 'colleague_db',
    rig: dbRig,
    waypoints,
    wpIndex: 0,
    pauseTimer: 2.0,
    walkDist: 0,
    state: 'walking',
  });

  function applySeatedTyping(rig, elapsed, phase = 0) {
    rig.clipboard.visible = false;
    rig.body.position.y = -0.34;
    rig.leftLeg.hip.rotation.x = -1.45;
    rig.leftLeg.knee.rotation.x = 1.45;
    rig.rightLeg.hip.rotation.x = -1.45;
    rig.rightLeg.knee.rotation.x = 1.45;
    // 左手タイピング＋右手はキーボード操作とマウス操作を自然に切り替え
    const mouseMode = ((elapsed + phase) % 7.5) > 4.8;
    rig.leftArm.shoulder.rotation.x = -0.85 + Math.sin(elapsed * 9 + phase) * 0.055;
    rig.leftArm.elbow.rotation.x = -0.75 + Math.sin(elapsed * 11 + phase) * 0.075;
    rig.rightArm.shoulder.rotation.x = mouseMode ? -0.78 + Math.sin(elapsed * 2.4 + phase) * 0.04 : -0.85 + Math.cos(elapsed * 9.5 + phase) * 0.055;
    rig.rightArm.elbow.rotation.x = mouseMode ? -0.62 : -0.75 + Math.cos(elapsed * 10.5 + phase) * 0.075;
    rig.rightArm.shoulder.rotation.z = mouseMode ? -0.14 + Math.sin(elapsed * 2.1 + phase) * 0.05 : 0;
    rig.headPivot.rotation.x = 0.08 + Math.sin(elapsed * 1.4 + phase) * 0.03;
  }

  function applyReadingDoc(rig, elapsed, phase = 0, seated = false) {
    rig.clipboard.visible = true;
    if (seated) {
      rig.body.position.y = -0.34;
      rig.leftLeg.hip.rotation.x = -1.45;
      rig.leftLeg.knee.rotation.x = 1.45;
      rig.rightLeg.hip.rotation.x = -1.45;
      rig.rightLeg.knee.rotation.x = 1.45;
    } else {
      rig.body.position.y = Math.sin(elapsed * 1.8 + phase) * 0.008;
      rig.leftLeg.hip.rotation.x = 0;
      rig.leftLeg.knee.rotation.x = 0;
      rig.rightLeg.hip.rotation.x = 0;
      rig.rightLeg.knee.rotation.x = 0;
    }
    rig.rightArm.shoulder.rotation.x = -0.62 + Math.sin(elapsed * 1.2 + phase) * 0.03;
    rig.rightArm.elbow.rotation.x = -0.88;
    rig.leftArm.shoulder.rotation.x = -0.35 + Math.cos(elapsed * 1.5 + phase) * 0.04;
    rig.leftArm.elbow.rotation.x = -0.65;
    rig.headPivot.rotation.x = 0.24 + Math.sin(elapsed * 1.6 + phase) * 0.04;
  }

  function applyStandingIdle(rig, elapsed, phase = 0, alertMode = false) {
    rig.clipboard.visible = false;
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

  function applyTalkingGesture(rig, elapsed, phase = 0, seated = false) {
    rig.clipboard.visible = false;
    if (seated) {
      rig.body.position.y = -0.34;
      rig.leftLeg.hip.rotation.x = -1.45;
      rig.leftLeg.knee.rotation.x = 1.45;
      rig.rightLeg.hip.rotation.x = -1.45;
      rig.rightLeg.knee.rotation.x = 1.45;
    } else {
      rig.body.position.y = Math.sin(elapsed * 2.4 + phase) * 0.01;
      rig.leftLeg.hip.rotation.x = 0;
      rig.leftLeg.knee.rotation.x = 0;
      rig.rightLeg.hip.rotation.x = 0;
      rig.rightLeg.knee.rotation.x = 0;
    }
    const wave = Math.sin(elapsed * 4.2 + phase);
    rig.leftArm.shoulder.rotation.x = -0.35 + wave * 0.16;
    rig.leftArm.elbow.rotation.x = -0.55 + Math.cos(elapsed * 4.2 + phase) * 0.18;
    rig.rightArm.shoulder.rotation.x = -0.42 - wave * 0.18;
    rig.rightArm.elbow.rotation.x = -0.62 - Math.cos(elapsed * 3.8 + phase) * 0.16;
    rig.headPivot.rotation.x = Math.sin(elapsed * 3.1 + phase) * 0.08;
  }

  function applyWalkCycle(rig, walkPhase) {
    rig.clipboard.visible = false;
    rig.rightArm.shoulder.rotation.z = 0;
    // 実移動距離に連動させた歩行周期で足の滑りを防止
    const stride = Math.sin(walkPhase);
    rig.body.position.y = Math.abs(Math.cos(walkPhase)) * 0.024;
    rig.leftLeg.hip.rotation.x = stride * 0.46;
    rig.leftLeg.knee.rotation.x = Math.max(0, -stride * 0.44);
    rig.rightLeg.hip.rotation.x = -stride * 0.46;
    rig.rightLeg.knee.rotation.x = Math.max(0, stride * 0.44);
    rig.leftArm.shoulder.rotation.x = -stride * 0.34;
    rig.leftArm.elbow.rotation.x = -0.18;
    rig.rightArm.shoulder.rotation.x = stride * 0.34;
    rig.rightArm.elbow.rotation.x = -0.18;
    rig.headPivot.rotation.x = 0;
  }

  function update(dt, elapsed, playerPos, status, talkingNpcId = null) {
    for (let i = 0; i < npcs.length; i++) {
      const npc = npcs[i];
      const { rig } = npc;
      const dist = Math.hypot(playerPos.x - rig.root.position.x, playerPos.z - rig.root.position.z);
      const facePlayerYaw = Math.atan2(playerPos.x - rig.root.position.x, playerPos.z - rig.root.position.z);
      const isTalking = talkingNpcId === npc.id;
      const isNear = dist < 3.6 || isTalking;

      if (npc.role === 'mentor') {
        if (isTalking) {
          npc.state = 'talking';
          applyTalkingGesture(rig, elapsed, 0, false);
          rig.headPivot.rotation.y = 0;
          rig.root.rotation.y = lerpAngle(rig.root.rotation.y, facePlayerYaw, Math.min(1, dt * 7.5));
        } else if (isNear || status?.hasFault) {
          // プレイヤー接近時または実障害時は立ち上がってこちらを向く
          npc.state = 'standing_engage';
          applyStandingIdle(rig, elapsed, 0, Boolean(status?.hasFault));
          rig.headPivot.rotation.y = 0;
          rig.root.rotation.y = lerpAngle(rig.root.rotation.y, isNear ? facePlayerYaw : npc.baseYaw, Math.min(1, dt * 6));
        } else {
          // 通常勤務：PC作業と資料確認を自然に切り替え
          const readingCycle = (elapsed % 16) > 10.5;
          npc.state = readingCycle ? 'reading_doc' : 'seated_typing';
          if (readingCycle) applyReadingDoc(rig, elapsed, 0.2, true);
          else applySeatedTyping(rig, elapsed, 0.2);
          rig.headPivot.rotation.y = readingCycle ? Math.sin(elapsed * 0.9) * 0.14 : 0;
          rig.root.rotation.y = lerpAngle(rig.root.rotation.y, npc.baseYaw, Math.min(1, dt * 5));
        }
      } else if (npc.role === 'colleague_pg') {
        if (isTalking) {
          npc.state = 'talking';
          applyTalkingGesture(rig, elapsed, 1.5, true);
          const relYaw = ((facePlayerYaw - npc.baseYaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
          rig.headPivot.rotation.y = Math.max(-0.9, Math.min(0.9, relYaw));
        } else {
          const readingCycle = ((elapsed + 5) % 18) > 12;
          npc.state = readingCycle ? 'reading_doc' : 'seated_typing';
          if (readingCycle) applyReadingDoc(rig, elapsed, 1.5, true);
          else applySeatedTyping(rig, elapsed, 1.5);
          if (isNear) {
            const relYaw = ((facePlayerYaw - npc.baseYaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
            rig.headPivot.rotation.y = Math.max(-0.85, Math.min(0.85, relYaw));
          } else {
            rig.headPivot.rotation.y = Math.sin(elapsed * 0.7) * 0.25;
          }
        }
      } else if (npc.role === 'colleague_db') {
        if (isTalking) {
          npc.state = 'talking';
          applyTalkingGesture(rig, elapsed, 2.3, false);
          rig.headPivot.rotation.y = 0;
          rig.root.rotation.y = lerpAngle(rig.root.rotation.y, facePlayerYaw, Math.min(1, dt * 7.5));
        } else if (isNear) {
          npc.state = 'talking';
          applyStandingIdle(rig, elapsed, 2.3, false);
          rig.headPivot.rotation.y = 0;
          rig.root.rotation.y = lerpAngle(rig.root.rotation.y, facePlayerYaw, Math.min(1, dt * 6.5));
        } else if (npc.pauseTimer > 0) {
          const curWp = npc.waypoints[(npc.wpIndex + npc.waypoints.length - 1) % npc.waypoints.length];
          const isReading = curWp?.action === 'reading_doc';
          npc.state = isReading ? 'reading_doc' : 'idle';
          npc.pauseTimer -= dt;
          if (isReading) applyReadingDoc(rig, elapsed, 2.3, false);
          else applyStandingIdle(rig, elapsed, 2.3, false);
          if (Number.isFinite(curWp?.lookYaw)) {
            rig.root.rotation.y = lerpAngle(rig.root.rotation.y, curWp.lookYaw, Math.min(1, dt * 4));
          }
          rig.headPivot.rotation.y = Math.sin(elapsed * 0.8) * 0.16;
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
            const step = Math.min(d, speed * dt);
            const nextX = rig.root.position.x + (dx / d) * step;
            const nextZ = rig.root.position.z + (dz / d) * step;
            // 他NPCおよびプレイヤーとの衝突回避（めり込み防止）
            const blockedByPeer = npcs.some(other =>
              other !== npc && Math.hypot(nextX - other.rig.root.position.x, nextZ - other.rig.root.position.z) < 0.85,
            ) || Math.hypot(nextX - playerPos.x, nextZ - playerPos.z) < 0.9;
            if (blockedByPeer) {
              npc.state = 'idle';
              applyStandingIdle(rig, elapsed, 2.3, false);
            } else {
              rig.root.position.x = nextX;
              rig.root.position.z = nextZ;
              npc.walkDist = (npc.walkDist || 0) + step;
              const walkYaw = Math.atan2(dx, dz);
              rig.root.rotation.y = lerpAngle(rig.root.rotation.y, walkYaw, Math.min(1, dt * 7));
              rig.headPivot.rotation.y = 0;
              applyWalkCycle(rig, npc.walkDist * 4.6);
            }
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
