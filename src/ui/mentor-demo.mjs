// Task 8 & Task 5（上司実演・同期解説・誤操作説明UI）
// 【厳守】実演用環境とプレイヤーの作業環境を完全に分離し、
// 実演操作によってプレイヤーの作業状態・Codex状態・ネットワーク設定を無断変更しない。

const MISTAKE_EXPLANATIONS = [
  { match: /ゲートウェイ|gateway|ARP解決失敗/i, title: 'デフォルトゲートウェイ / ARP の確認ポイント', guide: '別サブネット宛ての通信は、まず同一サブネット内のルーターIF（ゲートウェイ）へ送られます。PCのGWアドレスとルーター側IFのIPが一致しているか確認しましょう。' },
  { match: /重複|overlap|容量|不足|VLSM/i, title: 'サブネット範囲・ホスト数の確認ポイント', guide: 'サブネット境界（/26=64, /27=32, /28=16刻み）を確認し、ネットワークアドレス・ブロードキャストアドレスを除いた利用可能ホスト数が要件を満たしているか見直しましょう。' },
  { match: /ステートレス|復路|戻り通信/i, title: 'ステートレスACLの戻り通信ポイント', guide: 'ステートレスACLは往路を許可しても復路を自動許可しません。サーバー側（送信元ポート 80/443/53）からクライアント側へ戻る通信ルールも確認してください。' },
  { match: /過剰|permit any|default permit|最小権限/i, title: '最小権限（Least Privilege）のポイント', guide: '不要なポートや `any` 許可・既定許可 (`default permit`) は業務外通信やDBへの不正アクセスを許してしまいます。必要な宛先・ポートだけを個別に許可してください。' },
  { match: /DHCP|固定IP/i, title: 'DHCP自動取得のポイント', guide: 'クライアントを手動固定IPにするのではなく、DHCPサーバーの有効化と配布GW・プール設定を正しく整えて自動取得（DORA）を成立させましょう。' },
  { match: /DNS|NXDOMAIN/i, title: 'DNS名前解決のポイント', guide: '1) クライアントのDNSサーバー指定IPが正しいか、2) UDP/53 が到達可能か、3) DNSサーバーに正しいAレコードが登録されているかを順に切り分けます。' },
  { match: /VLAN|トランク|trunk/i, title: 'VLANとトランクのポイント', guide: 'アクセスポートの所属VLAN番号と、スイッチ間トランクの許可VLAN (allowedVlans) の両方が揃っているか確認してください。' },
  { match: /NAPT|NAT|DNAT/i, title: 'NAT / NAPT のポイント', guide: 'プライベートIPは外部へそのまま出られないため、境界機器のSNAT/NAPTまたは公開用DNATが有効になっているか確認してください。' },
];

export function explainMistake(message = '') {
  const txt = String(message || '');
  const found = MISTAKE_EXPLANATIONS.find(m => m.match.test(txt));
  if (found) return found;
  return {
    title: '切り分けの基本手順（L1 → L2 → L3 → L4）',
    guide: 'パケット可視化または診断CLIで「どの機器・どの層で停止したか」を特定し、ケーブル・VLAN・IP/GW・ルート・ACLの順に1つずつ確認しましょう。',
  };
}

