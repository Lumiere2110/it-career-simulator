// Phase 1-3 & 10: 3Dオフィス空間設計・当たり判定（連続サブステップ＋壁スライド＋動的ドア）・設定保存契約
// 純粋ESモジュール（DOM/WebGL依存ゼロのためNode自動テストで物理・当たり判定・設定を直接検証可能）

export const OFFICE_SETTINGS_KEY = 'itcs-office-3d-settings-v1';

export const QUALITY_PRESETS = Object.freeze({
  low: {
    resolutionScale: 0.75,
    shadowQuality: 'off',
    antialias: false,
    drawDistance: 24,
    maxFps: 30,
  },
  medium: {
    resolutionScale: 1.0,
    shadowQuality: 'medium',
    antialias: true,
    drawDistance: 36,
    maxFps: 60,
  },
  high: {
    resolutionScale: 1.25,
    shadowQuality: 'high',
    antialias: true,
    drawDistance: 50,
    maxFps: 60,
  },
});

export const DEFAULT_KEY_BINDINGS = Object.freeze({
  forward: 'KeyW',
  backward: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  sprint: 'ShiftLeft',
  interact: 'KeyE',
  unstuck: 'KeyR',
});

export const DEFAULT_OFFICE_SETTINGS = Object.freeze({
  quality: 'medium',
  resolutionScale: 1.0,
  shadowQuality: 'medium', // 'off' | 'low' | 'medium' | 'high'
  antialias: true,
  drawDistance: 36,
  maxFps: 60, // 30 | 60 | 0 (unlimited)
  mouseSensitivity: 1.0,
  lookSensitivity: 1.0, // backwards-compat alias
  fov: 72,
  fovScale: 0.85, // backwards-compat alias
  reducedMotion: false,
  cameraMode: 'free', // 'free' (Pointer Lock FPS) | 'fixed' (assistive preset camera)
  volume: 0.35,
  muted: false,
  keyBindings: { ...DEFAULT_KEY_BINDINGS },
});

export const PLAYER_CONFIG = Object.freeze({
  eyeHeight: 1.62,
  radius: 0.34,
  walkSpeed: 3.6,
  sprintSpeed: 5.8,
  accel: 18.0,
  decel: 14.0,
  minPitch: -1.35, // approx -77 deg
  maxPitch: 1.25,  // approx +72 deg
  interactDistance: 3.4,
  doorInteractDistance: 3.0,
});

export const UNSTUCK_SPAWN = Object.freeze({ x: -1.2, z: 0.4, yaw: Math.PI / 2, pitch: -0.04 });

// 6施設レイアウト（現実的な22m × 16mのIT企業オフィス）
// 座標系: Three.js標準 YXZ。yaw=0 → 北(-Z), yaw=+PI/2 → 西(-X), yaw=-PI/2 → 東(+X), yaw=PI → 南(+Z)
export const OFFICE_FACILITIES = [
  {
    id: 'player_desk',
    name: 'プレイヤーの自席',
    signText: 'ワークステーション / 自席',
    x: -7.2, z: -4.0, w: 7.2, d: 7.4, color: '#d7e2ef',
    spawn: { x: -6.55, z: -3.8, yaw: Math.PI / 2, pitch: -0.20 },
    pcCameraTarget: { x: -7.8, y: 1.18, z: -3.8, yaw: Math.PI / 2, pitch: -0.06 },
  },
  {
    id: 'mentor_desk',
    name: '上司の席',
    signText: 'マネージャー席（佐藤）',
    x: -7.2, z: 3.8, w: 7.2, d: 7.4, color: '#d5e3eb',
    spawn: { x: -6.0, z: 3.2, yaw: Math.PI / 2, pitch: -0.04 },
  },
  {
    id: 'colleague_desks',
    name: '他の従業員の席',
    signText: '開発・DBチームエリア',
    x: 0.0, z: -5.0, w: 6.8, d: 5.6, color: '#dce5ee',
    spawn: { x: 0.0, z: -2.2, yaw: 0, pitch: -0.05 },
  },
  {
    id: 'training_room',
    name: '研修・会議スペース',
    signText: '研修・会議室 A',
    x: 7.2, z: -4.0, w: 7.2, d: 7.6, color: '#dbe7df',
    spawn: { x: 5.0, z: -4.0, yaw: -Math.PI / 2, pitch: -0.04 },
  },
  {
    id: 'server_room',
    name: 'サーバールーム',
    signText: 'サーバールーム（入室管理）',
    x: 7.2, z: 3.8, w: 7.2, d: 7.4, color: '#cfd9e6',
    spawn: { x: 5.3, z: 3.7, yaw: -Math.PI / 2, pitch: -0.04 },
  },
  {
    id: 'lab_room',
    name: 'ネットワーク機器検証スペース',
    signText: 'NW機器検証ラボ',
    x: 0.0, z: 5.4, w: 6.8, d: 4.8, color: '#d8e1ed',
    spawn: { x: 0.0, z: 4.0, yaw: Math.PI, pitch: -0.22 },
  },
];

