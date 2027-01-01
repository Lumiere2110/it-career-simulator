(function (globalScope) {
  function renderTaskApp(container, store, helpers) {
    const state = store.getState();
    const { escapeHtml, renderRichText } = globalScope.ITCS.Help;
    const t = state.ticket;
    const ac = t.acceptanceCriteria;

    const statusBadge = {
      in_progress: '<span class="badge badge-info">対応中</span>',
      changes_requested: '<span class="badge badge-warn">要修正（差し戻し）</span>',
      approved: '<span class="badge badge-ok">承認・完了</span>'
    }[t.status];

    const criteriaRows = [
      { key: "ac_diagnose", label: "ネットワーク管理またはターミナルで502エラーの原因を確認する", done: ac.ac_diagnose },
      { key: "ac_fix_port", label: "infra/nginx.conf の転送先ポートを 8080 に修正して保存する", done: ac.ac_fix_port },
      { key: "ac_verify_http", label: "ヘルスチェックまたは curl / npm test で 200 OK を確認する", done: ac.ac_verify_http },
      { key: "ac_check_sql", label: "SQL管理で保留中（pending）の注文データを確認する", done: ac.ac_check_sql }
    ];

    container.innerHTML = `
      <div class="app-split-view">
        <div class="app-sidebar">
          <div class="app-sidebar-title">担当チケット</div>
          <button type="button" class="sidebar-item active">
            <span><strong>OPS-104</strong><br /><small>注文API 502調査</small></span>
            ${statusBadge}
          </button>
          <button type="button" class="sidebar-item" disabled>
            <span><strong>OPS-105</strong><br /><small>保留注文の定例確認</small></span>
            <span class="badge badge-neutral">予定</span>
          </button>
        </div>

        <div class="app-main">
          <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px;">
            <div>
              <div style="font-family:var(--font-mono); font-size:12px; color:var(--brand-primary); font-weight:700;">${escapeHtml(t.id)}</div>
              <h3 style="margin:2px 0 0; font-size:16px;">${escapeHtml(t.title)}</h3>
            </div>
            ${statusBadge}
          </div>

          <div style="font-size:12px; color:var(--text-secondary);">
            担当: <strong>${escapeHtml(t.assignee)}</strong>　|　レビュー担当: <strong>${escapeHtml(t.reviewer)}</strong>
          </div>

          <div class="ticket-card-section">
            <h4>業務目的</h4>
            <p style="margin:0;">${renderRichText(t.purpose + " （参考: [[term:bad-gateway|502 Bad Gateway]] / [[term:reverse-proxy|リバースプロキシ]]）")}</p>
          </div>

          <div class="ticket-card-section">
            <h4>受け入れ条件（実務チェックリスト）</h4>
            <ul class="criteria-list">
              ${criteriaRows
                .map(
                  (row) => `
                <li class="criteria-item ${row.done ? "done" : ""}">
                  <span class="criteria-check">${row.done ? "✓" : ""}</span>
                  <span>${escapeHtml(row.label)}</span>
                </li>
              `
                )
                .join("")}
            </ul>
          </div>

          <div class="ticket-card-section">
            <h4>関連ツール・ショートカット</h4>
            <div class="action-bar">
              <button type="button" class="btn btn-secondary btn-xs" data-open-app="network">🌐 ネットワーク管理</button>
              <button type="button" class="btn btn-secondary btn-xs" data-open-app="terminal">⌨ ターミナル</button>
              <button type="button" class="btn btn-secondary btn-xs" data-open-file="infra/nginx.conf">📝 nginx.conf を開く</button>
              <button type="button" class="btn btn-secondary btn-xs" data-open-app="sql">🗄 SQL管理</button>
              <button type="button" class="btn btn-secondary btn-xs" data-open-doc="runbook-502">📘 障害対応手順</button>
            </div>
          </div>

          <div class="action-bar">
            <button type="button" class="btn btn-demo-trigger" data-start-demo>▶ 上司の操作実演を見る</button>
            <button type="button" class="btn btn-primary" data-open-app="review">✅ 業務提出・レビュー画面へ</button>
          </div>
        </div>
      </div>
    `;

    container.querySelectorAll("[data-open-app]").forEach((btn) => {
      btn.addEventListener("click", () => store.openApp(btn.dataset.openApp));
    });
    container.querySelectorAll("[data-open-file]").forEach((btn) => {
      btn.addEventListener("click", () => store.openFileInEditor(btn.dataset.openFile, 18));
    });
    container.querySelectorAll("[data-open-doc]").forEach((btn) => {
      btn.addEventListener("click", () => store.openDeepLink("doc", btn.dataset.openDoc));
    });
    const demoBtn = container.querySelector("[data-start-demo]");
    if (demoBtn && helpers && helpers.startDemo) {
      demoBtn.addEventListener("click", () => helpers.startDemo());
    }
  }

  globalScope.ITCS = globalScope.ITCS || {};
  globalScope.ITCS.Apps = globalScope.ITCS.Apps || {};
  globalScope.ITCS.Apps.task = renderTaskApp;
})(window);
