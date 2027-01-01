(function (globalScope) {
  document.addEventListener("DOMContentLoaded", () => {
    const { ScenarioData, createEventBus, createStore, initOffice3D, initDesktopShell, initMentorDemo, Help } =
      globalScope.ITCS;

    const eventBus = createEventBus();
    const store = createStore(ScenarioData, eventBus);

    const demoController = initMentorDemo(store, ScenarioData);
    const helpSystem = Help.initHelpSystem(store, ScenarioData, () => demoController.startDemo());
    const office3D = initOffice3D(store, () => demoController.startDemo());
    const desktopShell = initDesktopShell(store, ScenarioData, demoController);

    function renderAll(state) {
      office3D.render(state);
      desktopShell.render(state);
      demoController.render(state);
      helpSystem.renderHints(state);
    }

    store.subscribe(renderAll);
    renderAll(store.getState());

    // 共通ショートカット（本番では Codex の入力システムへ統合予定）
    document.addEventListener("keydown", (e) => {
      if (e.altKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        if (store.getState().mode === "office") {
          store.enterDesktop();
        } else {
          store.returnToOffice();
        }
      } else if (e.key === "Escape") {
        if (store.getState().demo.active) {
          demoController.stopDemo(false);
        }
        helpSystem.closePopover();
        helpSystem.closeDrawer();
        document.getElementById("guide-modal").classList.add("hidden");
      }
    });

    // デバッグ・検証用ハンドル（Phase 0 確認向け）
    globalScope.__ITCS_DEBUG__ = { store, eventBus, demoController };
  });
})(window);