export const OFFICE_BOUNDS = Object.freeze({ minX: -10.55, maxX: 10.55, minZ: -7.55, maxZ: 7.55 });

// 建築間仕切り壁（ドア開口部を除いた実壁セグメント）
export const OFFICE_WALLS = Object.freeze([
  // 自席と上司席の間のローパーテーション（通路 x=-5.2..-3.2 は完全開放）
  { id: 'part_west_mid', x: -8.1, z: -0.2, w: 5.4, h: 1.45, d: 0.14, glassTop: true },
  // 研修室・西側ガラス壁（ドア開口 z=-2.4..-0.8 を除く）
  { id: 'wall_train_w_north', x: 3.6, z: -5.2, w: 0.16, h: 3.2, d: 5.4, glass: true },
  { id: 'wall_train_w_south', x: 3.6, z: -0.45, w: 0.16, h: 3.2, d: 0.7, glass: true },
  // 研修室とサーバールームの間の完全仕切り壁
  { id: 'wall_east_mid', x: 7.3, z: -0.1, w: 7.4, h: 3.2, d: 0.18, glass: false },
  // サーバールーム・西側壁（ドア開口 z=1.0..2.6 を除く）
  { id: 'wall_srv_w_north', x: 3.6, z: 0.45, w: 0.16, h: 3.2, d: 1.1, glass: false },
  { id: 'wall_srv_w_south', x: 3.6, z: 5.3, w: 0.16, h: 3.2, d: 5.4, glassWindow: true },
  // 柱（構造リアリティ）
  { id: 'pillar_nw', x: -3.4, z: -7.6, w: 0.42, h: 3.2, d: 0.42 },
  { id: 'pillar_sw', x: -3.4, z: 7.6, w: 0.42, h: 3.2, d: 0.42 },
  { id: 'pillar_ne', x: 3.6, z: -7.6, w: 0.42, h: 3.2, d: 0.42 },
  { id: 'pillar_se', x: 3.6, z: 7.6, w: 0.42, h: 3.2, d: 0.42 },
]);

// 開閉可能なドア定義
export const OFFICE_DOORS = Object.freeze([
  {
    id: 'door_training',
    roomId: 'training_room',
    label: '研修・会議室ドア',
    x: 3.6, z: -1.6,
    hingeZ: -2.35,
    width: 1.5, height: 2.35, thickness: 0.08,
    style: 'glass',
    openAngle: Math.PI * 0.52,
    defaultOpen: true, // 初期開放（開閉インタラクション可能）
  },
  {
    id: 'door_server',
    roomId: 'server_room',
    label: 'サーバールームドア',
    x: 3.6, z: 1.8,
    hingeZ: 1.05,
    width: 1.5, height: 2.35, thickness: 0.1,
    style: 'steel',
    openAngle: -Math.PI * 0.52,
    defaultOpen: true,
  },
]);

