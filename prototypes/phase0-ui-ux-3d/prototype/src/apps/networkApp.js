(function (globalScope) {
  function renderNetworkApp(container, store) {
    const state = store.getState();
    const { escapeHtml, showToast } = globalScope.ITCS.Help;
    const fixed = store.isNginxPortFixed();

    container.innerHTML = `
      <div class="network-shell">
        <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px;">
          <div>
            <strong>環境: staging-order-cluster</strong>
            <span class="badge ${fixed ? "badge-ok" : "badge-err"}" style="margin-left:8px;">${fixed ? "正常稼働" : "接続エラー発生中"}</span>
          </div>
          <button type="button" class="btn btn-primary btn-xs" data-net-healthcheck>ヘルスチェックを実行</button>
        </div>

        <div class="topology-card">
          <div style="font-size:12px; color:var(--text-secondary);">
            サービス間通信トポロジー（<span class="glossary-term" data-term="reverse-proxy">リバースプロキシ</span> と <span class="glossary-term" data-term="port-number">ポート番号</span> の関係）
          </div>
          <div class="topology-flow">
            <div class="topo-node ok">
              <strong>社内ブラウザ</strong>
              <span>Client</span>
            </div>
            <div class="topo-edge ok">:80 OK →</div>
            <div class="topo-node ${fixed ? "ok" : "err"}">
              <strong>Nginx Proxy</strong>
              <span>転送設定: ${fixed ? ":8080" : ":8081"}</span>
            </div>
            <div class="topo-edge ${fixed ? "ok" : "err"}" data-demo-target="network-broken-edge">
              ${fixed ? ":8080 200 OK →" : ":8081 ✕ 接続拒否 →"}
            </div>
            <div class="topo-node ok">
              <strong>Order API</strong>
              <span>実稼働: :8080</span>
            </div>
            <div class="topo-edge ok">:5432 OK →</div>
            <div class="topo-node ok">
              <strong>PostgreSQL</strong>
              <span>order_db</span>
            </div>
          </div>
        </div>

        ${
          state.networkLastCheck
            ? `
          <div class="file-preview-box" style="border-left:4px solid ${state.networkLastCheck.ok ? "var(--status-ok)" : "var(--status-err)"};">
            <strong>ヘルスチェック結果 (${escapeHtml(state.networkLastCheck.time)}): ${escapeHtml(state.networkLastCheck.status)}</strong>
            <p style="margin:4px 0 0; font-size:13px;">${escapeHtml(state.networkLastCheck.message)}</p>
          </div>
        `
            : ""
        }

        <table class="file-table">
          <thead>
            <tr>
              <th>サービス</th>
              <th>設定されている転送先</th>
              <th>実稼働ポート</th>
              <th>状態</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><strong>Nginx Proxy</strong></td>
              <td><code>${fixed ? "http://order-api:8080" : "http://order-api:8081"}</code></td>
              <td><code>:80 (稼働中)</code></td>
              <td>${fixed ? '<span class="badge badge-ok">一致</span>' : '<span class="badge badge-err">ポート不一致</span>'}</td>
              <td><button type="button" class="btn btn-primary btn-xs" data-net-open-nginx>nginx.conf を編集</button></td>
            </tr>
            <tr>
              <td><strong>Order API</strong></td>
              <td>—</td>
              <td><code>:8080 (稼働中)</code></td>
              <td><span class="badge badge-ok">正常</span></td>
              <td><button type="button" class="btn btn-secondary btn-xs" data-net-open-term>ターミナルで確認</button></td>
            </tr>
            <tr>
              <td><strong>PostgreSQL</strong></td>
              <td>—</td>
              <td><code>:5432 (稼働中)</code></td>
              <td><span class="badge badge-ok">正常</span></td>
              <td><button type="button" class="btn btn-secondary btn-xs" data-net-open-sql>SQL管理を開く</button></td>
            </tr>
          </tbody>
        </table>
      </div>
    `;

    container.querySelector("[data-net-healthcheck]").addEventListener("click", () => {
      store.runNetworkHealthCheck();
      if (store.isNginxPortFixed()) {
        showToast("ヘルスチェック成功: 200 OK を確認しました。", "ok");
      } else {
        showToast("ヘルスチェック失敗: 502 Bad Gateway（8081番への接続拒否）", "warn");
      }
    });

    container.querySelector("[data-net-open-nginx]").addEventListener("click", () => {
      store.openFileInEditor("infra/nginx.conf", 18);
    });
    container.querySelector("[data-net-open-term]").addEventListener("click", () => {
      store.openApp("terminal");
    });
    container.querySelector("[data-net-open-sql]").addEventListener("click", () => {
      store.openApp("sql");
    });
  }

  globalScope.ITCS = globalScope.ITCS || {};
  globalScope.ITCS.Apps = globalScope.ITCS.Apps || {};
  globalScope.ITCS.Apps.network = renderNetworkApp;
})(window);
