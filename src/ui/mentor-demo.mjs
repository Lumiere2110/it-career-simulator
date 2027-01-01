// Task 8: 上司による実演・同期解説UI
// 【厳守】実演用環境（sandboxPreview）とプレイヤーの作業環境を完全に分離し、
// 実演操作によってプレイヤーの作業状態・Codex状態・ネットワーク設定を無断変更しない。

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
    if (!selector || typeof document === 'undefined') {
      hideVisuals();
      return;
    }
    const target = document.querySelector(selector);
    if (!target) {
      hideVisuals();
      return;
    }
    const rect = target.getBoundingClientRect();
    if (!rect.width || !rect.height) {
      hideVisuals();
      return;
    }
    spotlightEl.classList.remove('hidden');
    spotlightEl.style.left = `${rect.left - 5}px`;
    spotlightEl.style.top = `${rect.top - 5}px`;
    spotlightEl.style.width = `${rect.width + 10}px`;
    spotlightEl.style.height = `${rect.height + 10}px`;

    cursorEl.classList.remove('hidden');
    cursorEl.style.left = `${rect.left + rect.width * 0.65}px`;
    cursorEl.style.top = `${rect.top + rect.height * 0.6}px`;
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
      requestAnimationFrame(() => positionTarget(step.selector));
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
      <div class="demo-row demo-row-wide">
        <div class="demo-row">
          <span class="badge badge-info">上司実演（隔離環境・作業内容は変更されません）</span>
          <strong>Step ${state.stepIndex + 1} / ${steps.length}</strong>
        </div>
        <div class="demo-row">
          <label><input type="checkbox" data-demo-auto ${state.autoMode ? 'checked' : ''} /> 自動進行</label>
          <button type="button" class="btn btn-subtle btn-xs" data-demo-restart>最初から</button>
          <button type="button" class="btn btn-subtle btn-xs" data-demo-close>閉じる</button>
        </div>
      </div>
      <div class="demo-step-title"></div>
      <p data-demo-caption></p>
      ${preview ? `<pre class="demo-preview"></pre>` : ''}
      <div class="demo-row demo-row-wide">
        <div class="demo-row">
          <button type="button" class="btn btn-secondary btn-xs" data-demo-prev ${state.stepIndex <= 0 ? 'disabled' : ''}>◀ 前へ</button>
          <button type="button" class="btn btn-secondary btn-xs" data-demo-play>${state.playing ? '一時停止' : '再生'}</button>
          <button type="button" class="btn btn-secondary btn-xs" data-demo-next>${state.stepIndex >= steps.length - 1 ? '実演終了' : '次へ ▶'}</button>
        </div>
        <button type="button" class="btn btn-primary btn-xs" data-demo-handoff>自主作業へ切り替える</button>
      </div>
    `;

    captionBarEl.querySelector('[data-demo-auto]')?.addEventListener('change', e => {
      state.autoMode = e.target.checked;
      if (!state.autoMode) { clearTimer(); state.playing = false; render(); }
    });
    captionBarEl.querySelector('[data-demo-restart]')?.addEventListener('click', () => applyStep(0, state.autoMode));
    const title = captionBarEl.querySelector('.demo-step-title');
    if (title) title.textContent = step.title ?? '';
    const caption = captionBarEl.querySelector('[data-demo-caption]');
    if (caption) caption.textContent = step.caption ?? '';
    const content = captionBarEl.querySelector('.demo-preview');
    if (content) content.textContent = preview;
    captionBarEl.querySelector('[data-demo-close]')?.addEventListener('click', () => stop(false));
    captionBarEl.querySelector('[data-demo-prev]')?.addEventListener('click', () => applyStep(state.stepIndex - 1, false));
    captionBarEl.querySelector('[data-demo-play]')?.addEventListener('click', () => {
      if (state.playing) { clearTimer(); state.playing = false; render(); }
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
    stop,
    next: () => applyStep(state.stepIndex + 1, false),
    prev: () => applyStep(state.stepIndex - 1, false),
    restart: () => applyStep(0, state.autoMode),
    getState: () => ({ ...state }),
  };
}
