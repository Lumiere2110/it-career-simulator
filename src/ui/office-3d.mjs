// Phase 1〜11 全面刷新: WebGL2 (Three.js) 一人称3Dオフィスエンジン
// Pointer Lock FPS視点・WASD加速減速/Shift速歩き/壁スライド当たり判定・Raycaster視線遮蔽判定・
// PBR建築＆IT設備・アニメーションNPC・開閉ドア・Web Audio環境音＆足音・グラフィック設定永続化・60FPS最適化
// ※ 既存エクスポート (OFFICE_FACILITIES, OFFICE_FURNITURE_AND_ACTORS, OFFICE_BOUNDS, resolveOfficeCollision, createProductionOffice3D) と100%後方互換

import * as THREE from './vendor/three.module.min.mjs';
import {
  DEFAULT_KEY_BINDINGS,
  DEFAULT_OFFICE_SETTINGS,
  getFacilityAtPosition,
  keyCodeToShortLabel,
  loadSavedOfficeSettings,
  OFFICE_BOUNDS,
  OFFICE_DOORS,
  OFFICE_FACILITIES,
  OFFICE_FURNITURE_AND_ACTORS,
  PLAYER_CONFIG,
  QUALITY_PRESETS,
  resolveOfficeCollision,
  saveOfficeSettings,
  UNSTUCK_SPAWN,
} from './office3d/config.mjs';
import { createOfficeTextures } from './office3d/textures.mjs';
import { buildOfficeEnvironment } from './office3d/models.mjs';
import { createOfficeNpcs } from './office3d/npc.mjs';
import { createOfficeAudio } from './office3d/audio.mjs';
import { createOfficeSettingsModal } from './office3d/settings-ui.mjs';

export {
  DEFAULT_KEY_BINDINGS,
  DEFAULT_OFFICE_SETTINGS,
  OFFICE_BOUNDS,
  OFFICE_DOORS,
  OFFICE_FACILITIES,
  OFFICE_FURNITURE_AND_ACTORS,
  PLAYER_CONFIG,
  QUALITY_PRESETS,
  resolveOfficeCollision,
  UNSTUCK_SPAWN,
};

