(function (globalScope) {
  function initDesktopShell(store, scenarioData, demoController) {
    const workspace = document.getElementById("desktop-workspace");
    const primaryIcon = document.getElementById("primary-pane-icon");
    const primaryTitle = document.getElementById("primary-pane-title");
    const primarySelect = document.getElementById("primary-pane-select");
    const primaryBody = document.getElementById("primary-pane-body");

    const secondaryIcon = document.getElementById("secondary-pane-icon");
    const secondaryTitle = document.getElementById("secondary-pane-title");
    const secondarySelect = document.getElementById("secondary-pane-select");
    const secondaryBody = document.getElementById("secondary-pane-body");

    const taskbarGroups = {
      comm: document.getElementById("taskbar-comm"),
      dev: document.getElementById("taskbar-dev"),
      review: document.getElementById("taskbar-review")
    };

    // ペイン切替セレクト初期化
    const appOptionsHtml = scenarioData.APPS.map(
      (a) => `<option value="${a.id}">${a.icon} ${a.label}</option>`
    ).join("");
    primarySelect.innerHTML = appOptionsHtml;
    secondarySelect.innerHTML = appOptionsHtml;

    primarySelect.addEventListener("change", () => store.openApp(primarySelect.value, { pane: "primary" }));
    secondarySelect.addEventListener("change", () => store.openApp(secondarySelect.value, { pane: "secondary" }));

    document.getElementById("return-office-btn").addEventListener("click", () => store.returnToOffice());
    document.getElementById("topbar-ticket-pill").addEventListener("click", () => store.openApp("task"));
    document.getElementById("layout-single-btn").addEventListener("click", () => store.setLayoutMode("single"));
    document.getElementById("layout-split-btn").addEventListener("click", () => store.setLayoutMode("split"));
    document.getElementById("close-split-btn").addEventListener("click", () => store.setLayoutMode("single"));
    document.getElementById("topbar-demo-btn").addEventListener("click", () => demoController.startDemo());
    document.getElementById("topbar-docs-btn").addEventListener("click", () => store.openApp("docs"));

    function getAppMeta(appId) {
      return scenarioData.APPS.find((a) => a.id === appId) || scenarioData.APPS[0];
    }

    function getBadgeForApp(appId, state) {
      if (appId === "chat") {
        const unread = state.channels.reduce((s, c) => s + (c.unread || 0), 0);
        return unread > 0 ? { text: String(unread), tone: "" } : null;
      }
      if (appId === "mail") {
        const unread = state.mails.filter((m) => m.unread).length;
        return unread > 0 ? { text: String(unread), tone: "warn" } : null;
      }
      if (appId === "review" && state.ticket.status === "changes_requested") {
        return { text: "!", tone: "warn" };
      }
      if (appId === "network" && !store.isNginxPortFixed()) {
        return { text: "!", tone: "" };
      }
      return null;
    }

    function renderTaskbar(state) {
      Object.values(taskbarGroups).forEach((el) => {
        el.innerHTML = "";
      });

      for (const app of scenarioData.APPS) {
        const badge = getBadgeForApp(app.id, state);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "taskbar-btn";
        if (state.primaryApp === app.id) btn.classList.add("active");
        else if (state.layoutMode === "split" && state.secondaryApp === app.id) btn.classList.add("active-secondary");

        btn.innerHTML = `
          <span>${app.icon}</span>
          <span>${app.label}</span>
          ${badge ? `<span class="taskbar-badge ${badge.tone}">${badge.text}</span>` : ""}
        `;
        btn.addEventListener("click", (e) => {
          // Shift+クリックで2画面分割の右ペインに開くことも可能
          if (e.shiftKey || (state.layoutMode === "split" && app.id === state.secondaryApp)) {
            store.openApp(app.id, { pane: "secondary" });
          } else {
            store.openApp(app.id, { pane: "primary" });
          }
        });
        taskbarGroups[app.group].appendChild(btn);
      }
    }

    function renderPane(paneBody, iconEl, titleEl, selectEl, appId) {
      const meta = getAppMeta(appId);
      iconEl.textContent = meta.icon;
      titleEl.textContent = meta.label;
      selectEl.value = appId;

      const renderer = globalScope.ITCS.Apps[appId];
      if (typeof renderer === "function") {
        renderer(paneBody, store, {
          scenarioData,
          startDemo: () => demoController.startDemo()
        });
      }
    }

    function render(state) {
      // トップバー状態
      const statusDot = document.getElementById("topbar-status-dot");
      const statusText = document.getElementById("topbar-ticket-status");
      statusDot.className = "ticket-status-dot " + state.ticket.status;
      statusText.textContent =
        state.ticket.status === "approved"
          ? "承認・完了"
          : state.ticket.status === "changes_requested"
          ? "要修正"
          : "対応中";

      workspace.classList.toggle("layout-single", state.layoutMode === "single");
      workspace.classList.toggle("layout-split", state.layoutMode === "split");
      document.getElementById("layout-single-btn").classList.toggle("active", state.layoutMode === "single");
      document.getElementById("layout-split-btn").classList.toggle("active", state.layoutMode === "split");

      renderTaskbar(state);

      renderPane(primaryBody, primaryIcon, primaryTitle, primarySelect, state.primaryApp);
      if (state.layoutMode === "split") {
        renderPane(secondaryBody, secondaryIcon, secondaryTitle, secondarySelect, state.secondaryApp);
      }
    }

    return { render };
  }

  globalScope.ITCS = globalScope.ITCS || {};
  globalScope.ITCS.initDesktopShell = initDesktopShell;
})(window);
