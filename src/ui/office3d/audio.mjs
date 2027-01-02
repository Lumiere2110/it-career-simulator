// Phase 9: Web Audio API プロシージャル・オフィスサウンドシステム
// 外部音声ファイル不要・音量調整/ミュート対応・学習の妨げにならない控えめな音量設計
// 収録: 足音 / キーボード入力音 / マウスクリック音 / ドア開閉音 / オフィス環境音 / サーバールーム機器音（距離減衰）

export function createOfficeAudio({ volume = 0.35, muted = false } = {}) {
  let ctx = null;
  let masterGain = null;
  let officeAmbGain = null;
  let serverHumGain = null;
  let started = false;
  let currentVolume = volume;
  let isMuted = muted;
  let noiseBuffer = null;

  function ensureContext() {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!ctx) {
      try {
        ctx = new AudioCtx();
        masterGain = ctx.createGain();
        masterGain.gain.value = isMuted ? 0 : currentVolume;
        masterGain.connect(ctx.destination);

        // 共有ホワイトノイズバッファ（足音・環境音・ドア風切り音に使用）
        const sampleRate = ctx.sampleRate;
        const length = sampleRate * 2;
        noiseBuffer = ctx.createBuffer(1, length, sampleRate);
        const data = noiseBuffer.getChannelData(0);
        for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
      } catch {
        ctx = null;
        return null;
      }
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function startAmbience() {
    if (started) return;
    const ac = ensureContext();
    if (!ac || !noiseBuffer) return;
    started = true;

    // 1. 控えめなオフィス空調環境音（ローパスノイズ）
    const ambSrc = ac.createBufferSource();
    ambSrc.buffer = noiseBuffer;
    ambSrc.loop = true;
    const ambFilter = ac.createBiquadFilter();
    ambFilter.type = 'lowpass';
    ambFilter.frequency.value = 260;
    officeAmbGain = ac.createGain();
    officeAmbGain.gain.value = 0.022;
    ambSrc.connect(ambFilter).connect(officeAmbGain).connect(masterGain);
    ambSrc.start();

    // 2. サーバールーム冷却ファン＆機器駆動音（距離に応じて音量調整）
    const srvSrc = ac.createBufferSource();
    srvSrc.buffer = noiseBuffer;
    srvSrc.loop = true;
    const srvFilter = ac.createBiquadFilter();
    srvFilter.type = 'bandpass';
    srvFilter.frequency.value = 420;
    srvFilter.Q.value = 1.4;
    const srvOsc = ac.createOscillator();
    srvOsc.type = 'sawtooth';
    srvOsc.frequency.value = 118;
    const srvOscGain = ac.createGain();
    srvOscGain.gain.value = 0.08;
    serverHumGain = ac.createGain();
    serverHumGain.gain.value = 0.0;
    srvSrc.connect(srvFilter).connect(serverHumGain);
    srvOsc.connect(srvOscGain).connect(serverHumGain);
    serverHumGain.connect(masterGain);
    srvSrc.start();
    srvOsc.start();
  }

  function setVolume(vol, mutedFlag = isMuted) {
    currentVolume = Math.max(0, Math.min(1, Number(vol) || 0));
    isMuted = Boolean(mutedFlag);
    if (masterGain && ctx) {
      masterGain.gain.setTargetAtTime(isMuted ? 0 : currentVolume, ctx.currentTime, 0.04);
    }
  }

  function setActive(active) {
    if (!masterGain || !ctx) return;
    masterGain.gain.setTargetAtTime(!active || isMuted ? 0 : currentVolume, ctx.currentTime, 0.08);
  }

  function updateSpatial(playerX, playerZ) {
    if (!serverHumGain || !ctx) return;
    // サーバールーム中心 (7.8, 3.7) からの距離に応じて機器ファン音を自然に増減
    const dist = Math.hypot(playerX - 7.8, playerZ - 3.7);
    const proximity = Math.max(0, 1 - dist / 10.5);
    const target = proximity * proximity * 0.075;
    serverHumGain.gain.setTargetAtTime(target, ctx.currentTime, 0.12);
  }

  function playFootstep(isHardFloor = false, isSprint = false) {
    if (isMuted || currentVolume <= 0.001) return;
    const ac = ensureContext();
    if (!ac || !noiseBuffer) return;
    const t = ac.currentTime;
    const src = ac.createBufferSource();
    src.buffer = noiseBuffer;
    const filter = ac.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = (isHardFloor ? 680 : 320) + Math.random() * 120;
    filter.Q.value = isHardFloor ? 1.8 : 1.0;
    const gain = ac.createGain();
    const peak = (isSprint ? 0.16 : 0.1) * (isHardFloor ? 1.15 : 0.85);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(peak, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.085);
    src.connect(filter).connect(gain).connect(masterGain);
    src.start(t);
    src.stop(t + 0.1);
  }

  function playKeyClick() {
    if (isMuted || currentVolume <= 0.001) return;
    const ac = ensureContext();
    if (!ac) return;
    const t = ac.currentTime;
    const osc = ac.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1100 + Math.random() * 280, t);
    osc.frequency.exponentialRampToValueAtTime(340, t + 0.025);
    const gain = ac.createGain();
    gain.gain.setValueAtTime(0.06, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.028);
    osc.connect(gain).connect(masterGain);
    osc.start(t);
    osc.stop(t + 0.032);
  }

  function playMouseClick() {
    if (isMuted || currentVolume <= 0.001) return;
    const ac = ensureContext();
    if (!ac) return;
    const t = ac.currentTime;
    const osc = ac.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1650, t);
    osc.frequency.exponentialRampToValueAtTime(520, t + 0.018);
    const gain = ac.createGain();
    gain.gain.setValueAtTime(0.07, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.02);
    osc.connect(gain).connect(masterGain);
    osc.start(t);
    osc.stop(t + 0.024);
  }

  function playDoor(opening = true) {
    if (isMuted || currentVolume <= 0.001) return;
    const ac = ensureContext();
    if (!ac || !noiseBuffer) return;
    const t = ac.currentTime;
    // ラッチ音
    const latch = ac.createOscillator();
    latch.type = 'square';
    latch.frequency.setValueAtTime(opening ? 340 : 210, t);
    latch.frequency.exponentialRampToValueAtTime(120, t + 0.05);
    const lg = ac.createGain();
    lg.gain.setValueAtTime(0.07, t);
    lg.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);
    latch.connect(lg).connect(masterGain);
    latch.start(t);
    latch.stop(t + 0.06);

    // ドア風切り音
    const sw = ac.createBufferSource();
    sw.buffer = noiseBuffer;
    const flt = ac.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.setValueAtTime(opening ? 520 : 380, t);
    const sg = ac.createGain();
    sg.gain.setValueAtTime(0.001, t + 0.03);
    sg.gain.linearRampToValueAtTime(0.06, t + 0.14);
    sg.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
    sw.connect(flt).connect(sg).connect(masterGain);
    sw.start(t + 0.02);
    sw.stop(t + 0.36);
  }

  function dispose() {
    if (ctx) {
      ctx.close().catch(() => {});
      ctx = null;
      started = false;
    }
  }

  return {
    unlock: () => { ensureContext(); startAmbience(); },
    setVolume,
    setActive,
    updateSpatial,
    playFootstep,
    playKeyClick,
    playMouseClick,
    playDoor,
    dispose,
  };
}
