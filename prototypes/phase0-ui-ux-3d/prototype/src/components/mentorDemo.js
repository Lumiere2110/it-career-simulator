(function (globalScope) {
  // 上司による操作実演・同期解説コントローラー
  // 長文一括表示を避け、実画面の操作対象ハイライトと1〜2行の短い解説を同期させる
  function initMentorDemo(store, scenarioData) {
    const layer = document.getElementById("mentor-demo-layer");
    const spotlight = document.getElementById("demo-spotlight-ring");
    const ghostCursor = document.getElementById("demo-ghost-cursor");
    const counterEl = document.getElementById("demo-step-counter");
    const dotsEl = document.getElementById("demo-step-dots");
    const titleEl = document.getElementById("demo-step-title");
    const captionEl = document.getElementById("demo-step-caption");
    const prevBtn = document.getElementById("demo-prev-btn");
    const playBtn = document.getElementById("demo-play-btn");
    const nextBtn = document.getElementById("demo-next-btn");
    const closeBtn = document.getElementById("demo-close-btn");
    const handoffBtn = document.getElementById("demo-handoff-btn");

    const steps = scenarioData.MENTOR_DEMO_STEPS;
    let autoTimer = null;

    function clearAutoTimer() {
      if (autoTimer) {
        clearTimeout(autoTimer);
        autoTimer = null;
      }
    }

    function positionSpotlight(selector) {
      const target = selector ? document.querySelector(selector) : null;
      if (!target) {
        spotlight.classList.add("hidden");
        ghostCursor.classList.add("hidden");
        return;
      }
      const rect = target.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) {
        spotlight.classList.add("hidden");
        ghostCursor.classList.add("hidden");
        return;
      }
      const pad = 6;
      spotlight.classList.remove("hidden");
      spotlight.style.left = `${rect.left - pad}px`;
      spotlight.style.top = `${rect.top - pad}px`;
      spotlight.style.width = `${rect.width + pad * 2}px`;
      spotlight.style.height = `${rect.height + pad * 2}px`;

      ghostCursor.classList.remove("hidden");
      ghostCursor.style.left = `${rect.left + rect.width * 0.65}px`;
      ghostCursor.style.top = `${rect.top + rect.height * 0.65}px`;
    }

    function applyStep(index, keepPlaying) {
      clearAutoTimer();
      const clamped = Math.max(0, Math.min(steps.length - 1, index));
      const step = steps[clamped];

      // 対象アプリおよび対象ファイルを自動同期表示
      if (step.openFile) {
        store.openFileInEditor(step.openFile, step.highlightLine || null);
      } else {
        store.openApp(step.appId);
      }

      store.setDemoState({
        active: true,
        stepIndex: clamped,
        playing: keepPlaying
      });

      // DOM再描画後にターゲットへスポットライトとゴーストカーソルを合わせる
      requestAnimationFrame(() => {
        positionSpotlight(step.targetSelector);
      });

      if (keepPlaying && clamped < steps.length - 1) {
        autoTimer = setTimeout(() => {
          const st = store.getState().demo;
          if (st.active && st.playing) {
            applyStep(clamped + 1, true);
          }
        }, step.autoDurationMs || 4500);
      }
    }

    function startDemo() {
      applyStep(0, true);
    }

    function stopDemo(showHandoffToast) {
      clearAutoTimer();
      store.setDemoState({ active: false, playing: false });
      spotlight.classList.add("hidden");
      ghostCursor.classList.add("hidden");
      if (showHandoffToast) {
        globalScope.ITCS.Help.showToast("実演を終了しました。この画面からそのまま自分で操作できます。", "ok");
      }
    }

    prevBtn.addEventListener("click", () => {
      const idx = store.getState().demo.stepIndex;
      applyStep(idx - 1, false);
    });

    nextBtn.addEventListener("click", () => {
      const idx = store.getState().demo.stepIndex;
      if (idx >= steps.length - 1) {
        stopDemo(true);
      } else {
        applyStep(idx + 1, false);
      }
    });

    playBtn.addEventListener("click", () => {
      const st = store.getState().demo;
      if (st.playing) {
        clearAutoTimer();
        store.setDemoState({ playing: false });
      } else {
        const nextIdx = st.stepIndex >= steps.length - 1 ? 0 : st.stepIndex;
        applyStep(nextIdx, true);
      }
    });

    closeBtn.addEventListener("click", () => stopDemo(false));
    handoffBtn.addEventListener("click", () => stopDemo(true));

    window.addEventListener("resize", () => {
      const st = store.getState().demo;
      if (st.active) {
        positionSpotlight(steps[st.stepIndex].targetSelector);
      }
    });

    function render(state) {
      if (!state.demo.active || state.mode !== "desktop") {
        layer.classList.add("hidden");
        return;
      }

      layer.classList.remove("hidden");
      const step = steps[state.demo.stepIndex];
      counterEl.textContent = `Step ${state.demo.stepIndex + 1} / ${steps.length}`;
      titleEl.textContent = step.title;
      captionEl.textContent = step.caption;

      dotsEl.innerHTML = steps
        .map((_, i) => `<span class="demo-dot ${i === state.demo.stepIndex ? "active" : ""}"></span>`)
        .join("");

      prevBtn.disabled = state.demo.stepIndex === 0;
      nextBtn.textContent = state.demo.stepIndex === steps.length - 1 ? "実演を完了 ✓" : "次のステップ ▶";
      playBtn.textContent = state.demo.playing ? "一時停止" : "自動再生";

      requestAnimationFrame(() => {
        positionSpotlight(step.targetSelector);
      });
    }

    return { startDemo, stopDemo, render };
  }

  globalScope.ITCS = globalScope.ITCS || {};
  globalScope.ITCS.initMentorDemo = initMentorDemo;
})(window);
