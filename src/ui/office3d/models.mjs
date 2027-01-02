// Phase 5, 6, 7 & 11: 高品質プロシージャル3Dオフィス環境・オフィス設備・IT設備（PBRマテリアル・InstancedMesh・Raycaster遮蔽対応）
import * as THREE from '../vendor/three.module.min.mjs';
import { OFFICE_DOORS, OFFICE_FACILITIES, OFFICE_WALLS } from './config.mjs';

const geometryByMaterial = new WeakMap();

function createMaterialLibrary(textures) {
  const materials = {
    carpet: new THREE.MeshStandardMaterial({ map: textures.carpet, roughness: 0.9, metalness: 0.02 }),
    techFloor: new THREE.MeshStandardMaterial({ map: textures.techFloor, roughness: 0.52, metalness: 0.1 }),
    wall: new THREE.MeshStandardMaterial({ map: textures.wallTex, roughness: 0.85, metalness: 0.0 }),
    wallAccent: new THREE.MeshStandardMaterial({ color: 0xdbe4ef, roughness: 0.78, metalness: 0.02 }),
    ceiling: new THREE.MeshStandardMaterial({ map: textures.ceilingTex, roughness: 0.88, metalness: 0.0 }),
    woodLight: new THREE.MeshStandardMaterial({ map: textures.woodLight, roughness: 0.48, metalness: 0.04 }),
    woodDark: new THREE.MeshStandardMaterial({ map: textures.woodDark, roughness: 0.46, metalness: 0.05 }),
    steelDark: new THREE.MeshStandardMaterial({ color: 0x3b4859, roughness: 0.48, metalness: 0.32 }),
    steelMid: new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.42, metalness: 0.36 }),
    aluminum: new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.32, metalness: 0.52 }),
    plasticDark: new THREE.MeshStandardMaterial({ color: 0x2d3748, roughness: 0.52, metalness: 0.1 }),
    plasticLight: new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.48, metalness: 0.05 }),
    chairFabric: new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.85, metalness: 0.02 }),
    mousepad: new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.88, metalness: 0.02 }),
    mugCeramic: new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.25, metalness: 0.05 }),
    plantPot: new THREE.MeshStandardMaterial({ color: 0xd6d3d1, roughness: 0.72, metalness: 0.04 }),
    plantLeaf: new THREE.MeshStandardMaterial({ color: 0x2f7d4b, roughness: 0.75, metalness: 0.02 }),
    glass: new THREE.MeshPhysicalMaterial({
      color: 0xdbeafe, roughness: 0.08, metalness: 0.05, transparent: true, opacity: 0.32,
    }),
    screenGlow: new THREE.MeshStandardMaterial({
      map: textures.screenWork, emissive: 0x3b82f6, emissiveMap: textures.screenWork, emissiveIntensity: 0.68, roughness: 0.18,
    }),
    rackFront: new THREE.MeshStandardMaterial({ map: textures.rackFront, roughness: 0.45, metalness: 0.3 }),
    whiteboardFace: new THREE.MeshStandardMaterial({ map: textures.whiteboard, roughness: 0.22, metalness: 0.04 }),
    skyBackdrop: new THREE.MeshBasicMaterial({ map: textures.skyBackdrop }),
    ledLightPanel: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfffef8, emissiveIntensity: 1.25, roughness: 0.18 }),
    esdMat: new THREE.MeshStandardMaterial({ color: 0x285c75, roughness: 0.72, metalness: 0.05 }),
    paper: new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.88 }),
    binderBlue: new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.62 }),
    binderGreen: new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.62 }),
    binderAmber: new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.62 }),
    binderSlate: new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.62 }),
    cableBlue: new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.48 }),
    cableYellow: new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.48 }),
    cableGreen: new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.48 }),
    cableRed: new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.48 }),
    ledGreen: new THREE.MeshBasicMaterial({ color: 0x22c55e }),
    ledCyan: new THREE.MeshBasicMaterial({ color: 0x38bdf8 }),
    ledAmber: new THREE.MeshBasicMaterial({ color: 0xf59e0b }),
    ledRed: new THREE.MeshBasicMaterial({ color: 0xef4444 }),
  };
  // Sharing belongs to one environment, so disposing it cannot affect another.
  const geometries = new Map();
  for (const material of Object.values(materials)) geometryByMaterial.set(material, geometries);
  return materials;
}

function sharedGeometry(material, Shape, ...dimensions) {
  const geometries = geometryByMaterial.get(material);
  if (!geometries) return new Shape(...dimensions);
  const key = Shape.name + '/' + dimensions.join('/');
  if (!geometries.has(key)) geometries.set(key, new Shape(...dimensions));
  return geometries.get(key);
}

function addBox(parent, w, h, d, mat, x = 0, y = 0, z = 0, cast = true, recv = true) {
  const mesh = new THREE.Mesh(sharedGeometry(mat, THREE.BoxGeometry, w, h, d), mat);
  mesh.position.set(x, y, z);
  mesh.castShadow = cast;
  mesh.receiveShadow = recv;
  parent.add(mesh);
  return mesh;
}

function addCurvedCable(parent, points, mat, radius = 0.014) {
  const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(p[0], p[1], p[2])));
  const geom = new THREE.TubeGeometry(curve, 14, radius, 6, false);
  const mesh = new THREE.Mesh(geom, mat);
  parent.add(mesh);
  return mesh;
}

function buildOfficeChair(mats, x, z, rotY = 0) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = rotY;
  // 5本脚キャスターベース
  const col = new THREE.Mesh(sharedGeometry(mats.steelDark, THREE.CylinderGeometry, 0.032, 0.038, 0.38, 10), mats.steelDark);
  col.position.y = 0.25;
  g.add(col);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const leg = new THREE.Mesh(sharedGeometry(mats.steelDark, THREE.BoxGeometry, 0.28, 0.032, 0.04), mats.steelDark);
    leg.position.set(Math.cos(a) * 0.14, 0.06, Math.sin(a) * 0.14);
    leg.rotation.y = -a;
    g.add(leg);
    const wheel = new THREE.Mesh(sharedGeometry(mats.plasticDark, THREE.CylinderGeometry, 0.025, 0.025, 0.03, 8), mats.plasticDark);
    wheel.rotation.x = Math.PI / 2;
    wheel.position.set(Math.cos(a) * 0.26, 0.025, Math.sin(a) * 0.26);
    g.add(wheel);
  }
  // 座面・背もたれ・腰部ランバー・ヘッドレスト・肘掛け
  addBox(g, 0.48, 0.075, 0.46, mats.chairFabric, 0, 0.46, 0);
  addBox(g, 0.44, 0.5, 0.06, mats.chairFabric, 0, 0.75, -0.22);
  addBox(g, 0.42, 0.09, 0.04, mats.steelMid, 0, 0.64, -0.255, false);
  addBox(g, 0.28, 0.12, 0.055, mats.chairFabric, 0, 1.07, -0.23, false);
  addBox(g, 0.05, 0.24, 0.05, mats.aluminum, 0, 0.56, -0.23, false);
  // 肘掛け左右
  for (const sx of [-0.25, 0.25]) {
    addBox(g, 0.04, 0.18, 0.04, mats.steelDark, sx, 0.55, -0.02, false);
    addBox(g, 0.06, 0.03, 0.28, mats.plasticDark, sx, 0.64, 0.02, false);
  }
  return g;
}

