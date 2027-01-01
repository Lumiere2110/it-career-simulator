// Task 4, 5 & Task 3（3Dオフィス改善）:
// 6施設・什器・AABB当たり判定・自由移動+固定視点補助・画面酔い対策（低モーション/感度/視野角）・描画負荷最適化（ダーティ描画）

export const OFFICE_FACILITIES = [
  { id: 'player_desk', name: 'プレイヤーの自席', x: -6.2, z: -3.0, w: 5.4, d: 5.0, color: '#d7e2ef', spawn: { x: -4.2, z: -3.0, yaw: 1.57 } },
  { id: 'mentor_desk', name: '上司の席', x: -6.2, z: 3.0, w: 5.4, d: 4.8, color: '#d5e3eb', spawn: { x: -4.1, z: 3.0, yaw: 1.57 } },
  { id: 'colleague_desks', name: '他の従業員の席', x: 0.0, z: -3.4, w: 6.4, d: 4.6, color: '#dce5ee', spawn: { x: 0.0, z: -1.4, yaw: 3.14 } },
  { id: 'training_room', name: '研修・会議スペース', x: 6.5, z: -3.2, w: 5.8, d: 5.0, color: '#dbe7df', spawn: { x: 4.3, z: -3.2, yaw: -1.57 } },
  { id: 'server_room', name: 'サーバールーム', x: 6.5, z: 3.4, w: 5.8, d: 5.2, color: '#cfd9e6', spawn: { x: 4.3, z: 3.4, yaw: -1.57 } },
  { id: 'lab_room', name: 'ネットワーク機器検証スペース', x: 0.0, z: 5.2, w: 6.8, d: 4.8, color: '#d8e1ed', spawn: { x: 0.0, z: 3.1, yaw: 0 } },
];

export const OFFICE_FURNITURE_AND_ACTORS = [
  // 自席: 机・椅子・PC・モニター・キーボード
  { id: 'player_desk_table', roomId: 'player_desk', kind: 'prop', solid: true, label: '自席デスク', x: -7.5, y: 0.42, z: -3.0, w: 1.2, h: 0.84, d: 2.1, color: '#cbb79d' },
  { id: 'player_chair', roomId: 'player_desk', kind: 'prop', solid: false, label: '椅子', x: -6.1, y: 0.45, z: -3.0, w: 0.65, h: 0.9, d: 0.65, color: '#334155' },
  { id: 'player_keyboard', roomId: 'player_desk', kind: 'prop', solid: false, label: 'キーボード', x: -7.1, y: 0.87, z: -3.0, w: 0.25, h: 0.05, d: 0.6, color: '#1e293b' },
  { id: 'player_pc', roomId: 'player_desk', kind: 'pc', solid: false, label: '自席PC（仮想デスクトップへ）', x: -7.7, y: 1.18, z: -3.0, w: 0.35, h: 0.62, d: 1.15, color: '#1f5fd6' },

  // 上司の席
  { id: 'mentor_desk_table', roomId: 'mentor_desk', kind: 'prop', solid: true, label: '上司デスク', x: -7.5, y: 0.42, z: 3.0, w: 1.2, h: 0.84, d: 2.0, color: '#cbb79d' },
  { id: 'npc_mentor', roomId: 'mentor_desk', kind: 'mentor', solid: true, label: '上司（佐藤）に相談・実演依頼', x: -7.3, y: 1.15, z: 3.0, w: 0.72, h: 1.65, d: 0.72, color: '#2b4c7e' },

  // 他の従業員の席
  { id: 'colleague_table', roomId: 'colleague_desks', kind: 'prop', solid: true, label: '同僚デスク', x: 0.0, y: 0.42, z: -4.4, w: 3.6, h: 0.84, d: 1.1, color: '#cbb79d' },
  { id: 'npc_colleague', roomId: 'colleague_desks', kind: 'colleague', solid: true, label: '同僚（PG/DB連携）', x: -0.9, y: 1.15, z: -4.3, w: 0.68, h: 1.6, d: 0.68, color: '#3b6e5c' },
  { id: 'colleague_pc', roomId: 'colleague_desks', kind: 'prop', solid: false, label: '同僚モニター', x: 0.9, y: 1.12, z: -4.5, w: 0.8, h: 0.52, d: 0.2, color: '#1e293b' },

  // 研修・会議スペース: ホワイトボード＆テーブル
  { id: 'meeting_table', roomId: 'training_room', kind: 'prop', solid: true, label: '研修テーブル', x: 6.0, y: 0.42, z: -3.2, w: 2.2, h: 0.8, d: 1.6, color: '#d6c6b0' },
  { id: 'training_whiteboard', roomId: 'training_room', kind: 'whiteboard', solid: true, label: 'ホワイトボード（共通研修 CT-05/07）', x: 8.6, y: 1.5, z: -3.2, w: 0.22, h: 1.55, d: 2.9, color: '#f8fafc' },

  // サーバールーム: サーバーラック
  { id: 'server_rack_a', roomId: 'server_room', kind: 'rack', solid: true, label: 'ラックA (FW/ルーター)', x: 8.4, y: 1.25, z: 2.0, w: 1.05, h: 2.35, d: 1.15, color: '#243040' },
  { id: 'server_rack_b', roomId: 'server_room', kind: 'rack', solid: true, label: 'ラックB (Web/DB)', x: 8.4, y: 1.25, z: 4.9, w: 1.05, h: 2.35, d: 1.15, color: '#2c3a4c' },

  // ネットワーク機器検証スペース
  { id: 'network_lab_bench', roomId: 'lab_room', kind: 'netlab', solid: true, label: 'ネットワーク機器検証台（構成編集・パケット可視化）', x: 0.0, y: 0.72, z: 6.6, w: 3.0, h: 1.15, d: 1.2, color: '#334155' },
];