// 家具・業務設備・インタラクション対象（後方互換の OFFICE_FURNITURE_AND_ACTORS も維持）
export const OFFICE_FURNITURE_AND_ACTORS = [
  // 自席エリア
  { id: 'player_desk_table', roomId: 'player_desk', kind: 'prop', solid: true, label: '自席デスク', x: -8.6, y: 0.38, z: -3.8, w: 1.35, h: 0.76, d: 2.2, color: '#c8a986' },
  { id: 'player_chair', roomId: 'player_desk', kind: 'prop', solid: false, label: 'オフィスチェア', x: -7.55, y: 0.48, z: -3.8, w: 0.62, h: 0.98, d: 0.62, color: '#2b3440' },
  { id: 'player_pc', roomId: 'player_desk', kind: 'pc', solid: false, label: 'PCを使用する', promptAction: 'PCを使用する', x: -8.75, y: 1.08, z: -3.8, w: 0.55, h: 0.58, d: 1.25, color: '#1f5fd6' },
  { id: 'player_cabinet', roomId: 'player_desk', kind: 'prop', solid: true, label: '袖キャビネット', x: -8.6, y: 0.36, z: -5.3, w: 0.52, h: 0.72, d: 0.65, color: '#475569' },
  { id: 'player_shelf', roomId: 'player_desk', kind: 'bookshelf', solid: true, label: '社内技術書棚', promptAction: '社内技術資料を見る', x: -10.3, y: 1.0, z: -6.4, w: 0.55, h: 2.0, d: 1.8, color: '#6b5340' },

  // 上司の席
  { id: 'mentor_desk_table', roomId: 'mentor_desk', kind: 'prop', solid: true, label: '上司デスク', x: -8.4, y: 0.38, z: 3.2, w: 1.4, h: 0.76, d: 2.2, color: '#9a7652' },
  { id: 'mentor_shelf', roomId: 'mentor_desk', kind: 'bookshelf', solid: true, label: '運用・設計書棚', promptAction: '社内技術資料を見る', x: -10.3, y: 1.0, z: 6.0, w: 0.55, h: 2.0, d: 2.0, color: '#475569' },
  { id: 'npc_mentor', roomId: 'mentor_desk', kind: 'mentor', solid: true, label: '上司（佐藤）と話す', promptAction: '上司と話す', x: -9.35, y: 0.9, z: 3.2, w: 0.68, h: 1.75, d: 0.68, color: '#2b4c7e' },

  // 他の従業員の席（4席チームアイランド）
  { id: 'colleague_table_n', roomId: 'colleague_desks', kind: 'prop', solid: true, label: 'チームデスク', x: 0.0, y: 0.38, z: -5.7, w: 3.8, h: 0.76, d: 1.65, color: '#c8a986' },
  { id: 'colleague_cabinet', roomId: 'colleague_desks', kind: 'prop', solid: true, label: '共有資料棚', x: -2.6, y: 0.62, z: -7.2, w: 1.3, h: 1.24, d: 0.55, color: '#475569' },
  { id: 'npc_colleague', roomId: 'colleague_desks', kind: 'colleague', solid: true, label: '同僚（PG担当）と話す', promptAction: '同僚と話す', x: -1.1, y: 0.9, z: -4.45, w: 0.64, h: 1.7, d: 0.64, color: '#3b6e5c' },
  { id: 'npc_colleague_db', roomId: 'colleague_desks', kind: 'colleague', solid: false, label: '同僚（DB/運用担当）と話す', promptAction: '同僚と話す', x: 1.5, y: 0.9, z: -3.2, w: 0.64, h: 1.7, d: 0.64, color: '#4c5b7c' },

  // 研修・会議スペース
  { id: 'meeting_table', roomId: 'training_room', kind: 'prop', solid: true, label: '会議テーブル', x: 7.4, y: 0.38, z: -4.0, w: 3.0, h: 0.76, d: 1.55, color: '#bfa17f' },
  { id: 'meeting_equipment', roomId: 'training_room', kind: 'meeting', solid: false, label: '会議設備（モニター・スピーカーフォン）', promptAction: '会議設備を確認する', x: 7.4, y: 0.85, z: -4.0, w: 0.45, h: 0.25, d: 0.45, color: '#334155' },
  { id: 'training_cabinet', roomId: 'training_room', kind: 'prop', solid: true, label: '研修備品棚', x: 7.4, y: 0.5, z: -7.45, w: 2.2, h: 1.0, d: 0.52, color: '#475569' },
  { id: 'training_whiteboard', roomId: 'training_room', kind: 'whiteboard', solid: true, label: 'ホワイトボードを見る', promptAction: 'ホワイトボードを見る', x: 10.65, y: 1.55, z: -4.0, w: 0.16, h: 1.55, d: 3.2, color: '#f8fafc' },
  { id: 'office_directory', roomId: 'colleague_desks', kind: 'directory', solid: false, label: 'オフィス案内板', promptAction: 'オフィス案内を見る', x: -3.4, y: 1.65, z: -0.2, w: 0.12, h: 0.9, d: 1.1, color: '#1e293b' },

  // サーバールーム
  { id: 'server_rack_a', roomId: 'server_room', kind: 'rack', solid: true, label: 'サーバーラックA (FW/ルーター)', promptAction: 'サーバーラックを確認する', x: 9.4, y: 1.15, z: 2.2, w: 1.15, h: 2.3, d: 1.15, color: '#1f2937' },
  { id: 'server_rack_b', roomId: 'server_room', kind: 'rack', solid: true, label: 'サーバーラックB (Web/DB)', promptAction: 'サーバーラックを確認する', x: 9.4, y: 1.15, z: 5.2, w: 1.15, h: 2.3, d: 1.15, color: '#243040' },
  { id: 'server_ups', roomId: 'server_room', kind: 'prop', solid: true, label: '電源設備 (UPS / PDU)', x: 6.8, y: 0.65, z: 7.1, w: 1.5, h: 1.3, d: 0.75, color: '#334155' },

  // ネットワーク機器検証スペース
  { id: 'network_lab_bench', roomId: 'lab_room', kind: 'netlab', solid: true, label: 'ネットワーク機器を操作する', promptAction: 'ネットワーク機器を操作する', x: 0.0, y: 0.44, z: 6.5, w: 3.3, h: 0.88, d: 1.15, color: '#334155' },
  { id: 'lab_router_switch', roomId: 'lab_room', kind: 'netdevice', solid: false, label: '検証用ルーター・L2/L3スイッチ', promptAction: 'ルーター・スイッチを確認する', x: -0.95, y: 1.05, z: 6.58, w: 0.68, h: 0.36, d: 0.4, color: '#334155' },
  { id: 'lab_cabinet', roomId: 'lab_room', kind: 'prop', solid: true, label: '検証機材キャビネット', x: -2.55, y: 0.8, z: 6.9, w: 0.85, h: 1.6, d: 0.7, color: '#475569' },
];