function buildWorkstationProps(mats, parent, { dualMonitor = true, withPhone = true, withDocs = true, withMug = false, zOffset = 0 } = {}) {
  const topY = 0.76;
  // PC本体（デスクトップタワー＋前面アルミアクセント）
  addBox(parent, 0.22, 0.44, 0.44, mats.steelDark, 0.12, topY + 0.22, zOffset - 0.72);
  addBox(parent, 0.012, 0.36, 0.025, mats.aluminum, 0.232, topY + 0.22, zOffset - 0.86, false, false);
  addBox(parent, 0.015, 0.04, 0.04, mats.ledCyan, 0.232, topY + 0.36, zOffset - 0.72, false, false);

  // モニター（シングルまたはデュアル）
  const monitorOffsets = dualMonitor ? [-0.28, 0.28] : [0];
  for (const mz of monitorOffsets) {
    const mon = new THREE.Group();
    mon.position.set(-0.22, topY, zOffset + mz);
    mon.rotation.y = dualMonitor ? (mz < 0 ? 0.14 : -0.14) : 0;
    addBox(mon, 0.16, 0.018, 0.22, mats.aluminum, 0, 0.009, 0, false);
    addBox(mon, 0.03, 0.22, 0.04, mats.aluminum, -0.03, 0.12, 0, false);
    addBox(mon, 0.035, 0.34, 0.54, mats.plasticDark, 0, 0.34, 0, true, false);
    const screen = new THREE.Mesh(sharedGeometry(mats.screenGlow, THREE.PlaneGeometry, 0.5, 0.3), mats.screenGlow);
    screen.rotation.y = Math.PI / 2;
    screen.position.set(0.019, 0.34, 0);
    mon.add(screen);
    parent.add(mon);
  }

  // デスクマット・キーボード・丸型マウス
  addBox(parent, 0.32, 0.005, 0.78, mats.mousepad, 0.19, topY + 0.003, zOffset + 0.06, false, true);
  addBox(parent, 0.16, 0.022, 0.42, mats.plasticDark, 0.18, topY + 0.014, zOffset - 0.04, false);
  addBox(parent, 0.13, 0.012, 0.38, mats.steelMid, 0.18, topY + 0.026, zOffset - 0.04, false);
  const mouseMesh = new THREE.Mesh(sharedGeometry(mats.plasticDark, THREE.CylinderGeometry, 0.032, 0.036, 0.024, 10), mats.plasticDark);
  mouseMesh.scale.set(1.45, 1, 0.9);
  mouseMesh.position.set(0.19, topY + 0.016, zOffset + 0.28);
  parent.add(mouseMesh);

  // マグカップ＆ペン立て・デスクLEDライト（実務オフィスの自然な小物）
  if (withMug) {
    const mug = new THREE.Mesh(sharedGeometry(mats.mugCeramic, THREE.CylinderGeometry, 0.038, 0.035, 0.09, 10), mats.mugCeramic);
    mug.position.set(0.32, topY + 0.045, zOffset - 0.42);
    parent.add(mug);
    const penCup = new THREE.Mesh(sharedGeometry(mats.steelMid, THREE.CylinderGeometry, 0.036, 0.036, 0.1, 8), mats.steelMid);
    penCup.position.set(-0.34, topY + 0.05, zOffset + 0.86);
    parent.add(penCup);
    // スリムなデスクLEDライト
    addBox(parent, 0.12, 0.016, 0.12, mats.steelDark, -0.44, topY + 0.008, zOffset - 0.86, false);
    addBox(parent, 0.02, 0.42, 0.02, mats.aluminum, -0.44, topY + 0.22, zOffset - 0.86, false);
    addBox(parent, 0.22, 0.018, 0.045, mats.aluminum, -0.34, topY + 0.43, zOffset - 0.86, false);
    addBox(parent, 0.18, 0.008, 0.03, mats.ledLightPanel, -0.34, topY + 0.418, zOffset - 0.86, false, false);
  }

  // 社内IP電話機
  if (withPhone) {
    const ph = new THREE.Group();
    ph.position.set(-0.08, topY, zOffset + 0.72);
    addBox(ph, 0.18, 0.055, 0.2, mats.plasticDark, 0, 0.028, 0, false);
    addBox(ph, 0.05, 0.035, 0.19, mats.steelMid, -0.04, 0.07, 0, false);
    addBox(ph, 0.07, 0.01, 0.08, mats.ledCyan, 0.04, 0.058, 0, false, false);
    parent.add(ph);
  }

  // 書類＆ファイルバインダー
  if (withDocs) {
    addBox(parent, 0.22, 0.025, 0.3, mats.paper, 0.24, topY + 0.013, zOffset + 0.64, false);
    addBox(parent, 0.23, 0.018, 0.31, mats.binderBlue, 0.24, topY + 0.034, zOffset + 0.62, false);
  }
}

function buildOfficePlant(mats, x, z) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  const pot = new THREE.Mesh(sharedGeometry(mats.plantPot, THREE.CylinderGeometry, 0.17, 0.14, 0.34, 10), mats.plantPot);
  pot.position.y = 0.17;
  pot.castShadow = true;
  g.add(pot);
  const stem = new THREE.Mesh(sharedGeometry(mats.woodDark, THREE.CylinderGeometry, 0.022, 0.028, 0.56, 8), mats.woodDark);
  stem.position.y = 0.58;
  g.add(stem);
  for (const [lx, ly, lz, s] of [[0, 0.92, 0, 0.22], [-0.14, 0.78, 0.09, 0.16], [0.13, 0.82, -0.1, 0.17], [0.06, 0.72, 0.14, 0.15]]) {
    const foliage = new THREE.Mesh(sharedGeometry(mats.plantLeaf, THREE.SphereGeometry, 1, 10, 8), mats.plantLeaf);
    foliage.scale.set(s, s * 0.82, s);
    foliage.position.set(lx, ly, lz);
    foliage.castShadow = true;
    g.add(foliage);
  }
  return g;
}