export function createMentorDemoController({
  spotlightEl,
  cursorEl,
  captionBarEl,
  onOpenApp,
  onHandoffToIndependent,
}) {
  let steps = [];
  let state = {
    active: false,
    stepIndex: 0,
    playing: false,
    autoMode: true,
    sandboxLog: [],
    lastTargetFound: false,
  };
  let timer = null;

  function clearTimer() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function hideVisuals() {
    spotlightEl?.classList.add('hidden');
    cursorEl?.classList.add('hidden');
  }

  function positionTarget(selector) {
    if (!selector || typeof document === 'undefined' || !spotlightEl || !cursorEl) {
      state.lastTargetFound = false;
      hideVisuals();
      return false;
    }
    const target = document.querySelector(selector);
    if (!target) {
      state.lastTargetFound = false;
      hideVisuals();
      return false;
    }
    target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    const rect = target.getBoundingClientRect();
    if (!rect.width || !rect.height) {
      state.lastTargetFound = false;
      hideVisuals();
      return false;
    }
    state.lastTargetFound = true;
    spotlightEl.classList.remove('hidden');
    spotlightEl.style.left = `${Math.max(2, rect.left - 5)}px`;
    spotlightEl.style.top = `${Math.max(2, rect.top - 5)}px`;
    spotlightEl.style.width = `${rect.width + 10}px`;
    spotlightEl.style.height = `${rect.height + 10}px`;

    cursorEl.classList.remove('hidden');
    cursorEl.style.left = `${Math.min(window.innerWidth - 110, rect.left + rect.width * 0.65)}px`;
    cursorEl.style.top = `${Math.min(window.innerHeight - 30, rect.top + rect.height * 0.6)}px`;
    return true;
  }

  function reposition() {
    if (!state.active) return false;
    const step = steps[state.stepIndex];
    return positionTarget(step?.selector);
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('resize', () => { if (state.active) reposition(); });
    window.addEventListener('scroll', () => { if (state.active) reposition(); }, true);
  }

  function buildDemoPreview(step) {
    if (step.demoCommand) {
      return `【実演サンドボックス実行例】\n$ ${step.demoCommand}\n${step.demoOutput || '（プレイヤー環境は未変更）'}`;
    }
    if (step.demoFileDiff) {
      return `【実演サンドボックス編集例】\n${step.demoFileDiff}`;
    }
    return null;
  }

  function applyStep(index, autoPlay) {
    clearTimer();
    if (!steps.length) return;
    const clamped = Math.max(0, Math.min(steps.length - 1, index));
    state.active = true;
    state.stepIndex = clamped;
    state.playing = Boolean(autoPlay);
    const step = steps[clamped];

    const preview = buildDemoPreview(step);
    if (preview) state.sandboxLog.push(preview);

    // 表示アプリの切替のみ行い、プレイヤーの編集データや設定は一切書き換えない
    if (onOpenApp && step.appId) {
      onOpenApp(step.appId, step.subTab ? { subTab: step.subTab } : {});
    }
    render();
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        positionTarget(step.selector);
        // DOM描画直後の位置ずれを確実に追従
        setTimeout(() => { if (state.active && state.stepIndex === clamped) positionTarget(step.selector); }, 60);
      });
    }
    if (state.playing && state.autoMode && clamped < steps.length - 1) {
      timer = setTimeout(() => {
        if (state.active && state.playing) applyStep(clamped + 1, true);
      }, step.durationMs || 4200);
    }
  }

  function start(demoSteps, { autoMode = true } = {}) {
    steps = Array.isArray(demoSteps) && demoSteps.length
      ? demoSteps
      : [{ title: '業務確認', caption: '対象業務の仕様を確認してから作業を開始しましょう。', appId: 'tasks' }];
    state.autoMode = autoMode;
    state.sandboxLog = [];
    applyStep(0, autoMode);
  }

  function pause() {
    clearTimer();
    state.playing = false;
    render();
  }

  function stop(handoff = false) {
    clearTimer();
    state.active = false;
    state.playing = false;
    hideVisuals();
    render();
    if (handoff && onHandoffToIndependent) onHandoffToIndependent();
  }

  function render() {
    if (!captionBarEl) return;
    if (!state.active) {
      captionBarEl.classList.add('hidden');
      return;
    }
    captionBarEl.classList.remove('hidden');
    const step = steps[state.stepIndex] || steps[0];
    const preview = buildDemoPreview(step);

    captionBarEl.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px; flex-wrap:wrap;">
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          <span class="badge badge-info">上司実演（隔離環境・作業状態は未変更）</span>
          <strong style="font-size:12px;">Step ${state.stepIndex + 1} / ${steps.length}</strong>
        </div>
        <div style="display:flex; gap:5px; align-items:center;">
          <label style="font-size:11.5px;"><input type="checkbox" data-demo-auto ${state.autoMode ? 'checked' : ''} /> 自動進行</label>
          <button type="button" class="btn btn-subtle btn-xs" data-demo-restart>最初から</button>
          <button type="button" class="btn btn-subtle btn-xs" data-demo-close>閉じる</button>
        </div>
      </div>
      <div style="font-size:13px; font-weight:700; color:var(--brand);">${step.title || ''}</div>
      <p style="margin:3px 0 8px; font-size:13.5px;">${step.caption || ''}</p>
      ${preview ? `<pre style="margin:0 0 8px; padding:7px 9px; background:#141c26; color:#e6edf3; border-radius:6px; font-size:11.5px; overflow:auto;">${preview}</pre>` : ''}
      <div style="display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap;">
        <div style="display:flex; gap:6px;">
          <button type="button" class="btn btn-secondary btn-xs" data-demo-prev ${state.stepIndex <= 0 ? 'disabled' : ''}>◀ 前へ</button>
          <button type="button" class="btn btn-secondary btn-xs" data-demo-play>${state.playing ? '⏸ 一時停止' : '▶ 再生'}</button>
          <button type="button" class="btn btn-secondary btn-xs" data-demo-next>${state.stepIndex >= steps.length - 1 ? '実演終了' : '次へ ▶'}</button>
        </div>
        <button type="button" class="btn btn-primary btn-xs" data-demo-handoff>自主作業へ切り替える</button>
      </div>
    `;

    captionBarEl.querySelector('[data-demo-auto]')?.addEventListener('change', e => {
      state.autoMode = e.target.checked;
      if (!state.autoMode) pause();
    });
    captionBarEl.querySelector('[data-demo-restart]')?.addEventListener('click', () => applyStep(0, state.autoMode));
    captionBarEl.querySelector('[data-demo-close]')?.addEventListener('click', () => stop(false));
    captionBarEl.querySelector('[data-demo-prev]')?.addEventListener('click', () => applyStep(state.stepIndex - 1, false));
    captionBarEl.querySelector('[data-demo-play]')?.addEventListener('click', () => {
      if (state.playing) pause();
      else applyStep(state.stepIndex >= steps.length - 1 ? 0 : state.stepIndex, true);
    });
    captionBarEl.querySelector('[data-demo-next]')?.addEventListener('click', () => {
      if (state.stepIndex >= steps.length - 1) stop(true);
      else applyStep(state.stepIndex + 1, false);
    });
    captionBarEl.querySelector('[data-demo-handoff]')?.addEventListener('click', () => stop(true));
  }

  return {
    start,
    pause,
    stop,
    reposition,
    next: () => applyStep(state.stepIndex + 1, false),
    prev: () => applyStep(state.stepIndex - 1, false),
    restart: () => applyStep(0, state.autoMode),
    getState: () => ({ ...state }),
  };
}