export function normalizeOfficeSettings(raw = {}) {
  const merged = { ...DEFAULT_OFFICE_SETTINGS, ...(raw || {}) };
  const quality = QUALITY_PRESETS[merged.quality] ? merged.quality : 'medium';
  const clamp = (v, lo, hi, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback;
  };
  const sens = clamp(raw?.mouseSensitivity ?? raw?.lookSensitivity ?? merged.mouseSensitivity, 0.25, 3.0, 1.0);
  const fov = clamp(merged.fov, 55, 100, 72);
  const shadowQuality = ['off', 'low', 'medium', 'high'].includes(merged.shadowQuality) ? merged.shadowQuality : 'medium';
  const maxFps = [0, 30, 60].includes(Number(merged.maxFps)) ? Number(merged.maxFps) : 60;
  const keyBindings = { ...DEFAULT_KEY_BINDINGS, ...(raw?.keyBindings || {}) };
  return {
    quality,
    resolutionScale: clamp(merged.resolutionScale, 0.5, 1.5, 1.0),
    shadowQuality,
    antialias: Boolean(merged.antialias),
    drawDistance: clamp(merged.drawDistance, 16, 65, 36),
    maxFps,
    mouseSensitivity: sens,
    lookSensitivity: sens,
    fov,
    fovScale: clamp(merged.fovScale, 0.65, 1.05, 0.85),
    reducedMotion: Boolean(merged.reducedMotion),
    cameraMode: merged.cameraMode === 'fixed' ? 'fixed' : 'free',
    volume: clamp(merged.volume, 0, 1, 0.35),
    muted: Boolean(merged.muted),
    keyBindings,
  };
}