export const OFFICE_BOUNDS = Object.freeze({ minX: -9.1, maxX: 9.1, minZ: -5.6, maxZ: 7.4 });

/**
 * 軸分離 AABB 当たり判定（什器・ラック・壁へのめり込みを防止しつつ滑らかにスライド移動する）
 */
export function resolveOfficeCollision(curX, curZ, targetX, targetZ, radius = 0.42) {
  const solids = OFFICE_FURNITURE_AND_ACTORS.filter(o => o.solid);
  const collides = (px, pz) => {
    if (px < OFFICE_BOUNDS.minX || px > OFFICE_BOUNDS.maxX || pz < OFFICE_BOUNDS.minZ || pz > OFFICE_BOUNDS.maxZ) {
      return true;
    }
    for (const o of solids) {
      const hx = o.w / 2 + radius;
      const hz = o.d / 2 + radius;
      if (Math.abs(px - o.x) < hx && Math.abs(pz - o.z) < hz) return true;
    }
    return false;
  };

  let x = curX;
  let z = curZ;
  let blocked = false;
  if (!collides(targetX, z)) x = targetX;
  else blocked = true;

  if (!collides(x, targetZ)) z = targetZ;
  else blocked = true;

  return { x, z, blocked };
}

export function createProductionOffice3D(canvas, { onRoomChange, onInteract, getStatus }) {
  const ctx = canvas.getContext('2d');
  const player = { x: -4.2, y: 1.65, z: -3.0, yaw: 1.57, pitch: -0.05, speed: 4.8 };
  const prefersReduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  const settings = {
    cameraMode: 'free', // 'free' (自由移動+視点操作) | 'fixed' (固定カメラ切替・酔い軽減)
    reducedMotion: Boolean(prefersReduced),
    lookSensitivity: 1.0, // 0.5..1.5
    fovScale: 0.85, // 0.72..0.98
  };

  const keys = new Set();
  let active = false;
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  let mouseX = 0;
  let mouseY = 0;
  let hovered = null;
  let projected = [];
  let lastRoomId = '';
  let dirty = true;
  let lastRenderTime = 0;
  let transition = null;
  const frameStats = { framesRendered: 0, idleSkips: 0, lastFrameMs: 0 };

  function markDirty() {
    dirty = true;
  }

  function project(wx, wy, wz, w, h) {
    const dx = wx - player.x;
    const dy = wy - player.y;
    const dz = wz - player.z;
    const cosY = Math.cos(-player.yaw);
    const sinY = Math.sin(-player.yaw);
    const rx = dx * cosY - dz * sinY;
    const rz = dx * sinY + dz * cosY;
    const cosP = Math.cos(-player.pitch);
    const sinP = Math.sin(-player.pitch);
    const ry = dy * cosP - rz * sinP;
    const fz = dy * sinP + rz * cosP;
    if (fz <= 0.25) return null;
    const fov = Math.min(w, h) * settings.fovScale;
    return { sx: w * 0.5 + (rx / fz) * fov, sy: h * 0.5 - (ry / fz) * fov, depth: fz };
  }

  function poly(pts, fill, stroke, lw = 1) {
    if (pts.some(p => !p)) return;
    ctx.beginPath();
    ctx.moveTo(pts[0].sx, pts[0].sy);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].sx, pts[i].sy);
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.strokeWidth = lw; ctx.lineWidth = lw; ctx.stroke(); }
  }

  function teleportToFacility(roomId) {
    const f = OFFICE_FACILITIES.find(r => r.id === roomId);
    if (!f) return;
    if (settings.reducedMotion || settings.cameraMode === 'fixed') {
      transition = null;
      player.x = f.spawn.x;
      player.z = f.spawn.z;
      player.yaw = f.spawn.yaw;
      player.pitch = -0.05;
    } else {
      transition = {
        startX: player.x,
        startZ: player.z,
        startYaw: player.yaw,
        targetX: f.spawn.x,
        targetZ: f.spawn.z,
        targetYaw: f.spawn.yaw,
        t: 0,
        duration: 0.24,
      };
    }
    markDirty();
    if (onRoomChange) onRoomChange(f);
  }

  function getCurrentFacility() {
    let best = OFFICE_FACILITIES[0];
    let minD = Infinity;
    for (const f of OFFICE_FACILITIES) {
      const d = Math.hypot(player.x - f.x, player.z - f.z);
      if (d < minD) { minD = d; best = f; }
    }
    return best;
  }

  function updateSettings(patch) {
    Object.assign(settings, patch);
    if (settings.cameraMode === 'fixed') {
      keys.clear();
      const cur = getCurrentFacility();
      player.x = cur.spawn.x;
      player.z = cur.spawn.z;
      player.yaw = cur.spawn.yaw;
      player.pitch = -0.05;
    }
    markDirty();
    return { ...settings };
  }

  function drawBox(obj, w, h, isHover, isObjective, status) {
    const hx = obj.w / 2;
    const hy = obj.h / 2;
    const hz = obj.d / 2;
    const corners = [
      [obj.x - hx, obj.y - hy, obj.z - hz], [obj.x + hx, obj.y - hy, obj.z - hz],
      [obj.x + hx, obj.y + hy, obj.z - hz], [obj.x - hx, obj.y + hy, obj.z - hz],
      [obj.x - hx, obj.y - hy, obj.z + hz], [obj.x + hx, obj.y - hy, obj.z + hz],
      [obj.x + hx, obj.y + hy, obj.z + hz], [obj.x - hx, obj.y + hy, obj.z + hz],
    ].map(([cx, cy, cz]) => project(cx, cy, cz, w, h));
    if (corners.filter(Boolean).length < 5) return null;

    const faces = [[0, 1, 2, 3], [4, 5, 6, 7], [0, 4, 7, 3], [1, 5, 6, 2], [3, 2, 6, 7]];
    const stroke = isHover ? '#1f5fd6' : isObjective ? '#d97706' : 'rgba(15,23,42,0.34)';
    const lw = isHover ? 2.8 : isObjective ? 2.1 : 1;

    faces
      .map(idx => {
        const pts = idx.map(i => corners[i]);
        if (pts.some(p => !p)) return null;
        return { pts, depth: pts.reduce((s, p) => s + p.depth, 0) / pts.length };
      })
      .filter(Boolean)
      .sort((a, b) => b.depth - a.depth)
      .forEach(f => poly(f.pts, obj.color, stroke, lw));

    const topPt = project(obj.x, obj.y + hy + 0.35, obj.z, w, h);
    const midPt = project(obj.x, obj.y, obj.z, w, h);
    if (obj.kind === 'rack' && midPt) {
      ctx.fillStyle = status.hasFault ? '#ef4444' : '#22c55e';
      ctx.beginPath();
      ctx.arc(midPt.sx - 6, midPt.sy - 8, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.arc(midPt.sx + 6, midPt.sy - 8, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    if ((obj.kind === 'mentor' || obj.kind === 'colleague') && topPt) {
      ctx.fillStyle = '#f2cfb4';
      ctx.beginPath();
      ctx.arc(topPt.sx, topPt.sy + 8, Math.max(7, Math.min(16, 85 / topPt.depth)), 0, Math.PI * 2);
      ctx.fill();
    }

    const valid = corners.filter(Boolean);
    return {
      obj,
      minX: Math.min(...valid.map(p => p.sx)),
      maxX: Math.max(...valid.map(p => p.sx)),
      minY: Math.min(...valid.map(p => p.sy)),
      maxY: Math.max(...valid.map(p => p.sy)),
      depth: valid.reduce((s, p) => s + p.depth, 0) / valid.length,
      labelPos: topPt || midPt,
    };
  }

  function renderFrame() {
    const t0 = performance.now();
    const w = canvas.width;
    const h = canvas.height;
    const status = getStatus ? getStatus() : { objectiveRoomId: 'player_desk', hasFault: false, summary: '' };

    const horizon = h * (0.5 + player.pitch * 0.85);
    ctx.fillStyle = '#e7eef6';
    ctx.fillRect(0, 0, w, Math.max(0, horizon));
    ctx.fillStyle = '#c1cddb';
    ctx.fillRect(0, Math.max(0, horizon), w, h - Math.max(0, horizon));

    for (const f of OFFICE_FACILITIES) {
      const hw = f.w / 2;
      const hd = f.d / 2;
      const pts = [
        project(f.x - hw, 0, f.z - hd, w, h),
        project(f.x + hw, 0, f.z - hd, w, h),
        project(f.x + hw, 0, f.z + hd, w, h),
        project(f.x - hw, 0, f.z + hd, w, h),
      ];
      const isObj = f.id === status.objectiveRoomId;
      poly(pts, f.color, isObj ? '#1f5fd6' : 'rgba(71,85,105,0.35)', isObj ? 2.5 : 1);
      const lp = project(f.x, 0.05, f.z, w, h);
      if (lp && lp.depth < 18) {
        ctx.fillStyle = isObj ? '#1f5fd6' : 'rgba(30,41,59,0.75)';
        ctx.font = '600 12px "Yu Gothic UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(f.name, lp.sx, lp.sy);
      }
    }

    const sorted = OFFICE_FURNITURE_AND_ACTORS
      .map(obj => ({ obj, dist: Math.hypot(obj.x - player.x, obj.z - player.z) }))
      .sort((a, b) => b.dist - a.dist);

    projected = [];
    for (const { obj } of sorted) {
      const interactable = obj.kind !== 'prop';
      const isHover = interactable && hovered?.id === obj.id;
      const isObj = interactable && obj.roomId === status.objectiveRoomId;
      const box = drawBox(obj, w, h, isHover, isObj, status);
      if (box && interactable) projected.push(box);
    }

    hovered = null;
    for (let i = projected.length - 1; i >= 0; i--) {
      const b = projected[i];
      if (mouseX >= b.minX - 10 && mouseX <= b.maxX + 10 && mouseY >= b.minY - 10 && mouseY <= b.maxY + 10) {
        hovered = b.obj;
        break;
      }
    }

    for (const b of projected) {
      if (!b.labelPos) continue;
      const isHover = hovered?.id === b.obj.id;
      const isObj = b.obj.roomId === status.objectiveRoomId;
      if (b.depth > 13.5 && !isHover && !isObj) continue;
      const text = isHover ? `▶ ${b.obj.label} [クリック / F]` : isObj ? `★ ${b.obj.label}` : b.obj.label;
      ctx.font = `${isHover || isObj ? '700' : '600'} 12px "Yu Gothic UI", sans-serif`;
      const tw = ctx.measureText(text).width + 16;
      const lx = Math.max(tw / 2 + 8, Math.min(w - tw / 2 - 8, b.labelPos.sx));
      const ly = Math.max(30, Math.min(h - 14, b.labelPos.sy));
      ctx.fillStyle = isHover ? 'rgba(31,95,214,0.96)' : isObj ? 'rgba(180,83,9,0.92)' : 'rgba(15,23,42,0.82)';
      ctx.beginPath();
      ctx.roundRect(lx - tw / 2, ly - 24, tw, 22, 5);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.fillText(text, lx, ly - 9);
    }

    // 画面酔い対策: 視線安定用の控えめな中心ドット
    if (settings.cameraMode === 'free') {
      ctx.fillStyle = 'rgba(15,23,42,0.35)';
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    canvas.style.cursor = hovered ? 'pointer' : dragging ? 'grabbing' : settings.cameraMode === 'fixed' ? 'default' : 'grab';
    frameStats.framesRendered += 1;
    frameStats.lastFrameMs = +(performance.now() - t0).toFixed(2);
    lastRenderTime = performance.now();
    dirty = false;
  }

  function stepMovement(dt) {
    if (!active) return false;
    let moved = false;

    if (transition) {
      transition.t = Math.min(1, transition.t + dt / transition.duration);
      const ease = 1 - (1 - transition.t) ** 2;
      player.x = transition.startX + (transition.targetX - transition.startX) * ease;
      player.z = transition.startZ + (transition.targetZ - transition.startZ) * ease;
      player.yaw = transition.startYaw + (transition.targetYaw - transition.startYaw) * ease;
      player.pitch = -0.05;
      if (transition.t >= 1) transition = null;
      return true;
    }

    if (settings.cameraMode === 'fixed') return false;

    const turnRate = 1.75 * settings.lookSensitivity;
    if (keys.has('KeyQ')) { player.yaw -= turnRate * dt; moved = true; }
    if (keys.has('KeyE')) { player.yaw += turnRate * dt; moved = true; }

    let fwd = 0;
    let strafe = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) fwd += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) fwd -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) strafe += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) strafe -= 1;
    if (fwd || strafe) {
      const len = Math.hypot(fwd, strafe);
      fwd /= len; strafe /= len;
      const sinY = Math.sin(player.yaw);
      const cosY = Math.cos(player.yaw);
      const nextX = player.x + (sinY * fwd + cosY * strafe) * player.speed * dt;
      const nextZ = player.z + (cosY * fwd - sinY * strafe) * player.speed * dt;
      const resolved = resolveOfficeCollision(player.x, player.z, nextX, nextZ);
      if (resolved.x !== player.x || resolved.z !== player.z) {
        player.x = resolved.x;
        player.z = resolved.z;
        moved = true;
      }
    }
    return moved;
  }

  canvas.addEventListener('mousedown', e => {
    if (!active || settings.cameraMode === 'fixed') return;
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
  });
  window.addEventListener('mouseup', () => { dragging = false; });
  canvas.addEventListener('mousemove', e => {
    const r = canvas.getBoundingClientRect();
    mouseX = (e.clientX - r.left) * (canvas.width / r.width);
    mouseY = (e.clientY - r.top) * (canvas.height / r.height);
    if (dragging && active && settings.cameraMode === 'free') {
      const sens = settings.lookSensitivity;
      player.yaw += (e.clientX - lastX) * 0.0045 * sens;
      player.pitch = Math.max(-0.36, Math.min(0.28, player.pitch - (e.clientY - lastY) * 0.0036 * sens));
      lastX = e.clientX;
      lastY = e.clientY;
    }
    markDirty();
  });
  canvas.addEventListener('click', () => {
    if (active && hovered && onInteract) onInteract(hovered);
  });
  window.addEventListener('keydown', e => {
    if (!active || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    keys.add(e.code);
    if (e.code === 'KeyF') {
      e.preventDefault();
      if (hovered && onInteract) onInteract(hovered);
      else {
        let best = null; let minD = 4.0;
        for (const o of OFFICE_FURNITURE_AND_ACTORS) {
          if (o.kind === 'prop') continue;
          const d = Math.hypot(o.x - player.x, o.z - player.z);
          if (d < minD) { minD = d; best = o; }
        }
        if (best && onInteract) onInteract(best);
      }
    }
  });
  window.addEventListener('keyup', e => keys.delete(e.code));

  function resize() {
    const rect = canvas.parentElement?.getBoundingClientRect();
    if (!rect) return;
    // 描画負荷最適化: 横幅上限1440pxで過度なピクセルフィルを防止
    canvas.width = Math.max(480, Math.min(1440, Math.floor(rect.width)));
    canvas.height = Math.max(300, Math.min(900, Math.floor(rect.height)));
    markDirty();
  }
  window.addEventListener('resize', resize);
  resize();

  let prev = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, (now - prev) / 1000);
    prev = now;
    if (active) {
      const moved = stepMovement(dt);
      const periodicRefresh = now - lastRenderTime >= 450;
      if (moved || dirty || periodicRefresh) {
        renderFrame();
      } else {
        frameStats.idleSkips += 1;
      }
      const cur = getCurrentFacility();
      if (cur.id !== lastRoomId) {
        lastRoomId = cur.id;
        if (onRoomChange) onRoomChange(cur);
      }
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  return {
    setActive: v => { active = v; if (!v) keys.clear(); if (v) { resize(); markDirty(); } },
    teleportToFacility,
    getCurrentFacility,
    updateSettings,
    getSettings: () => ({ ...settings }),
    getPlayerPose: () => ({ x: player.x, z: player.z, yaw: player.yaw, pitch: player.pitch }),
    getFrameStats: () => ({ ...frameStats }),
    resize,
  };
}