export function createProductionOffice3D(canvas, { onRoomChange, onInteract, getStatus, onSettingsChange, canPrepareShaders } = {}) {
  const initStart = performance.now();
  let settings = loadSavedOfficeSettings();
  const context = canvas.getContext('webgl2', {
    antialias: settings.antialias,
    powerPreference: 'high-performance',
    alpha: true,
  });
  if (!context) return null;

  let renderer = null;
  let gpuInfo = { vendor: 'unknown', renderer: 'unknown' };
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      context,
      antialias: settings.antialias,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = settings.shadowQuality !== 'off';
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const gl = renderer.getContext();
    const dbg = gl?.getExtension?.('WEBGL_debug_renderer_info');
    if (dbg) {
      gpuInfo = {
        vendor: gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) || 'unknown',
        renderer: gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || 'unknown',
      };
    } else if (gl) {
      gpuInfo = {
        vendor: gl.getParameter(gl.VENDOR) || 'unknown',
        renderer: gl.getParameter(gl.RENDERER) || 'unknown',
      };
    }
  } catch {
    renderer?.dispose();
    return null;
  }

  const audio = createOfficeAudio({ volume: settings.volume, muted: settings.muted });
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xdbe7f3);
  scene.fog = new THREE.Fog(0xdbe7f3, settings.drawDistance * 0.58, settings.drawDistance);

  const camera = new THREE.PerspectiveCamera(settings.fov, 16 / 9, 0.1, settings.drawDistance);
  camera.rotation.order = 'YXZ';

  let textures = null;
  let env = null;
  let npcSystem = null;
  if (renderer) {
    textures = createOfficeTextures();
    env = buildOfficeEnvironment(scene, textures);
    npcSystem = createOfficeNpcs(scene, env.interactables);
    env.applyShadowQuality(settings.shadowQuality);
  }

  // --- プレイヤー状態・物理移動・カメラ遷移 ---
  const initFac = OFFICE_FACILITIES[0];
  const player = {
    x: initFac.spawn.x,
    y: PLAYER_CONFIG.eyeHeight,
    z: initFac.spawn.z,
    yaw: initFac.spawn.yaw,
    pitch: initFac.spawn.pitch ?? -0.06,
    vx: 0,
    vz: 0,
    bobPhase: 0,
    stepDistance: 0,
  };

  const keys = new Set();
  let active = false;
  let waitingForFirstPaint = true;
  let pointerLocked = false;
  let dragLooking = false;
  let lastMouseX = 0;
  let lastMouseY = 0;
  let lastRoomId = '';
  let aimedTarget = null;
  let talkingNpcId = null;
  let pcTransition = null; // PC操作開始時の自然なカメラ遷移
  let teleportTransition = null;
  let rafId = 0;
  let disposed = false;

  const raycaster = new THREE.Raycaster();
  const centerNdc = new THREE.Vector2(0, 0);
  const aimTargets = [...env.occluders, ...env.interactables];
  const aimHits = [];

  // パフォーマンス計測（Phase 11 / 12 報告用）
  const frameStats = {
    backend: 'webgl2',
    gpu: gpuInfo,
    framesRendered: 0,
    idleSkips: 0,
    lastFrameMs: 0,
    avgFrameMs: 0,
    fps: 0,
    drawCalls: 0,
    triangles: 0,
  };
  let fpsWindowCount = 0;
  let fpsWindowStart = performance.now();
  let lastFramePresented = 0;

  // --- Phase 4: 一人称HUD（中央照準・視線対象プロンプト・Pointer Lock案内・設定モーダル） ---
  const stageEl = canvas.parentElement;
  let crosshairEl = null;
  let promptEl = null;
  let lockHintEl = null;
  let settingsModal = null;

  if (stageEl && typeof document !== 'undefined') {
    crosshairEl = document.createElement('div');
    crosshairEl.className = 'fps-crosshair';
    crosshairEl.setAttribute('aria-hidden', 'true');
    stageEl.appendChild(crosshairEl);

    promptEl = document.createElement('div');
    promptEl.className = 'fps-interact-prompt hidden';
    promptEl.setAttribute('role', 'status');
    promptEl.setAttribute('aria-live', 'polite');
    stageEl.appendChild(promptEl);

    lockHintEl = document.createElement('div');
    lockHintEl.className = 'fps-lock-banner';
    lockHintEl.textContent = '画面をクリックして一人称視点（マウス見回し）を開始 | Escで解除 | ⚙設定で感度・画質変更';
    stageEl.appendChild(lockHintEl);

    settingsModal = createOfficeSettingsModal({
      hostEl: stageEl,
      getSettings: () => ({ ...settings }),
      onApply: patch => updateSettings(patch),
      onUnstuck: () => recoverToSafeSpawn(),
      onClose: () => {},
    });
  }

  function clearInputs() {
    keys.clear();
    player.vx = 0;
    player.vz = 0;
    dragLooking = false;
  }

  function exitPointerLockSafe() {
    try {
      if (typeof document !== 'undefined' && document.pointerLockElement === canvas) {
        document.exitPointerLock?.();
      }
    } catch {
      // ignore
    }
    pointerLocked = false;
    updateLockBanner();
  }

  function updateLockBanner() {
    if (!lockHintEl) return;
    if (frameStats.framesRendered === 0) {
      lockHintEl.textContent = '3Dオフィスを準備中。PC画面は先に開けます。';
      return;
    }
    if (settings.cameraMode === 'fixed') {
      lockHintEl.textContent = '固定視点モード（補助）— 下の施設ボタンで移動 / 対象をクリックまたは E キーで操作';
      lockHintEl.classList.remove('locked');
    } else if (pointerLocked) {
      const kE = keyCodeToShortLabel(settings.keyBindings.interact);
      const kR = keyCodeToShortLabel(settings.keyBindings.unstuck);
      lockHintEl.textContent = `一人称操作中 — WASD移動 / Shift速歩き / ${kE}操作 / ${kR}復帰 / Escカーソル解除`;
      lockHintEl.classList.add('locked');
    } else {
      lockHintEl.textContent = '画面をクリックしてマウス視点操作を開始（ドラッグ不要）| Escで解除 | Rで位置復帰';
      lockHintEl.classList.remove('locked');
    }
  }

  function syncCameraPose() {
    const bobOffset = !settings.reducedMotion && settings.cameraMode === 'free'
      ? Math.sin(player.bobPhase) * 0.028
      : 0;
    camera.position.set(player.x, player.y + bobOffset, player.z);
    camera.rotation.set(player.pitch, player.yaw, 0, 'YXZ');
  }

  function recoverToSafeSpawn() {
    teleportTransition = null;
    pcTransition = null;
    player.x = UNSTUCK_SPAWN.x;
    player.z = UNSTUCK_SPAWN.z;
    player.yaw = UNSTUCK_SPAWN.yaw;
    player.pitch = UNSTUCK_SPAWN.pitch;
    player.vx = 0;
    player.vz = 0;
    syncCameraPose();
    const fac = getFacilityAtPosition(player.x, player.z);
    lastRoomId = fac.id;
    onRoomChange?.(fac);
  }

  function teleportToFacility(roomId) {
    const f = OFFICE_FACILITIES.find(r => r.id === roomId);
    if (!f) return;
    pcTransition = null;
    player.vx = 0;
    player.vz = 0;
    if (settings.reducedMotion || settings.cameraMode === 'fixed' || !active) {
      teleportTransition = null;
      player.x = f.spawn.x;
      player.z = f.spawn.z;
      player.yaw = f.spawn.yaw;
      player.pitch = f.spawn.pitch ?? -0.05;
      syncCameraPose();
    } else {
      teleportTransition = {
        sx: player.x, sz: player.z, syaw: player.yaw, spitch: player.pitch,
        tx: f.spawn.x, tz: f.spawn.z, tyaw: f.spawn.yaw, tpitch: f.spawn.pitch ?? -0.05,
        t: 0, dur: 0.25,
      };
    }
    lastRoomId = f.id;
    onRoomChange?.(f);
  }

  function getCurrentFacility() {
    return getFacilityAtPosition(player.x, player.z);
  }

  function applySettingsLive() {
    camera.fov = settings.fov;
    camera.far = settings.drawDistance;
    camera.updateProjectionMatrix();
    if (scene.fog) {
      scene.fog.near = settings.drawDistance * 0.58;
      scene.fog.far = settings.drawDistance;
    }
    if (renderer) {
      renderer.shadowMap.enabled = settings.shadowQuality !== 'off';
      env?.applyShadowQuality(settings.shadowQuality);
      resize();
    }
    audio.setVolume(settings.volume, settings.muted);
    if (settings.cameraMode === 'fixed') {
      exitPointerLockSafe();
      clearInputs();
      const cur = getCurrentFacility();
      player.x = cur.spawn.x;
      player.z = cur.spawn.z;
      player.yaw = cur.spawn.yaw;
      player.pitch = cur.spawn.pitch ?? -0.05;
      syncCameraPose();
    }
    updateLockBanner();
  }

  function updateSettings(patch) {
    settings = saveOfficeSettings({ ...settings, ...patch });
    onSettingsChange?.(settings);
    applySettingsLive();
    return { ...settings };
  }

  // --- Phase 4: 距離＆視線（壁遮蔽チェック付き）Raycaster インタラクション判定 ---
  function updateAimedTarget() {
    if (!env || !renderer || pcTransition) {
      aimedTarget = null;
      renderInteractPrompt(null);
      return null;
    }
    raycaster.setFromCamera(centerNdc, camera);
    raycaster.far = PLAYER_CONFIG.interactDistance;

    // 閉じたドアのリーフ＋壁を遮蔽物に含め、壁越しの誤操作を完全防止
    aimHits.length = 0;
    raycaster.intersectObjects(aimTargets, false, aimHits);
    let found = null;
    if (aimHits.length > 0) {
      const first = aimHits[0];
      const meta = first.object.userData?.interactMeta;
      if (meta) {
        const limit = meta.kind === 'door' ? PLAYER_CONFIG.doorInteractDistance : PLAYER_CONFIG.interactDistance;
        if (first.distance <= limit) {
          found = { ...meta, distance: first.distance };
        }
      }
    }
    aimedTarget = found;
    renderInteractPrompt(found);
    return found;
  }

  function renderInteractPrompt(target) {
    if (crosshairEl) crosshairEl.classList.toggle('active', Boolean(target));
    if (!promptEl) return;
    if (!target || !active || settingsModal?.isOpen()) {
      promptEl.classList.add('hidden');
      return;
    }
    const keyLbl = keyCodeToShortLabel(settings.keyBindings.interact);
    let actionText = target.promptAction || target.label;
    if (target.kind === 'door' && env?.doors.has(target.doorId)) {
      const isOpen = env.doors.get(target.doorId).isOpen;
      actionText = isOpen ? `${target.label}を閉める` : `${target.label}を開ける`;
    }
    const text = `${keyLbl}：${actionText}`;
    if (promptEl.textContent !== text) promptEl.textContent = text;
    promptEl.classList.remove('hidden');
  }

  function triggerInteraction(target) {
    if (!target) return false;
    audio.unlock();
    if (target.kind === 'door') {
      const opened = env?.toggleDoor(target.doorId);
      audio.playDoor(Boolean(opened));
      updateAimedTarget();
      return true;
    }
    audio.playMouseClick();
    if (target.kind === 'mentor' || target.kind === 'colleague') {
      talkingNpcId = target.id;
    }
    if (target.kind === 'pc') {
      exitPointerLockSafe();
      clearInputs();
      const pcCam = OFFICE_FACILITIES[0].pcCameraTarget;
      if (settings.reducedMotion || !pcCam) {
        onInteract?.(target);
      } else {
        // PC画面へ自然にズームインしてから仮想デスクトップへ遷移
        pcTransition = {
          sx: player.x, sy: player.y, sz: player.z, syaw: player.yaw, spitch: player.pitch,
          tx: pcCam.x, ty: pcCam.y, tz: pcCam.z, tyaw: pcCam.yaw, tpitch: pcCam.pitch,
          t: 0, dur: 0.32,
          onDone: () => onInteract?.(target),
        };
      }
      return true;
    }
    exitPointerLockSafe();
    clearInputs();
    onInteract?.(target);
    return true;
  }

  // --- Phase 2 & 3: 一人称移動（カメラ基準・斜め正規化・加減速・Shift速歩き・サブステップ当たり判定） ---
  function stepMovement(dt) {
    if (!active || settingsModal?.isOpen()) return;

    if (pcTransition) {
      pcTransition.t = Math.min(1, pcTransition.t + dt / pcTransition.dur);
      const e = 1 - (1 - pcTransition.t) ** 3;
      camera.position.set(
        pcTransition.sx + (pcTransition.tx - pcTransition.sx) * e,
        pcTransition.sy + (pcTransition.ty - pcTransition.sy) * e,
        pcTransition.sz + (pcTransition.tz - pcTransition.sz) * e,
      );
      camera.rotation.set(
        pcTransition.spitch + (pcTransition.tpitch - pcTransition.spitch) * e,
        pcTransition.syaw + (pcTransition.tyaw - pcTransition.syaw) * e,
        0,
        'YXZ',
      );
      if (pcTransition.t >= 1) {
        const done = pcTransition.onDone;
        pcTransition = null;
        // デスクトップ終了後に元のデスク前へ自然復帰できるよう player 座標は維持
        done?.();
      }
      return;
    }

    if (teleportTransition) {
      teleportTransition.t = Math.min(1, teleportTransition.t + dt / teleportTransition.dur);
      const e = 1 - (1 - teleportTransition.t) ** 2;
      player.x = teleportTransition.sx + (teleportTransition.tx - teleportTransition.sx) * e;
      player.z = teleportTransition.sz + (teleportTransition.tz - teleportTransition.sz) * e;
      player.yaw = teleportTransition.syaw + (teleportTransition.tyaw - teleportTransition.syaw) * e;
      player.pitch = teleportTransition.spitch + (teleportTransition.tpitch - teleportTransition.spitch) * e;
      if (teleportTransition.t >= 1) teleportTransition = null;
      syncCameraPose();
      return;
    }

    if (settings.cameraMode === 'fixed') {
      syncCameraPose();
      return;
    }

    const kb = settings.keyBindings;
    // キーボード補助回転（Q / E: ただし E が interact 割り当てでない場合のみ E 回転、Q は常に左回転補助）
    const turnRate = 1.9 * settings.mouseSensitivity;
    if (keys.has('KeyQ')) player.yaw += turnRate * dt;
    if (keys.has('BracketRight')) player.yaw -= turnRate * dt;

    let fwd = 0;
    let right = 0;
    if (keys.has(kb.forward) || keys.has('ArrowUp')) fwd += 1;
    if (keys.has(kb.backward) || keys.has('ArrowDown')) fwd -= 1;
    if (keys.has(kb.right) || keys.has('ArrowRight')) right += 1;
    if (keys.has(kb.left) || keys.has('ArrowLeft')) right -= 1;

    const isSprint = keys.has(kb.sprint) || keys.has('ShiftRight');
    const maxSpeed = isSprint ? PLAYER_CONFIG.sprintSpeed : PLAYER_CONFIG.walkSpeed;

    let wishX = 0;
    let wishZ = 0;
    if (fwd !== 0 || right !== 0) {
      // 斜め移動時の速度補正（ベクトル正規化）
      const len = Math.hypot(fwd, right);
      fwd /= len;
      right /= len;
      // カメラ方向基準（Three.js YXZ: forward = (-sin yaw, -cos yaw), right = (cos yaw, -sin yaw)）
      const sinY = Math.sin(player.yaw);
      const cosY = Math.cos(player.yaw);
      wishX = (-sinY * fwd + cosY * right) * maxSpeed;
      wishZ = (-cosY * fwd - sinY * right) * maxSpeed;
    }

    // 自然な加速・減速（フレームレート非依存の指数ダンピング）
    const rate = (fwd !== 0 || right !== 0) ? PLAYER_CONFIG.accel : PLAYER_CONFIG.decel;
    const blend = 1 - Math.exp(-rate * dt);
    player.vx += (wishX - player.vx) * blend;
    player.vz += (wishZ - player.vz) * blend;

    const speedNow = Math.hypot(player.vx, player.vz);
    if (speedNow < 0.015) {
      player.vx = 0;
      player.vz = 0;
    } else {
      const nextX = player.x + player.vx * dt;
      const nextZ = player.z + player.vz * dt;
      const openDoors = env ? env.getOpenDoorIds() : null;
      const resolved = resolveOfficeCollision(player.x, player.z, nextX, nextZ, PLAYER_CONFIG.radius, openDoors);
      const movedDist = Math.hypot(resolved.x - player.x, resolved.z - player.z);
      player.x = resolved.x;
      player.z = resolved.z;

      if (movedDist > 0.001) {
        player.bobPhase += movedDist * (isSprint ? 3.2 : 2.8);
        player.stepDistance += movedDist;
        const strideLen = isSprint ? 1.55 : 1.25;
        if (player.stepDistance >= strideLen) {
          player.stepDistance = 0;
          const fac = getFacilityAtPosition(player.x, player.z);
          audio.playFootstep(fac.id === 'server_room' || fac.id === 'lab_room', isSprint);
        }
      }
    }

    syncCameraPose();
  }

  // --- 入力イベント（Pointer Lock・マウス移動・ドラッグフォールバック・フォーカス喪失リセット） ---
  const onPointerLockChange = () => {
    pointerLocked = typeof document !== 'undefined' && document.pointerLockElement === canvas;
    if (!pointerLocked) clearInputs();
    updateLockBanner();
  };

  const onCanvasMouseDown = e => {
    if (e.button !== 0 || !active || settingsModal?.isOpen()) return;
    audio.unlock();
    if (settings.cameraMode === 'fixed') {
      if (aimedTarget) triggerInteraction(aimedTarget);
      return;
    }
    if (pointerLocked) {
      // Pointer Lock 中の左クリックでも照準対象を操作可能
      if (aimedTarget) triggerInteraction(aimedTarget);
      return;
    }
    // クリックで自然な Pointer Lock を要求（未対応ブラウザー時はドラッグ見回しフォールバック）
    if (typeof canvas.requestPointerLock === 'function') {
      try {
        const res = canvas.requestPointerLock();
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch {
        // fallback below
      }
    }
    dragLooking = true;
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
  };

  const onWindowMouseUp = () => { dragLooking = false; };

  const onWindowMouseMove = e => {
    if (!active || settings.cameraMode === 'fixed' || settingsModal?.isOpen() || pcTransition) return;
    const sens = 0.0022 * settings.mouseSensitivity;
    if (pointerLocked) {
      // マウススパイク防止クランプ
      const mx = Math.max(-180, Math.min(180, e.movementX || 0));
      const my = Math.max(-180, Math.min(180, e.movementY || 0));
      player.yaw -= mx * sens;
      player.pitch = Math.max(PLAYER_CONFIG.minPitch, Math.min(PLAYER_CONFIG.maxPitch, player.pitch - my * sens));
      syncCameraPose();
    } else if (dragLooking) {
      const dx = e.clientX - lastMouseX;
      const dy = e.clientY - lastMouseY;
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
      player.yaw -= dx * sens * 1.4;
      player.pitch = Math.max(PLAYER_CONFIG.minPitch, Math.min(PLAYER_CONFIG.maxPitch, player.pitch - dy * sens * 1.4));
      syncCameraPose();
    }
  };

  const onWindowKeyDown = e => {
    if (!active || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target?.tagName)) return;
    if (settingsModal?.isOpen()) {
      if (e.code === 'Escape') settingsModal.hide();
      return;
    }

    audio.unlock();
    const kb = settings.keyBindings;
    if (e.code === kb.interact || e.code === 'KeyF') {
      e.preventDefault();
      if (aimedTarget) triggerInteraction(aimedTarget);
      return;
    }
    if (e.code === kb.unstuck) {
      e.preventDefault();
      recoverToSafeSpawn();
      return;
    }
    if (e.code === 'Escape' && pointerLocked) {
      exitPointerLockSafe();
      return;
    }
    keys.add(e.code);
  };

  const onWindowKeyUp = e => {
    keys.delete(e.code);
  };

  const onBlurOrHidden = () => {
    clearInputs();
    if (document.hidden) {
      exitPointerLockSafe();
      audio.setActive(false);
    }
  };

  document.addEventListener('pointerlockchange', onPointerLockChange);
  canvas.addEventListener('mousedown', onCanvasMouseDown);
  window.addEventListener('mouseup', onWindowMouseUp);
  window.addEventListener('mousemove', onWindowMouseMove);
  window.addEventListener('keydown', onWindowKeyDown);
  window.addEventListener('keyup', onWindowKeyUp);
  window.addEventListener('blur', onBlurOrHidden);
  document.addEventListener('visibilitychange', onBlurOrHidden);

  function resize() {
    if (!renderer) return;
    const rect = canvas.parentElement?.getBoundingClientRect();
    if (!rect || rect.width < 10 || rect.height < 10) return;
    const cssW = Math.max(320, Math.floor(rect.width));
    const cssH = Math.max(220, Math.floor(rect.height));
    const dpr = Math.min(2, window.devicePixelRatio || 1) * settings.resolutionScale;
    renderer.setPixelRatio(dpr);
    renderer.setSize(cssW, cssH, false);
    camera.aspect = cssW / cssH;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);

  // 初期姿勢＆サイズ設定
  syncCameraPose();
  resize();
  updateLockBanner();
  performance.measure('office-setup', { start: initStart, end: performance.now() });

  // Start shader work during a title-screen idle period. The office never
  // waits for the promise, and the normal renderer still handles first use.
  async function prepareShaders() {
    if (disposed || active || !canPrepareShaders() || document.hidden || context.isContextLost()) return;
    const start = performance.now();
    performance.mark('office-shader-prep-start');
    try {
      await renderer.compileAsync(scene, camera);
      if (!disposed) performance.measure('office-shader-prep', { start, end: performance.now() });
    } catch {
      // Fall back to normal compilation on draw if preparation fails.
    }
  }
  if (canPrepareShaders && context.getExtension('KHR_parallel_shader_compile')) {
    performance.mark('office-parallel-shader-extension');
  }
  const preparationIdle = canPrepareShaders ? window.requestIdleCallback?.(prepareShaders) : undefined;


  function renderFirstFrame() {
    const start = performance.now();
    let inShadowPass = false;
    let shadowMs = 0;
    let colorSubmitMs = 0;
    const shadowRender = renderer.shadowMap.render;
    const submit = renderer.renderBufferDirect;
    renderer.shadowMap.render = function (...args) {
      const shadowStart = performance.now();
      inShadowPass = true;
      try {
        return shadowRender.apply(this, args);
      } finally {
        shadowMs += performance.now() - shadowStart;
        inShadowPass = false;
      }
    };
    renderer.renderBufferDirect = function (...args) {
      if (inShadowPass) return submit.apply(this, args);
      const submitStart = performance.now();
      try {
        return submit.apply(this, args);
      } finally {
        colorSubmitMs += performance.now() - submitStart;
      }
    };
    try {
      renderer.render(scene, camera);
    } finally {
      renderer.shadowMap.render = shadowRender;
      renderer.renderBufferDirect = submit;
    }
    performance.measure('office-first-render', { start, end: performance.now() });
    // Wall-clock time on the JS thread. These measurements do not wait for the GPU.
    performance.measure('office-first-shadow', { start, duration: shadowMs });
    performance.measure('office-first-color-submit', { start, duration: colorSubmitMs });
  }

  let prevNow = performance.now();
  function loop(now) {
    if (disposed) return;
    rafId = requestAnimationFrame(loop);
    if (!active || !renderer) return;
    // Give the office controls one paint before the cold WebGL draw.
    if (waitingForFirstPaint) {
      waitingForFirstPaint = false;
      prevNow = now;
      return;
    }

    // フレームレート上限（30 / 60 / 無制限）
    if (settings.maxFps > 0) {
      const minInterval = 1000 / settings.maxFps - 1.5;
      if (now - lastFramePresented < minInterval) {
        frameStats.idleSkips += 1;
        return;
      }
    }
    lastFramePresented = now;

    const dt = Math.min(0.05, Math.max(0.001, (now - prevNow) / 1000));
    prevNow = now;
    const elapsed = now * 0.001;
    const t0 = performance.now();

    const status = getStatus ? getStatus() : { objectiveRoomId: 'player_desk', hasFault: false, summary: '' };
    stepMovement(dt);
    env?.update(dt, elapsed, status);
    npcSystem?.update(dt, elapsed, player, status, talkingNpcId);
    updateAimedTarget();
    audio.updateSpatial(player.x, player.z);

    if (frameStats.framesRendered === 0) renderFirstFrame();
    else renderer.render(scene, camera);

    const frameMs = performance.now() - t0;
    frameStats.framesRendered += 1;
    if (frameStats.framesRendered === 1) updateLockBanner();
    frameStats.lastFrameMs = +frameMs.toFixed(2);
    frameStats.avgFrameMs = frameStats.framesRendered === 1
      ? frameStats.lastFrameMs
      : +(frameStats.avgFrameMs * 0.92 + frameMs * 0.08).toFixed(2);
    frameStats.drawCalls = renderer.info?.render?.calls ?? 0;
    frameStats.triangles = renderer.info?.render?.triangles ?? 0;

    fpsWindowCount += 1;
    if (now - fpsWindowStart >= 500) {
      frameStats.fps = Math.round((fpsWindowCount * 1000) / (now - fpsWindowStart));
      fpsWindowCount = 0;
      fpsWindowStart = now;
    }

    const cur = getCurrentFacility();
    if (cur.id !== lastRoomId) {
      lastRoomId = cur.id;
      onRoomChange?.(cur);
    }
  }
  rafId = requestAnimationFrame(loop);

  function setActive(v) {
    active = Boolean(v);
    if (!active) {
      clearInputs();
      exitPointerLockSafe();
      settingsModal?.hide();
      audio.setActive(false);
      renderInteractPrompt(null);
    } else {
      talkingNpcId = null;
      pcTransition = null;
      syncCameraPose();
      resize();
      prevNow = performance.now();
      audio.setActive(true);
      updateLockBanner();
    }
  }

  function dispose() {
    disposed = true;
    cancelAnimationFrame(rafId);
    if (preparationIdle !== undefined) window.cancelIdleCallback(preparationIdle);
    exitPointerLockSafe();
    document.removeEventListener('pointerlockchange', onPointerLockChange);
    canvas.removeEventListener('mousedown', onCanvasMouseDown);
    window.removeEventListener('mouseup', onWindowMouseUp);
    window.removeEventListener('mousemove', onWindowMouseMove);
    window.removeEventListener('keydown', onWindowKeyDown);
    window.removeEventListener('keyup', onWindowKeyUp);
    window.removeEventListener('blur', onBlurOrHidden);
    document.removeEventListener('visibilitychange', onBlurOrHidden);
    window.removeEventListener('resize', resize);
    settingsModal?.dispose();
    crosshairEl?.remove();
    promptEl?.remove();
    lockHintEl?.remove();
    npcSystem?.dispose();
    env?.dispose();
    textures?.dispose();
    audio.dispose();
    renderer?.dispose();
  }

  return {
    setActive,
    teleportToFacility,
    recoverToSafeSpawn,
    getCurrentFacility,
    updateSettings,
    getSettings: () => ({ ...settings, keyBindings: { ...settings.keyBindings } }),
    openSettings: () => { exitPointerLockSafe(); settingsModal?.show(); },
    closeSettings: () => settingsModal?.hide(),
    getPlayerPose: () => ({ x: player.x, y: player.y, z: player.z, yaw: player.yaw, pitch: player.pitch }),
    setPlayerPose: ({ x, z, yaw, pitch } = {}) => {
      if (Number.isFinite(x)) player.x = x;
      if (Number.isFinite(z)) player.z = z;
      if (Number.isFinite(yaw)) player.yaw = yaw;
      if (Number.isFinite(pitch)) player.pitch = Math.max(PLAYER_CONFIG.minPitch, Math.min(PLAYER_CONFIG.maxPitch, pitch));
      syncCameraPose();
    },
    getAimedTarget: () => (aimedTarget ? { ...aimedTarget } : null),
    interactWithAimed: () => (aimedTarget ? triggerInteraction(aimedTarget) : false),
    toggleDoor: id => {
      const res = env?.toggleDoor(id);
      if (res !== null && res !== undefined) audio.playDoor(res);
      return res;
    },
    getNpcStates: () => npcSystem?.getNpcStates() || [],
    getFrameStats: () => ({ ...frameStats }),
    playKeySound: () => audio.playKeyClick(),
    playClickSound: () => audio.playMouseClick(),
    resize,
    dispose,
  };
}