export function loadSavedOfficeSettings() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return normalizeOfficeSettings();
    const raw = window.localStorage.getItem(OFFICE_SETTINGS_KEY);
    if (raw) return normalizeOfficeSettings(JSON.parse(raw));
    const legacy = JSON.parse(window.localStorage.getItem('it-career-simulator.office-preferences.v1'));
    return normalizeOfficeSettings({
      reducedMotion: legacy?.version === 1 && typeof legacy.reducedMotion === 'boolean'
        ? legacy.reducedMotion
        : Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches),
    });
  } catch {
    return normalizeOfficeSettings();
  }
}

export function saveOfficeSettings(settings) {
  const norm = normalizeOfficeSettings(settings);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(OFFICE_SETTINGS_KEY, JSON.stringify(norm));
    }
  } catch {
    // ignore storage quota errors
  }
  return norm;
}

/**
 * 連続サブステップ＋軸分離スライド AABB 当たり判定
 * 壁・家具・NPC・閉じたドアとの接触を処理し、高速移動時のすり抜けや角引っ掛かりを防ぐ。
 */
export function resolveOfficeCollision(
  curX,
  curZ,
  targetX,
  targetZ,
  radius = PLAYER_CONFIG.radius,
  openDoorIds = null,
) {
  const solidBoxes = [];
  for (const w of OFFICE_WALLS) {
    solidBoxes.push({ x: w.x, z: w.z, hw: w.w / 2, hd: w.d / 2 });
  }
  for (const o of OFFICE_FURNITURE_AND_ACTORS) {
    if (!o.solid) continue;
    solidBoxes.push({ x: o.x, z: o.z, hw: o.w / 2, hd: o.d / 2 });
  }
  for (const d of OFFICE_DOORS) {
    const isOpen = openDoorIds ? openDoorIds.has(d.id) : d.defaultOpen;
    if (!isOpen) {
      solidBoxes.push({ x: d.x, z: d.z, hw: Math.max(0.14, d.thickness / 2), hd: d.width / 2 });
    }
  }

  const collides = (px, pz) => {
    if (px < OFFICE_BOUNDS.minX || px > OFFICE_BOUNDS.maxX || pz < OFFICE_BOUNDS.minZ || pz > OFFICE_BOUNDS.maxZ) {
      return true;
    }
    for (const b of solidBoxes) {
      if (Math.abs(px - b.x) < b.hw + radius && Math.abs(pz - b.z) < b.hd + radius) {
        return true;
      }
    }
    return false;
  };

  const totalDx = targetX - curX;
  const totalDz = targetZ - curZ;
  const dist = Math.hypot(totalDx, totalDz);
  // 0.12m 刻みのサブステップで高速移動時の壁・家具すり抜けを防止
  const steps = Math.max(1, Math.ceil(dist / 0.12));
  let x = curX;
  let z = curZ;
  let blocked = false;

  for (let i = 0; i < steps; i++) {
    const sx = x + totalDx / steps;
    const sz = z + totalDz / steps;
    if (!collides(sx, z)) x = sx;
    else blocked = true;
    if (!collides(x, sz)) z = sz;
    else blocked = true;
  }

  return { x, z, blocked };
}

export function isPositionWalkable(x, z, openDoorIds = null) {
  const probe = resolveOfficeCollision(x, z, x, z, PLAYER_CONFIG.radius, openDoorIds);
  // Check exact spot against colliders
  if (x < OFFICE_BOUNDS.minX || x > OFFICE_BOUNDS.maxX || z < OFFICE_BOUNDS.minZ || z > OFFICE_BOUNDS.maxZ) return false;
  const res = resolveOfficeCollision(x, z, x + 0.001, z + 0.001, PLAYER_CONFIG.radius, openDoorIds);
  return !probe.blocked && !res.blocked;
}

