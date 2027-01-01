(function (globalScope) {
  function renderTerminalApp(container, store) {
    const state = store.getState();
    const { escapeHtml } = globalScope.ITCS.Help;

    const presets = [
      { label: "systemctl status order-api", cmd: "systemctl status order-api" },
      { label: "curl -i http://localhost/api/orders", cmd: "curl -i http://localhost/api/orders", demoTarget: "terminal-curl-chip" },
      { label: "git diff", cmd: "git diff" },
      { label: "npm test", cmd: "npm test" },
      { label: "ls", cmd: "ls" },
      { label: "clear", cmd: "clear" }
    ];

    container.innerHTML = `
      <div class="terminal-shell">
        <div class="terminal-output" id="terminal-output-scroll">
          ${state.terminalLogs
            .map(
              (entry) => `
            <div class="term-entry">
              ${entry.cmd ? `<div class="term-cmd">$ ${escapeHtml(entry.cmd)}</div>` : ""}
              <div class="term-out ${entry.tone === "err" ? "err" : entry.tone === "ok" ? "ok" : ""}">${escapeHtml(entry.out)}</div>
            </div>
          `
            )
            .join("")}
        </div>

        <div class="terminal-assist">
          <span class="terminal-assist-label">コマンド候補（クリックで実行）:</span>
          ${presets
            .map(
              (p) =>
                `<button type="button" class="term-chip" ${p.demoTarget ? `data-demo-target="${p.demoTarget}"` : ""} data-term-cmd="${escapeHtml(p.cmd)}">${escapeHtml(p.label)}</button>`
            )
            .join("")}
        </div>

        <form class="terminal-input-row" data-terminal-form>
          <span class="term-prompt">yamada@dev-ws01:~/projects/order-portal$</span>
          <input type="text" class="term-input" placeholder="コマンドを入力して Enter（例: help）" autocomplete="off" />
          <button type="submit" class="btn btn-primary btn-xs">実行</button>
        </form>
      </div>
    `;

    container.querySelectorAll("[data-term-cmd]").forEach((btn) => {
      btn.addEventListener("click", () => store.executeTerminalCommand(btn.dataset.termCmd));
    });

    const form = container.querySelector("[data-terminal-form]");
    const input = form.querySelector("input");
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!input.value.trim()) return;
      store.executeTerminalCommand(input.value);
    });

    const outEl = container.querySelector("#terminal-output-scroll");
    if (outEl) outEl.scrollTop = outEl.scrollHeight;
  }

  globalScope.ITCS = globalScope.ITCS || {};
  globalScope.ITCS.Apps = globalScope.ITCS.Apps || {};
  globalScope.ITCS.Apps.terminal = renderTerminalApp;
})(window);
