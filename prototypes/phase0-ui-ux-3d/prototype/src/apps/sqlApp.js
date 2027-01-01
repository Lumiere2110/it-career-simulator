(function (globalScope) {
  function renderSqlApp(container, store, helpers) {
    const state = store.getState();
    const { escapeHtml } = globalScope.ITCS.Help;
    const tables = helpers.scenarioData.SQL_TABLES;

    const templates = [
      {
        label: "保留中（pending）注文を抽出",
        sql: "SELECT id, customer_name, status, total_yen\nFROM orders\nWHERE status = 'pending';"
      },
      {
        label: "全注文を確認",
        sql: "SELECT id, customer_name, status, total_yen\nFROM orders;"
      },
      {
        label: "保留中の件数を集計",
        sql: "SELECT COUNT(*) FROM orders WHERE status = 'pending';"
      },
      {
        label: "サービスログを確認",
        sql: "SELECT time, service, level, message\nFROM service_logs;"
      }
    ];

    container.innerHTML = `
      <div class="sql-layout">
        <div class="app-sidebar">
          <div class="app-sidebar-title">DB: order_db (読み取り確認)</div>
          ${Object.entries(tables)
            .map(
              ([name, def]) => `
            <div style="background:#ffffff; border:1px solid var(--border-subtle); border-radius:6px; padding:8px; margin-bottom:6px;">
              <div style="font-family:var(--font-mono); font-weight:700; font-size:12px;">▪ ${escapeHtml(name)} (${def.rows.length}件)</div>
              <div style="font-family:var(--font-mono); font-size:11px; color:var(--text-secondary); margin-top:4px;">
                ${def.columns.map((c) => escapeHtml(c)).join(", ")}
              </div>
            </div>
          `
            )
            .join("")}
        </div>

        <div class="sql-workspace">
          <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px;">
            <div>
              <strong>SQLクエリエディター</strong>
              <span class="glossary-term" data-term="sql-select" style="margin-left:8px; font-size:12px;">SELECT文とは？</span>
            </div>
            <button type="button" class="btn btn-primary btn-xs" data-demo-target="sql-run-btn" data-sql-run>▶ クエリを実行</button>
          </div>

          <div class="quick-chips">
            ${templates
              .map(
                (t, idx) =>
                  `<button type="button" class="chip-btn" data-sql-tpl="${idx}">${escapeHtml(t.label)}</button>`
              )
              .join("")}
          </div>

          <textarea class="sql-editor" spellcheck="false" aria-label="SQLクエリ入力欄">${escapeHtml(state.sqlQuery)}</textarea>

          <div>
            ${
              !state.sqlResult
                ? '<div style="font-size:13px; color:var(--text-secondary);">「クエリを実行」を押すと、ここにテーブル結果が表示されます。</div>'
                : state.sqlResult.error
                ? `<div class="badge badge-err">${escapeHtml(state.sqlResult.error)}</div>`
                : `
              <div style="font-size:12px; color:var(--text-secondary); margin-bottom:6px;">
                実行結果: <strong>${state.sqlResult.rows.length}件</strong>（${state.sqlResult.elapsedMs}ms）
                ${state.ticket.acceptanceCriteria.ac_check_sql ? '<span class="badge badge-ok" style="margin-left:6px;">保留注文の確認完了</span>' : ""}
              </div>
              <table class="sql-result-table">
                <thead>
                  <tr>${state.sqlResult.columns.map((c) => `<th>${escapeHtml(c)}</th>`).join("")}</tr>
                </thead>
                <tbody>
                  ${state.sqlResult.rows
                    .map(
                      (row) =>
                        `<tr>${state.sqlResult.columns.map((c) => `<td>${escapeHtml(row[c])}</td>`).join("")}</tr>`
                    )
                    .join("")}
                </tbody>
              </table>
            `
            }
          </div>
        </div>
      </div>
    `;

    const textarea = container.querySelector(".sql-editor");
    container.querySelectorAll("[data-sql-tpl]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tpl = templates[Number(btn.dataset.sqlTpl)];
        textarea.value = tpl.sql;
        store.executeSqlQuery(tpl.sql);
      });
    });

    container.querySelector("[data-sql-run]").addEventListener("click", () => {
      store.executeSqlQuery(textarea.value);
    });
  }

  globalScope.ITCS = globalScope.ITCS || {};
  globalScope.ITCS.Apps = globalScope.ITCS.Apps || {};
  globalScope.ITCS.Apps.sql = renderSqlApp;
})(window);