export function getFacilityAtPosition(x, z) {
  for (const f of OFFICE_FACILITIES) {
    if (Math.abs(x - f.x) <= f.w / 2 && Math.abs(z - f.z) <= f.d / 2) return f;
  }
  let best = OFFICE_FACILITIES[0];
  let minD = Infinity;
  for (const f of OFFICE_FACILITIES) {
    const d = Math.hypot(x - f.x, z - f.z);
    if (d < minD) { minD = d; best = f; }
  }
  return best;
}

export function keyCodeToShortLabel(code) {
  if (!code) return '?';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code === 'ShiftLeft' || code === 'ShiftRight') return 'Shift';
  if (code === 'Space') return 'Space';
  return code;
}

// Task 3: Gemini教材・会話データ読み込み対応の3DオフィスNPC会話データとバリデーター
export const DEFAULT_NPC_DIALOGUES = Object.freeze({
  schemaVersion: 1,
  source: 'builtin-default',
  npcs: {
    npc_mentor: {
      name: '佐藤（上司）',
      roleLabel: '開発・インフラ担当リーダー',
      greetingWithTask: '「{taskTitle}」を進めているところだね。どこから確認しようか？',
      greetingNoTask: 'お疲れさま。自席PCの業務管理から担当業務を確認できるよ。何か聞いておきたいことはある？',
      choices: [
        { id: 'work', label: '現在の業務の進め方を聞く' },
        { id: 'tech', label: '技術的な切り分けを相談する' },
        { id: 'review', label: '提出・レビューの見方を確認する' },
      ],
      nodes: {
        work: {
          textWithTask: '「{taskTitle}」は、まず仕様と完了条件を確認してから手を動かそう。変更後は公開テストや疎通確認で確かめてね。',
          textNoTask: 'まずは自席PCの業務管理を開いて、現在の段階（{phase}）の業務を1つ開始してみよう。',
          choices: [
            { id: 'tech', label: '詰まったときの確認手順を聞く' },
            { id: 'root', label: '別の相談をする' },
          ],
        },
        tech: {
          text: '原因を切り分ける分野を選んでね。要点を短くまとめるよ。',
          choices: [
            { id: 'tech_nw', label: 'ネットワーク疎通・ACL' },
            { id: 'tech_db', label: 'SQL・データベース' },
            { id: 'tech_git', label: 'コード・Git操作' },
            { id: 'root', label: '戻る' },
          ],
        },
        tech_nw: {
          text: '通信できないときは L1（ケーブル）→ L2（VLAN/MAC）→ L3（IP/GW/経路）→ L4（ACL/往路・復路）の順に確認すると迷わないよ。',
          choices: [
            { id: 'tech', label: '他の分野も聞く' },
            { id: 'root', label: '最初の選択肢へ' },
          ],
        },
        tech_db: {
          text: 'SQLは実行前にスキーマと対象テーブルを確認しよう。更新系はWHERE条件の絞り込みミスに特に注意してね。',
          choices: [
            { id: 'tech', label: '他の分野も聞く' },
            { id: 'root', label: '最初の選択肢へ' },
          ],
        },
        tech_git: {
          text: 'ファイルを編集したらまず git status と差分で変更範囲を確認しよう。焦らず1つずつ確認するのが近道だよ。',
          choices: [
            { id: 'tech', label: '他の分野も聞く' },
            { id: 'root', label: '最初の選択肢へ' },
          ],
        },
        review: {
          text: 'レビューでは「必須要件」と「推奨事項」を分けて伝えているよ。要修正になっても何度でも直して再提出できるから安心して。',
          choices: [{ id: 'root', label: '最初の選択肢へ' }],
        },
      },
    },
    npc_colleague: {
      name: '高橋（PG担当）',
      roleLabel: 'プログラマー',
      greetingWithTask: 'お疲れさま！「{taskTitle}」を進めているんだね。ちょっとした相談でも気軽に声かけて。',
      greetingNoTask: 'お疲れさま！ 今日も画面とにらめっこだね。何か話したいことある？',
      choices: [
        { id: 'casual', label: '最近どう？（日常会話）' },
        { id: 'tip', label: 'コード・Git作業のコツを聞く' },
        { id: 'collab', label: '今の業務やチーム連携について' },
      ],
      nodes: {
        casual: {
          text: 'さっきコーヒー淹れてきたところだよ。煮詰まったら一回席を立ってオフィスを歩くだけでも頭が切り替わるよね。',
          choices: [
            { id: 'casual_2', label: 'おすすめの息抜きは？' },
            { id: 'root', label: '別の話をする' },
          ],
        },
        casual_2: {
          text: '研修室のホワイトボードで全体像を見直したり、自席の書棚で用語をさっと確認すると意外とすっきりするよ。',
          choices: [{ id: 'root', label: '最初の選択肢へ' }],
        },
        tip: {
          text: '変更前に元の状態を確認しておくと安心だよ。エラーが出たら慌てずメッセージを1行ずつ読むのが一番早いね。',
          choices: [{ id: 'root', label: '最初の選択肢へ' }],
        },
        collab: {
          textWithTask: '「{taskTitle}」だね。実務フェーズでは職種をまたいだ成果物連携もあるから、仕様の前提を揃えておくとスムーズだよ。',
          textNoTask: '実務の連携案件では、PG・DB・NWそれぞれの担当成果物を受け渡して進めるよ。困ったらまた聞いてね。',
          choices: [{ id: 'root', label: '最初の選択肢へ' }],
        },
      },
    },
    npc_colleague_db: {
      name: '鈴木（DB・運用担当）',
      roleLabel: 'DB / インフラ運用',
      greetingWithTask: 'お疲れさまです。「{taskTitle}」の進み具合はいかがですか？ DBや設備のことであれば相談に乗れますよ。',
      greetingNoTask: 'お疲れさまです。フロアとサーバールームの様子を見回っていました。何か確認したいことはありますか？',
      choices: [
        { id: 'casual', label: '見回りお疲れさまです（日常会話）' },
        { id: 'db_tip', label: 'DB・SQL作業の注意点を聞く' },
        { id: 'infra_tip', label: 'サーバー・機器確認のポイント' },
      ],
      nodes: {
        casual: {
          text: 'サーバールームは空調が効いていて少し涼しいんですよね。物理ラックと設定画面の両方を意識すると構成が頭に入りやすいです。',
          choices: [{ id: 'root', label: '別の話をする' }],
        },
        db_tip: {
          text: 'データ更新の前に対象件数とバックアップ時点を必ず確認しましょう。手順をメモしながら進めるとミスが減りますよ。',
          choices: [{ id: 'root', label: '最初の選択肢へ' }],
        },
        infra_tip: {
          text: '本番ラックや検証台を見る際は、リンクのUP/DOWNとインターフェースIPの対応をセットで確認するのが基本です。',
          choices: [{ id: 'root', label: '最初の選択肢へ' }],
        },
      },
    },
  },
});

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function validateNpcDialogueCatalog(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  if (raw.schemaVersion !== 1 || !raw.npcs || typeof raw.npcs !== 'object' || Array.isArray(raw.npcs)) return false;
  const entries = Object.entries(raw.npcs);
  if (!entries.length || entries.length > 24) return false;
  for (const [npcId, npc] of entries) {
    if (FORBIDDEN_KEYS.has(npcId) || !npc || typeof npc !== 'object' || Array.isArray(npc)) return false;
    if (typeof npc.name !== 'string' || !npc.name.trim()) return false;
    if (typeof npc.greetingNoTask !== 'string' && typeof npc.greeting !== 'string') return false;
    if (npc.choices && (!Array.isArray(npc.choices) || npc.choices.some(c => !c || typeof c.id !== 'string' || typeof c.label !== 'string'))) {
      return false;
    }
    if (npc.nodes && (typeof npc.nodes !== 'object' || Array.isArray(npc.nodes))) return false;
    for (const [nodeId, node] of Object.entries(npc.nodes || {})) {
      if (FORBIDDEN_KEYS.has(nodeId) || !node || typeof node !== 'object' || Array.isArray(node)) return false;
      if (typeof node.text !== 'string' && typeof node.textWithTask !== 'string' && typeof node.textNoTask !== 'string') return false;
      if (node.choices && (!Array.isArray(node.choices) || node.choices.some(c => !c || typeof c.id !== 'string' || typeof c.label !== 'string'))) {
        return false;
      }
    }
  }
  return true;
}