function buildDesk(mats, x, z, w, d, rotY = 0, darkWood = false) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = rotY;
  // 天板
  addBox(g, w, 0.045, d, darkWood ? mats.woodDark : mats.woodLight, 0, 0.74, 0, true, true);
  // スチール脚フレーム（左右パネル脚＋幕板）
  addBox(g, w - 0.12, 0.72, 0.05, mats.steelMid, 0, 0.36, -d / 2 + 0.07);
  addBox(g, w - 0.12, 0.72, 0.05, mats.steelMid, 0, 0.36, d / 2 - 0.07);
  addBox(g, 0.04, 0.38, d - 0.18, mats.steelDark, -w / 2 + 0.08, 0.52, 0, false);
  return g;
}

function buildCabinet(mats, x, z, w = 0.52, h = 0.72, d = 0.65, rotY = 0) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = rotY;
  addBox(g, w, h, d, mats.steelMid, 0, h / 2, 0);
  const drawers = Math.max(2, Math.round(h / 0.26));
  const dh = (h - 0.08) / drawers;
  for (let i = 0; i < drawers; i++) {
    const cy = 0.04 + dh * (i + 0.5);
    addBox(g, 0.02, dh - 0.03, d - 0.08, mats.steelDark, w / 2 + 0.005, cy, 0, false);
    addBox(g, 0.025, 0.02, Math.min(0.22, d * 0.45), mats.aluminum, w / 2 + 0.02, cy + 0.02, 0, false);
  }
  return g;
}

function buildBookshelf(mats, x, z, w = 0.52, h = 2.0, d = 1.8, rotY = 0) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = rotY;
  addBox(g, 0.04, h, d, mats.woodDark, -w / 2 + 0.02, h / 2, 0);
  addBox(g, w, h, 0.05, mats.woodDark, 0, h / 2, -d / 2 + 0.025);
  addBox(g, w, h, 0.05, mats.woodDark, 0, h / 2, d / 2 - 0.025);
  const binderMats = [mats.binderBlue, mats.binderGreen, mats.binderAmber, mats.binderSlate];
  for (let s = 0; s < 5; s++) {
    const sy = 0.08 + s * 0.46;
    addBox(g, w - 0.04, 0.035, d - 0.06, mats.woodDark, 0, sy, 0, false);
    if (s < 4) {
      for (let b = 0; b < 6; b++) {
        const bz = -d / 2 + 0.18 + b * 0.22;
        addBox(g, 0.24, 0.28 + ((b + s) % 2) * 0.04, 0.055, binderMats[(b + s) % binderMats.length], 0.04, sy + 0.17, bz, false);
      }
    }
  }
  return g;
}

function buildServerRack(mats, textures, x, z, labelId, headerTitle, statusLedsOut, extraTexturesOut) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  // 42U ラック筐体フレーム
  addBox(g, 1.05, 2.24, 1.05, mats.steelDark, 0, 1.12, 0, true, true);
  // ラック上部識別プレート
  const plateTex = textures.createSignTexture(headerTitle, labelId === 'server_rack_a' ? '#2563eb' : '#0f766e');
  extraTexturesOut?.push(plateTex);
  const plateMat = new THREE.MeshStandardMaterial({ map: plateTex, roughness: 0.38, metalness: 0.1 });
  const plate = new THREE.Mesh(sharedGeometry(mats.wall, THREE.BoxGeometry, 0.03, 0.16, 0.92), plateMat);
  plate.position.set(-0.535, 2.18, 0);
  g.add(plate);

  // 前面（西向き -X）ラックパネルと内部機器（ルーター・スイッチ・パッチパネル・サーバー）
  const frontPlane = new THREE.Mesh(sharedGeometry(mats.rackFront, THREE.PlaneGeometry, 0.92, 1.98), mats.rackFront);
  frontPlane.rotation.y = -Math.PI / 2;
  frontPlane.position.set(-0.528, 1.06, 0);
  g.add(frontPlane);

  // アルミ支柱＋縦型ケーブルダクト
  for (const dz of [-0.47, 0.47]) {
    addBox(g, 0.04, 2.12, 0.04, mats.aluminum, -0.52, 1.06, dz, false);
  }
  addBox(g, 0.06, 2.02, 0.07, mats.plasticDark, -0.54, 1.06, 0.42, false);

  // 上段: パッチパネル・L2/L3スイッチ・ルーター・サーバー実機ベゼル
  for (let u = 0; u < 8; u++) {
    const uy = 0.28 + u * 0.22;
    const isNetUnit = u >= 5;
    addBox(g, 0.06, 0.14, 0.84, isNetUnit ? mats.steelMid : mats.plasticDark, -0.51, uy, -0.02, false);
    // 状態LED（正常時は穏やかな緑/シアン、実障害時のみ赤点滅）
    const ledMat = u === 7 ? mats.ledCyan.clone() : u % 2 === 0 ? mats.ledGreen.clone() : mats.ledCyan.clone();
    const led = new THREE.Mesh(sharedGeometry(mats.ledGreen, THREE.BoxGeometry, 0.025, 0.026, 0.026), ledMat);
    led.position.set(-0.545, uy + 0.02, -0.35 + (u % 3) * 0.05);
    g.add(led);
    statusLedsOut.push({ mesh: led, mat: ledMat, role: u === 7 ? 'fault' : 'activity', phase: u * 0.9 + z });
  }

  // ラック前面パッチケーブル（縦ダクト沿いに整理された実務配線）＋頭上トレイへの幹線立ち上げ
  const cableMats = [mats.cableBlue, mats.cableYellow, mats.cableGreen, mats.cableBlue];
  for (let c = 0; c < 4; c++) {
    const zPos = -0.26 + c * 0.14;
    addCurvedCable(g, [
      [-0.54, 1.84, zPos],
      [-0.58, 1.72, 0.36 + c * 0.012],
      [-0.58, 1.48 - c * 0.04, 0.36 + c * 0.012],
      [-0.54, 1.42 - c * 0.04, zPos + 0.1],
    ], cableMats[c], 0.011);
  }
  addCurvedCable(g, [
    [0, 2.24, 0.12],
    [0, 2.48, 0.12],
    [0, 2.65, 0.18],
  ], mats.cableBlue, 0.024);

  g.userData.rackId = labelId;
  return g;
}

function buildLabWorkbench(mats, x, z, statusLedsOut) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  // 頑丈なスチール検証台 + ESD帯電防止マット
  addBox(g, 3.2, 0.06, 1.1, mats.steelMid, 0, 0.85, 0);
  addBox(g, 2.95, 0.014, 0.92, mats.esdMat, 0, 0.885, 0, false);
  for (const [lx, lz] of [[-1.5, -0.46], [1.5, -0.46], [-1.5, 0.46], [1.5, 0.46]]) {
    addBox(g, 0.07, 0.84, 0.07, mats.steelDark, lx, 0.42, lz);
  }
  addBox(g, 3.0, 0.04, 0.95, mats.steelDark, 0, 0.24, 0, false);

  // 検証用スイッチ・ルーター・FWスタック（前面ポートバー付き・個別照準グループ）
  const netDeviceGroup = new THREE.Group();
  const units = [
    { x: -0.95, y: 0.94, w: 0.62, h: 0.1, d: 0.36, mat: mats.steelDark }, // Router
    { x: -0.95, y: 1.05, w: 0.62, h: 0.09, d: 0.36, mat: mats.steelMid }, // L2/L3 Switch
    { x: -0.95, y: 1.15, w: 0.56, h: 0.09, d: 0.34, mat: mats.plasticDark }, // FW
    { x: -0.15, y: 0.94, w: 0.54, h: 0.09, d: 0.26, mat: mats.steelDark }, // Patch Panel
  ];
  units.forEach((u, idx) => {
    const parentTarget = idx < 3 ? netDeviceGroup : g;
    addBox(parentTarget, u.w, u.h, u.d, u.mat, u.x, u.y, 0.08);
    // 前面アルミポートプレート
    addBox(parentTarget, u.w * 0.72, 0.032, 0.012, mats.aluminum, u.x + 0.04, u.y, 0.08 - u.d / 2 - 0.004, false);
    const lMat = idx === 2 ? mats.ledCyan.clone() : mats.ledGreen.clone();
    const led = new THREE.Mesh(sharedGeometry(mats.ledGreen, THREE.BoxGeometry, 0.024, 0.024, 0.024), lMat);
    led.position.set(u.x - u.w * 0.38, u.y + 0.01, 0.08 - u.d / 2 - 0.008);
    parentTarget.add(led);
    statusLedsOut.push({ mesh: led, mat: lMat, role: idx === 2 ? 'fault' : 'activity', phase: idx * 1.1 });
  });
  g.add(netDeviceGroup);

  // 下段棚の予備LANケーブル束＆ケーブルテスター
  addBox(g, 0.24, 0.06, 0.16, mats.binderAmber, -1.1, 0.29, 0.05, false);
  const coil = new THREE.Mesh(sharedGeometry(mats.cableBlue, THREE.TorusGeometry, 0.13, 0.018, 8, 16), mats.cableBlue);
  coil.rotation.x = Math.PI / 2;
  coil.position.set(-0.65, 0.28, 0.05);
  g.add(coil);

  // 検証用LANケーブル（ESDマット上を自然に這わせる実務配線）
  addCurvedCable(g, [[-0.82, 1.04, -0.1], [-0.62, 0.91, -0.22], [-0.34, 0.92, -0.14], [-0.26, 0.94, -0.05]], mats.cableBlue, 0.011);
  addCurvedCable(g, [[-0.92, 0.94, -0.1], [-0.65, 0.9, -0.28], [-0.28, 0.9, -0.2], [-0.14, 0.94, -0.05]], mats.cableYellow, 0.011);
  addCurvedCable(g, [[-0.78, 1.14, -0.09], [-0.56, 0.92, -0.18], [-0.18, 0.91, -0.12], [-0.04, 0.94, -0.05]], mats.cableRed, 0.011);
  addCurvedCable(g, [[0.06, 0.94, -0.05], [0.32, 0.9, -0.14], [0.64, 0.91, 0.02]], mats.cableGreen, 0.011);

  // 検証用PCモニター＆キーボード（右側、北向き -Z に配置）
  const mon = new THREE.Group();
  mon.position.set(0.88, 0.89, 0.14);
  addBox(mon, 0.22, 0.02, 0.16, mats.aluminum, 0, 0.01, 0, false);
  addBox(mon, 0.04, 0.2, 0.04, mats.aluminum, 0, 0.11, 0.02, false);
  addBox(mon, 0.54, 0.34, 0.035, mats.plasticDark, 0, 0.33, 0);
  const scr = new THREE.Mesh(sharedGeometry(mats.screenGlow, THREE.PlaneGeometry, 0.5, 0.3), mats.screenGlow);
  scr.rotation.y = Math.PI;
  scr.position.set(0, 0.33, -0.019);
  mon.add(scr);
  g.add(mon);
  addBox(g, 0.42, 0.022, 0.16, mats.plasticDark, 0.88, 0.9, -0.24, false);

  // 電源タップ（右側端）
  addBox(g, 0.1, 0.04, 0.38, mats.plasticLight, 1.38, 0.91, 0.05, false);
  addBox(g, 0.02, 0.015, 0.02, mats.ledGreen, 1.38, 0.932, -0.1, false, false);

  return { group: g, netDeviceGroup };
}

function buildInteractiveDoor(mats, spec) {
  const pivot = new THREE.Group();
  pivot.position.set(spec.x, 0, spec.hingeZ);

  const leaf = new THREE.Group();
  const frameMat = spec.style === 'steel' ? mats.steelMid : mats.aluminum;
  const h = spec.height;
  const w = spec.width;

  // 外枠とドア本体
  if (spec.style === 'glass') {
    addBox(leaf, spec.thickness, h, 0.09, frameMat, 0, h / 2, 0.045);
    addBox(leaf, spec.thickness, h, 0.09, frameMat, 0, h / 2, w - 0.045);
    addBox(leaf, spec.thickness, 0.12, w, frameMat, 0, 0.06, w / 2);
    addBox(leaf, spec.thickness, 0.12, w, frameMat, 0, h - 0.06, w / 2);
    addBox(leaf, 0.025, h - 0.24, w - 0.18, mats.glass, 0, h / 2, w / 2, false, false);
  } else {
    addBox(leaf, spec.thickness, h, w, mats.steelMid, 0, h / 2, w / 2);
    // サーバールーム用小窓
    addBox(leaf, spec.thickness + 0.01, 0.52, 0.42, mats.glass, 0, 1.58, w * 0.52, false, false);
  }
  // ドアハンドル（両面）
  for (const sx of [-0.075, 0.075]) {
    addBox(leaf, 0.04, 0.03, 0.16, mats.aluminum, sx, 1.05, w - 0.18, false);
  }

  pivot.add(leaf);
  return {
    id: spec.id,
    spec,
    pivot,
    leaf,
    isOpen: spec.defaultOpen,
    currentAngle: spec.defaultOpen ? spec.openAngle : 0,
    targetAngle: spec.defaultOpen ? spec.openAngle : 0,
  };
}