export async function loadNpcDialogueCatalog({ url = '/assets/ui/npc-dialogues.json', request = typeof fetch === 'function' ? fetch : null } = {}) {
  if (!request) return DEFAULT_NPC_DIALOGUES;
  try {
    const res = await request(url);
    if (!res?.ok) return DEFAULT_NPC_DIALOGUES;
    const text = await res.text();
    if (text.length > 200_000) return DEFAULT_NPC_DIALOGUES;
    const parsed = JSON.parse(text);
    return validateNpcDialogueCatalog(parsed) ? parsed : DEFAULT_NPC_DIALOGUES;
  } catch {
    return DEFAULT_NPC_DIALOGUES;
  }
}

export function resolveDialogueText(template = '', { taskTitle = '', phase = '' } = {}) {
  return String(template || '')
    .replaceAll('{taskTitle}', taskTitle || '現在の業務')
    .replaceAll('{phase}', phase || '研修');
}

// Task 4: 3Dオフィス内のホワイトボード図解・本棚リファレンスデータ
export const OFFICE_WHITEBOARD_TOPICS = Object.freeze([
  {
    id: 'workflow',
    label: '業務の流れ',
    heading: '基本の業務サイクル',
    nodes: ['1. 仕様確認', '2. 作業・設定', '3. 動作確認', '4. 提出・レビュー'],
    note: '要修正の指摘は何度でも直して再提出できます。まず必須要件から確実に満たしましょう。',
  },
  {
    id: 'troubleshoot',
    label: '障害切り分け (L1→L4)',
    heading: 'ネットワーク疎通の確認順序',
    nodes: ['L1: ケーブル・リンクUP', 'L2: MAC学習・VLAN', 'L3: IP・GW・経路', 'L4: ACL・往路/復路'],
    note: '下位層から順に確認すると原因を絞り込めます。ステートレスACLは復路ルールも確認します。',
  },
  {
    id: 'architecture',
    label: '社内3層構成',
    heading: 'Web / App / DB と境界FW',
    nodes: ['Client PC', 'L2/L3 Switch', 'FW / Router (ACL)', 'Web / DB Server'],
    note: 'DMZのWebサーバーと社内DBの通信は最小権限のポートのみ許可するのが原則です。',
  },
]);

export const OFFICE_TECH_SHELF_DOCS = Object.freeze([
  {
    id: 'net',
    category: 'ネットワーク',
    items: [
      { title: 'CIDR / サブネット', body: '/24=254台、/26=62台、/27=30台、/28=14台。ネットワークとブロードキャストの2個を除く。' },
      { title: 'デフォルトゲートウェイ', body: '別サブネット宛てパケットの最初の出口。PCと同一サブネット内のルーターIFを指定する。' },
      { title: 'ACLの順序と暗黙拒否', body: 'ルールは上から最初に一致した1件が適用され、一致しない通信は末尾の暗黙拒否で破棄される。' },
    ],
  },
  {
    id: 'cli',
    category: 'Linux / Git',
    items: [
      { title: 'pwd / ls / cat', body: '現在ディレクトリ確認、一覧表示、ファイル内容確認の基本コマンド。' },
      { title: 'git status / diff', body: '作業ツリーの変更ファイルと差分をコミット前に確認する。' },
      { title: 'git add / commit', body: '変更をステージングしてから意図が分かるメッセージで履歴に記録する。' },
    ],
  },
  {
    id: 'db',
    category: 'SQL / DB',
    items: [
      { title: 'SELECT と WHERE', body: '更新・削除前に同じWHERE条件でSELECTを実行し、対象行を事前確認する。' },
      { title: 'JOIN とインデックス', body: '結合キーと絞り込み列の型・インデックスを確認すると検索性能を保てる。' },
      { title: 'トランザクション', body: '複数更新はまとめて確定（COMMIT）し、異常時は取り消す（ROLLBACK）。' },
    ],
  },
]);