export function buildOfficeEnvironment(scene, textures) {
  const mats = createMaterialLibrary(textures);
  const root = new THREE.Group();
  const interactables = []; // { mesh, meta: { id, kind, roomId, label, promptAction, doorId? } }
  const occluders = [];     // 壁・閉じたドアなど視線を遮るオブジェクト
  const statusLeds = [];
  const extraTextures = [];
  const doors = new Map();

  const registerInteractable = (object3d, meta) => {
    object3d.traverse(child => {
      if (child.isMesh) {
        child.userData.interactMeta = meta;
        interactables.push(child);
      }
    });
  };

  // --- 1. 床（オフィスカーペット + サーバールーム＆ラボ OAタイル）＆ 天井 ---
  const mainFloor = new THREE.Mesh(sharedGeometry(mats.carpet, THREE.PlaneGeometry, 22, 16), mats.carpet);
  mainFloor.rotation.x = -Math.PI / 2;
  mainFloor.receiveShadow = true;
  root.add(mainFloor);

  // サーバールーム OAフロア
  const srvFloor = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 7.6), mats.techFloor);
  srvFloor.rotation.x = -Math.PI / 2;
  srvFloor.position.set(7.3, 0.006, 3.85);
  srvFloor.receiveShadow = true;
  root.add(srvFloor);

  // ネットワーク検証室 OAフロア
  const labFloor = new THREE.Mesh(new THREE.PlaneGeometry(6.8, 4.8), mats.techFloor);
  labFloor.rotation.x = -Math.PI / 2;
  labFloor.position.set(0.0, 0.006, 5.4);
  labFloor.receiveShadow = true;
  root.add(labFloor);

  // 天井
  const ceiling = new THREE.Mesh(sharedGeometry(mats.ceiling, THREE.PlaneGeometry, 22, 16), mats.ceiling);
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = 3.25;
  root.add(ceiling);

  // --- 2. 外壁・窓・自然光ビュー ---
  const addWall = (w, h, d, x, y, z, mat = mats.wall) => {
    const m = addBox(root, w, h, d, mat, x, y, z, false, true);
    occluders.push(m);
    return m;
  };
  // 東壁（完全壁）＆ 南壁（完全壁）
  addWall(0.24, 3.3, 16.2, 11.0, 1.65, 0);
  addWall(22.2, 3.3, 0.24, 0, 1.65, 8.0);

  // 西壁（窓付き）: 下腰壁 + 上垂れ壁 + 窓枠 + ブラインド上部スラット + ガラス + 外部青空パネル
  addWall(0.24, 0.95, 16.2, -11.0, 0.475, 0);
  addWall(0.24, 0.7, 16.2, -11.0, 2.95, 0);
  for (const wz of [-7.8, -2.6, 2.6, 7.8]) {
    addWall(0.28, 1.7, 0.42, -11.0, 1.8, wz, mats.wallAccent);
  }
  // アルミ窓桟＆上部ブラインド（リアリティ向上）
  addBox(root, 0.1, 0.045, 15.2, mats.aluminum, -10.9, 0.97, 0, false);
  addBox(root, 0.1, 0.18, 15.2, mats.plasticLight, -10.88, 2.52, 0, false);
  const westGlass = new THREE.Mesh(new THREE.PlaneGeometry(15.2, 1.7), mats.glass);
  westGlass.rotation.y = Math.PI / 2;
  westGlass.position.set(-10.95, 1.8, 0);
  root.add(westGlass);
  const westSky = new THREE.Mesh(new THREE.PlaneGeometry(18, 5.5), mats.skyBackdrop);
  westSky.rotation.y = Math.PI / 2;
  westSky.position.set(-12.8, 2.0, 0);
  root.add(westSky);

  // 北壁（窓付き）
  addWall(22.2, 0.95, 0.24, 0, 0.475, -8.0);
  addWall(22.2, 0.7, 0.24, 0, 2.95, -8.0);
  for (const wx of [-10.8, -4.0, 3.6, 10.8]) {
    addWall(0.42, 1.7, 0.28, wx, 1.8, -8.0, mats.wallAccent);
  }
  addBox(root, 21.2, 0.045, 0.1, mats.aluminum, 0, 0.97, -7.9, false);
  addBox(root, 21.2, 0.18, 0.1, mats.plasticLight, 0, 2.52, -7.88, false);
  const northGlass = new THREE.Mesh(new THREE.PlaneGeometry(21.2, 1.7), mats.glass);
  northGlass.position.set(0, 1.8, -7.95);
  root.add(northGlass);
  const northSky = new THREE.Mesh(new THREE.PlaneGeometry(24, 5.5), mats.skyBackdrop);
  northSky.position.set(0, 2.0, -9.8);
  root.add(northSky);

  // 壁掛けオフィス時計（中央通路・南側柱上）
  const clockFrame = new THREE.Mesh(sharedGeometry(mats.steelDark, THREE.CylinderGeometry, 0.22, 0.22, 0.04, 18), mats.steelDark);
  clockFrame.rotation.x = Math.PI / 2;
  clockFrame.position.set(-3.4, 2.68, 7.36);
  root.add(clockFrame);
  const clockFace = new THREE.Mesh(sharedGeometry(mats.paper, THREE.CylinderGeometry, 0.19, 0.19, 0.045, 18), mats.paper);
  clockFace.rotation.x = Math.PI / 2;
  clockFace.position.set(-3.4, 2.68, 7.35);
  root.add(clockFace);

  // --- 3. 室内の間仕切り壁・ガラスパーティション・柱 ---
  for (const w of OFFICE_WALLS) {
    if (w.glass) {
      const lower = addBox(root, w.w, 0.9, w.d, mats.wallAccent, w.x, 0.45, w.z, true, true);
      const upper = addBox(root, 0.04, 1.75, w.d, mats.glass, w.x, 1.78, w.z, false, false);
      const frameTop = addBox(root, w.w, 0.55, w.d, mats.aluminum, w.x, 2.95, w.z, false, false);
      occluders.push(lower, upper, frameTop);
    } else if (w.glassTop) {
      const lower = addBox(root, w.w, 1.1, w.d, mats.wallAccent, w.x, 0.55, w.z, true, true);
      addBox(root, w.w, 0.35, 0.04, mats.glass, w.x, 1.28, w.z, false, false);
      occluders.push(lower);
    } else if (w.glassWindow) {
      const m = addBox(root, w.w, w.h, w.d, mats.wall, w.x, w.h / 2, w.z, true, true);
      addBox(root, w.w + 0.04, 1.1, 2.2, mats.glass, w.x, 1.65, w.z, false, false);
      occluders.push(m);
    } else {
      const m = addBox(root, w.w, w.h, w.d, mats.wall, w.x, w.h / 2, w.z, true, true);
      occluders.push(m);
    }
  }

  // ドア上部まぐさ（ドア開口上部の壁）
  for (const d of OFFICE_DOORS) {
    addWall(0.18, 0.9, d.width + 0.2, d.x, 2.8, d.z, mats.wallAccent);
    const doorObj = buildInteractiveDoor(mats, d);
    doorObj.pivot.rotation.y = doorObj.currentAngle;
    root.add(doorObj.pivot);
    doors.set(d.id, doorObj);
    registerInteractable(doorObj.leaf, {
      id: d.id,
      kind: 'door',
      doorId: d.id,
      roomId: d.roomId,
      label: d.label,
      promptAction: 'ドアを開閉する',
    });
  }

  // --- 4. 天井LEDパネル照明（InstancedMesh 最適化） ---
  const lightPositions = [];
  for (const lx of [-7.2, 0, 7.2]) {
    for (const lz of [-4.4, 0.0, 4.4]) {
      lightPositions.push([lx, 3.22, lz]);
    }
  }
  const panelInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1.4, 0.05, 0.45), mats.ledLightPanel, lightPositions.length);
  const dummy = new THREE.Object3D();
  lightPositions.forEach(([lx, ly, lz], i) => {
    dummy.position.set(lx, ly, lz);
    dummy.updateMatrix();
    panelInst.setMatrixAt(i, dummy.matrix);
  });
  panelInst.instanceMatrix.needsUpdate = true;
  root.add(panelInst);

  // --- 5. 各施設の案内表示サイン ---
  const signDefs = [
    { x: -7.2, y: 2.75, z: -0.2, ry: 0, title: 'プレイヤーの自席', accent: '#2563eb' },
    { x: -7.2, y: 2.75, z: -0.2, ry: Math.PI, title: '上司の席（佐藤）', accent: '#0f766e' },
    { x: 0.0, y: 2.75, z: -7.82, ry: 0, title: '開発・DBチームエリア', accent: '#0284c7' },
    { x: 3.48, y: 2.72, z: -1.6, ry: -Math.PI / 2, title: '研修・会議スペース', accent: '#16a34a' },
    { x: 3.48, y: 2.72, z: 1.8, ry: -Math.PI / 2, title: 'サーバールーム', accent: '#dc2626' },
    { x: 0.0, y: 2.72, z: 7.82, ry: Math.PI, title: 'NW機器検証スペース', accent: '#d97706' },
  ];
  for (const s of signDefs) {
    const tex = textures.createSignTexture(s.title, s.accent);
    extraTextures.push(tex);
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.4, metalness: 0.1 });
    const mesh = new THREE.Mesh(sharedGeometry(mats.wall, THREE.BoxGeometry, 1.75, 0.34, 0.04), mat);
    mesh.position.set(s.x, s.y, s.z);
    mesh.rotation.y = s.ry;
    root.add(mesh);
  }

  // --- 6. 施設別家具＆IT設備 ---
  // (A) プレイヤーの自席
  const pDesk = buildDesk(mats, -8.6, -3.8, 1.35, 2.2, 0, false);
  const pWork = new THREE.Group();
  buildWorkstationProps(mats, pWork, { dualMonitor: true, withPhone: true, withDocs: true, withMug: true });
  // デュアルモニターの隙間でも快適に照準が合う透過操作ボリューム
  const hitboxMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
  const pcHitbox = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.72, 1.48), hitboxMat);
  pcHitbox.position.set(-0.02, 1.12, 0);
  pWork.add(pcHitbox);
  pDesk.add(pWork);
  root.add(pDesk);
  registerInteractable(pWork, {
    id: 'player_pc', kind: 'pc', roomId: 'player_desk',
    label: '自席PC', promptAction: 'PCを使用する',
  });
  root.add(buildOfficeChair(mats, -7.55, -3.8, -Math.PI / 2));
  root.add(buildCabinet(mats, -8.6, -5.3, 0.52, 0.72, 0.65, 0));
  const playerBookshelf = buildBookshelf(mats, -10.35, -6.4, 0.52, 2.0, 1.8, 0);
  root.add(playerBookshelf);
  registerInteractable(playerBookshelf, {
    id: 'player_shelf', kind: 'bookshelf', roomId: 'player_desk',
    label: '社内技術書棚', promptAction: '社内技術資料を見る',
  });

  // (B) 上司の席
  const mDesk = buildDesk(mats, -8.4, 3.2, 1.4, 2.2, Math.PI, true);
  buildWorkstationProps(mats, mDesk, { dualMonitor: false, withPhone: true, withDocs: true, withMug: true });
  root.add(mDesk);
  root.add(buildOfficeChair(mats, -9.35, 3.2, Math.PI / 2));
  const mentorBookshelf = buildBookshelf(mats, -10.35, 6.0, 0.52, 2.0, 2.0, 0);
  root.add(mentorBookshelf);
  registerInteractable(mentorBookshelf, {
    id: 'mentor_shelf', kind: 'bookshelf', roomId: 'mentor_desk',
    label: '運用・設計書棚', promptAction: '社内技術資料を見る',
  });

  // 観葉植物（オフィスらしい自然なアクセント・通路外）
  root.add(buildOfficePlant(mats, -10.3, -1.0));
  root.add(buildOfficePlant(mats, 10.3, -7.2));

  // (C) 他の従業員の席（4席アイランド＋卓上アクリルパーティション）
  const cDeskN = buildDesk(mats, -0.95, -5.7, 1.85, 1.6, Math.PI / 2, false);
  buildWorkstationProps(mats, cDeskN, { dualMonitor: true, withPhone: true, withDocs: true });
  root.add(cDeskN);
  const cDeskS = buildDesk(mats, 0.95, -5.7, 1.85, 1.6, -Math.PI / 2, false);
  buildWorkstationProps(mats, cDeskS, { dualMonitor: true, withPhone: false, withDocs: true });
  root.add(cDeskS);
  // 席間パーティション（自然なIT開発島レイアウト）
  addBox(root, 3.6, 0.34, 0.03, mats.glass, 0.0, 0.94, -5.7, false, false);
  addBox(root, 0.04, 0.34, 1.75, mats.aluminum, 0.0, 0.94, -5.7, false, false);
  root.add(buildOfficeChair(mats, -1.1, -4.45, Math.PI));
  root.add(buildOfficeChair(mats, 0.95, -4.45, Math.PI));
  root.add(buildOfficeChair(mats, -0.95, -6.95, 0));
  root.add(buildOfficeChair(mats, 0.95, -6.95, 0));
  root.add(buildCabinet(mats, -2.6, -7.25, 0.55, 1.24, 1.2, Math.PI / 2));

  // フロア案内板（中央通路・ローパーテーション端）
  const dirGroup = new THREE.Group();
  dirGroup.position.set(-5.36, 1.25, -0.2);
  const dirTex = textures.createSignTexture('フロア案内 — 自席 / 上司 / 研修 / サーバー', '#0284c7');
  extraTextures.push(dirTex);
  const dirMat = new THREE.MeshStandardMaterial({ map: dirTex, roughness: 0.35, metalness: 0.12 });
  const dirBoard = new THREE.Mesh(sharedGeometry(mats.wall, THREE.BoxGeometry, 0.04, 0.52, 0.92), dirMat);
  dirGroup.add(dirBoard);
  root.add(dirGroup);
  registerInteractable(dirGroup, {
    id: 'office_directory', kind: 'directory', roomId: 'colleague_desks',
    label: 'オフィスフロア案内板', promptAction: 'オフィス案内を見る',
  });

  // (D) 研修・会議スペース
  const meetTable = buildDesk(mats, 7.4, -4.0, 3.0, 1.55, 0, false);
  // 会議テーブル上に資料・ケーブルグロメット・会議スピーカーフォン
  addBox(meetTable, 0.28, 0.02, 0.22, mats.paper, -0.85, 0.78, -0.25, false);
  addBox(meetTable, 0.28, 0.02, 0.22, mats.paper, 0.75, 0.78, 0.28, false);
  addBox(meetTable, 0.42, 0.012, 0.16, mats.steelDark, 0, 0.77, 0, false);
  root.add(meetTable);
  // 会議設備（スピーカーフォン＋南壁プレゼンモニター）
  const meetingEquip = new THREE.Group();
  const spk = new THREE.Mesh(sharedGeometry(mats.steelDark, THREE.CylinderGeometry, 0.13, 0.15, 0.045, 12), mats.steelDark);
  spk.position.set(7.4, 0.79, -4.0);
  meetingEquip.add(spk);
  const spkLed = new THREE.Mesh(sharedGeometry(mats.ledCyan, THREE.CylinderGeometry, 0.03, 0.03, 0.012, 10), mats.ledCyan);
  spkLed.position.set(7.4, 0.818, -4.0);
  meetingEquip.add(spkLed);
  // 研修室・南壁の大型プレゼンモニター
  addBox(meetingEquip, 1.9, 1.08, 0.06, mats.plasticDark, 7.4, 1.72, -0.24, false);
  const tvScr = new THREE.Mesh(sharedGeometry(mats.screenGlow, THREE.PlaneGeometry, 1.78, 0.96), mats.screenGlow);
  tvScr.rotation.y = Math.PI;
  tvScr.position.set(7.4, 1.72, -0.275);
  meetingEquip.add(tvScr);
  root.add(meetingEquip);
  registerInteractable(meetingEquip, {
    id: 'meeting_equipment', kind: 'meeting', roomId: 'training_room',
    label: '会議設備（大型モニター・スピーカーフォン）', promptAction: '会議設備を確認する',
  });
  for (const cx of [6.4, 7.4, 8.4]) {
    root.add(buildOfficeChair(mats, cx, -2.9, Math.PI));
    root.add(buildOfficeChair(mats, cx, -5.1, 0));
  }
  root.add(buildCabinet(mats, 7.4, -7.45, 0.5, 1.0, 2.2, -Math.PI / 2));

  // ホワイトボード（東壁）
  const wbGroup = new THREE.Group();
  wbGroup.position.set(10.82, 1.58, -4.0);
  addBox(wbGroup, 0.08, 1.52, 3.16, mats.aluminum, 0, 0, 0, false, true);
  const wbFace = new THREE.Mesh(new THREE.PlaneGeometry(3.04, 1.4), mats.whiteboardFace);
  wbFace.rotation.y = -Math.PI / 2;
  wbFace.position.set(-0.043, 0, 0);
  wbGroup.add(wbFace);
  // マーカートレイ＆マーカー
  addBox(wbGroup, 0.1, 0.03, 1.4, mats.aluminum, -0.07, -0.76, 0, false);
  addBox(wbGroup, 0.02, 0.02, 0.14, mats.cableRed, -0.08, -0.735, -0.25, false);
  addBox(wbGroup, 0.02, 0.02, 0.14, mats.cableBlue, -0.08, -0.735, 0.0, false);
  root.add(wbGroup);
  registerInteractable(wbGroup, {
    id: 'training_whiteboard', kind: 'whiteboard', roomId: 'training_room',
    label: 'ホワイトボード（共通研修・視覚教材）', promptAction: 'ホワイトボードを見る',
  });

  // (E) サーバールーム（42UラックA・B + UPS電源設備 + 天井ケーブルラック）
  const rackA = buildServerRack(mats, textures, 9.4, 2.2, 'server_rack_a', 'RACK-A: FW / RTR / SW', statusLeds, extraTextures);
  root.add(rackA);
  registerInteractable(rackA, {
    id: 'server_rack_a', kind: 'rack', roomId: 'server_room',
    label: 'サーバーラックA (FW / ルーター / SW)', promptAction: 'サーバーラックを確認する',
  });

  const rackB = buildServerRack(mats, textures, 9.4, 5.2, 'server_rack_b', 'RACK-B: WEB / APP / DB', statusLeds, extraTextures);
  root.add(rackB);
  registerInteractable(rackB, {
    id: 'server_rack_b', kind: 'rack', roomId: 'server_room',
    label: 'サーバーラックB (Web / App / DB)', promptAction: 'サーバーラックを確認する',
  });

  // UPS / PDU 電源設備
  const ups = new THREE.Group();
  ups.position.set(6.8, 0, 7.1);
  addBox(ups, 1.4, 1.25, 0.68, mats.steelDark, 0, 0.625, 0);
  addBox(ups, 0.45, 0.18, 0.04, mats.plasticDark, 0, 0.96, -0.35, false);
  addBox(ups, 0.14, 0.06, 0.02, mats.ledGreen, -0.1, 0.96, -0.37, false, false);
  addBox(ups, 0.14, 0.06, 0.02, mats.ledCyan, 0.1, 0.96, -0.37, false, false);
  root.add(ups);

  // 頭上ケーブルトレイ＋サーバールーム保守用コンソールカート
  addBox(root, 0.45, 0.06, 5.8, mats.steelMid, 9.4, 2.65, 3.8, false);
  const cart = new THREE.Group();
  cart.position.set(8.6, 0, 6.9);
  addBox(cart, 0.62, 0.04, 0.46, mats.steelMid, 0, 0.88, 0, false);
  addBox(cart, 0.56, 0.03, 0.4, mats.steelDark, 0, 0.35, 0, false);
  for (const [cx, cz] of [[-0.27, -0.19], [0.27, -0.19], [-0.27, 0.19], [0.27, 0.19]]) {
    addBox(cart, 0.035, 0.86, 0.035, mats.aluminum, cx, 0.44, cz, false);
  }
  // コンソール用ノートPC
  addBox(cart, 0.32, 0.018, 0.22, mats.plasticDark, 0, 0.91, 0, false);
  addBox(cart, 0.32, 0.22, 0.015, mats.plasticDark, 0, 1.02, 0.1, false);
  const cartScr = new THREE.Mesh(sharedGeometry(mats.screenGlow, THREE.PlaneGeometry, 0.28, 0.18), mats.screenGlow);
  cartScr.rotation.y = Math.PI;
  cartScr.position.set(0, 1.02, 0.09);
  cart.add(cartScr);
  root.add(cart);

  // (F) ネットワーク機器検証スペース
  const labBuilt = buildLabWorkbench(mats, 0.0, 6.5, statusLeds);
  const labBench = labBuilt.group;
  const labHitbox = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.76, 1.15), hitboxMat);
  labHitbox.position.set(0.55, 1.14, 0);
  labBench.add(labHitbox);
  root.add(labBench);
  registerInteractable(labBench, {
    id: 'network_lab_bench', kind: 'netlab', roomId: 'lab_room',
    label: 'ネットワーク機器検証台', promptAction: 'ネットワーク機器を操作する',
  });
  registerInteractable(labBuilt.netDeviceGroup, {
    id: 'lab_router_switch', kind: 'netdevice', roomId: 'lab_room',
    label: '検証用ルーター・スイッチ・FW', promptAction: 'ルーター・スイッチを確認する',
  });
  root.add(buildCabinet(mats, -2.55, 6.9, 0.7, 1.55, 0.8, Math.PI / 2));

  // --- 7. ライティング（自然光＋室内照明＋リアルタイムシャドウ） ---
  const hemi = new THREE.HemisphereLight(0xfffdf8, 0x94a3b8, 1.38);
  root.add(hemi);

  // 西・北の窓から差し込む自然光（シャドウキャスター）
  const sunLight = new THREE.DirectionalLight(0xfff7e8, 1.24);
  sunLight.position.set(-13, 11, -7);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 2;
  sunLight.shadow.camera.far = 36;
  sunLight.shadow.camera.left = -13;
  sunLight.shadow.camera.right = 13;
  sunLight.shadow.camera.top = 11;
  sunLight.shadow.camera.bottom = -11;
  sunLight.shadow.bias = -0.0003;
  sunLight.shadow.normalBias = 0.02;
  root.add(sunLight);

  // 室内エリア照明（メインオフィス・自席/上司席・研修室・サーバールーム寒色）
  const mainLamp = new THREE.PointLight(0xfffcf5, 1.05, 18, 1.4);
  mainLamp.position.set(-3.0, 2.95, 0.0);
  root.add(mainLamp);

  const westLamp = new THREE.PointLight(0xfffdf8, 0.85, 14, 1.5);
  westLamp.position.set(-7.6, 2.95, -0.5);
  root.add(westLamp);

  const trainLamp = new THREE.PointLight(0xfffef8, 0.95, 13, 1.4);
  trainLamp.position.set(7.4, 2.95, -4.0);
  root.add(trainLamp);

  const srvLamp = new THREE.PointLight(0xe0f2fe, 1.05, 12, 1.4);
  srvLamp.position.set(7.6, 2.95, 3.8);
  root.add(srvLamp);

  const labLamp = new THREE.PointLight(0xfffdf5, 0.88, 12, 1.4);
  labLamp.position.set(0.0, 2.95, 5.4);
  root.add(labLamp);

  scene.add(root);

  function update(dt, elapsed, status) {
    // 1. ドアの滑らかな開閉アニメーション
    for (const d of doors.values()) {
      const diff = d.targetAngle - d.currentAngle;
      if (Math.abs(diff) > 0.002) {
        d.currentAngle += diff * Math.min(1, dt * 8.5);
        d.pivot.rotation.y = d.currentAngle;
      } else if (d.currentAngle !== d.targetAngle) {
        d.currentAngle = d.targetAngle;
        d.pivot.rotation.y = d.currentAngle;
      }
    }

    // 2. サーバー＆ネットワーク機器LEDの点滅と実業務障害状態同期（未取得の障害を赤点灯しない）
    const hasFault = Boolean(status?.hasFault);
    for (const led of statusLeds) {
      if (led.role === 'fault') {
        if (hasFault) {
          const blink = Math.sin(elapsed * 7.5 + led.phase) > -0.2;
          led.mat.color.setHex(blink ? 0xef4444 : 0x551111);
        } else {
          led.mat.color.setHex(0x38bdf8);
        }
      } else {
        const pulse = Math.sin(elapsed * 4.5 + led.phase) > -0.35;
        led.mat.color.setHex(pulse ? 0x22c55e : 0x0f3d22);
      }
    }
  }

  function toggleDoor(doorId) {
    const d = doors.get(doorId);
    if (!d) return null;
    d.isOpen = !d.isOpen;
    d.targetAngle = d.isOpen ? d.spec.openAngle : 0;
    return d.isOpen;
  }

  function getOpenDoorIds() {
    const set = new Set();
    for (const [id, d] of doors) if (d.isOpen) set.add(id);
    return set;
  }

  function applyShadowQuality(quality) {
    if (quality === 'off') {
      sunLight.castShadow = false;
      return;
    }
    sunLight.castShadow = true;
    const size = quality === 'high' ? 2048 : quality === 'low' ? 512 : 1024;
    if (sunLight.shadow.mapSize.width !== size) {
      sunLight.shadow.mapSize.set(size, size);
      if (sunLight.shadow.map) {
        sunLight.shadow.map.dispose();
        sunLight.shadow.map = null;
      }
    }
  }

  function dispose() {
    const geometries = new Set();
    const materials = new Set();
    root.traverse(obj => {
      if (obj.geometry) geometries.add(obj.geometry);
      if (Array.isArray(obj.material)) obj.material.forEach(material => materials.add(material));
      else if (obj.material) materials.add(obj.material);
    });
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
    for (const tex of extraTextures) tex.dispose();
    scene.remove(root);
  }

  return {
    root,
    interactables,
    occluders,
    doors,
    toggleDoor,
    getOpenDoorIds,
    applyShadowQuality,
    update,
    dispose,
  };
}
