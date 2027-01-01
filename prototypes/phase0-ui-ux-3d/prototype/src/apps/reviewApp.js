(function (globalScope) {
  function renderReviewApp(container, store) {
    const state = store.getState();
    const { escapeHtml, showToast } = globalScope.ITCS.Help;
    const ac = state.ticket.acceptanceCriteria;
    const rev = state.review;
    const latest = rev.latestReview;
    const nginxFile = state.files["infra/nginx.conf"];
    const canSubmit = ac.ac_fix_port && ac.ac_verify_http && ac.ac_check_sql;
    const isApproved = state.ticket.status === "approved";

    const origLines = nginxFile.originalContent.split("\n");
    const currLines = nginxFile.content.split("\n");
    const diffRows = [];
    const maxLen = Math.max(origLines.length, currLines.length);
    for (let i = 0; i < maxLen; i++) {
      if (origLines[i] !== currLines[i]) {
        if (origLines[i] !== undefined) diffRows.push({ type: "removed", text: "- " + origLines[i] });
        if (currLines[i] !== undefined) diffRows.push({ type: "added", text: "+ " + currLines[i] });
      }
    }

    container.innerHTML = `
      <div class="review-shell">
        <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px;">
          <div>
            <strong>業務提出・レビュー画面（OPS-104）</strong>
            <span style="font-size:12px; color:var(--text-secondary); margin-left:8px;">提出回数: ${rev.submissionCount}回</span>
          </div>
          ${
            state.ticket.status === "approved"
              ? '<span class="badge badge-ok">承認・完了</span>'
              : state.ticket.status === "changes_requested"
              ? '<span class="badge badge-warn">要修正（差し戻し）</span>'
              : '<span class="badge badge-info">提出準備中</span>'
          }
        </div>

        ${
          latest
            ? `
          <div class="ticket-card-section" style="border-color:${latest.decision === "approved" ? "#9bd4b4" : "#f0c888"};">
            <h4>最新レビュー結果（担当: ${escapeHtml(latest.reviewer)}）</h4>
            <p style="margin:0 0 10px; font-weight:600;">${escapeHtml(latest.summary)}</p>
            <div style="display:flex; flex-direction:column; gap:8px;">
              ${latest.comments
                .map(
                  (c) => `
                <div class="review-comment-card ${c.severity}">
                  <div style="display:flex; align-items:center; justify-content:space-between; gap:8px;">
                    <span class="badge ${c.severity === "must_fix" ? "badge-warn" : "badge-ok"}">${c.severity === "must_fix" ? "要修正" : "良好"}</span>
                    <span style="font-family:var(--font-mono); font-size:11px; color:var(--text-secondary);">${escapeHtml(c.target.path)} :L${c.target.line}</span>
                  </div>
                  <div style="font-size:13px;">${escapeHtml(c.message)}</div>
                  ${
                    c.severity === "must_fix"
                      ? `<div><button type="button" class="btn btn-primary btn-xs" data-jump-fix="${escapeHtml(c.target.path)}" data-jump-line="${c.target.line}">→ エディターで${c.target.line}行目を開いて修正する</button></div>`
                      : ""
                  }
                </div>
              `
                )
                .join("")}
            </div>
          </div>
        `
            : ""
        }

        <div class="ticket-card-section">
          <h4>1. 提出前セルフチェック（自動確認）</h4>
          <ul class="criteria-list">
            <li class="criteria-item ${ac.ac_fix_port ? "done" : ""}">
              <span class="criteria-check">${ac.ac_fix_port ? "✓" : ""}</span>
              <span>infra/nginx.conf の転送先ポートが 8080 に修正・保存されている</span>
            </li>
            <li class="criteria-item ${ac.ac_verify_http ? "done" : ""}">
              <span class="criteria-check">${ac.ac_verify_http ? "✓" : ""}</span>
              <span>ヘルスチェックまたは curl / npm test で 200 OK を確認済み</span>
            </li>
            <li class="criteria-item ${ac.ac_check_sql ? "done" : ""}">
              <span class="criteria-check">${ac.ac_check_sql ? "✓" : ""}</span>
              <span>SQL管理で保留中（pending）注文データを確認済み</span>
            </li>
            ${
              state.ticket.status === "changes_requested"
                ? `
              <li class="criteria-item ${store.hasRequestIdHeader() ? "done" : ""}">
                <span class="criteria-check">${store.hasRequestIdHeader() ? "✓" : ""}</span>
                <span>レビュー指摘: X-Request-ID ヘッダー転送設定を追記・保存済み</span>
              </li>
            `
                : ""
            }
          </ul>
        </div>

        <div class="ticket-card-section">
          <h4>2. 保存済みの変更差分プレビュー（infra/nginx.conf）</h4>
          ${
            diffRows.length === 0
              ? '<div style="font-size:12px; color:var(--text-secondary);">まだ変更が保存されていません。</div>'
              : `<div style="background:var(--code-bg); color:var(--code-text); padding:8px; border-radius:6px; font-family:var(--font-mono); font-size:12px;">
                  ${diffRows.map((d) => `<div class="diff-line ${d.type}">${escapeHtml(d.text)}</div>`).join("")}
                </div>`
          }
        </div>

        ${
          !isApproved
            ? `
          <div class="ticket-card-section">
            <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:8px;">
              <h4 style="margin:0;">3. 業務報告メモ（上司への簡潔な共有）</h4>
              <button type="button" class="btn btn-secondary btn-xs" data-fill-sample>初心者向けテンプレートを入力</button>
            </div>
            <div class="form-field">
              <label for="rep-cause">原因</label>
              <input id="rep-cause" class="text-input" value="${escapeHtml(rev.form.cause)}" placeholder="例: Nginxの転送先ポートが8081になっていた" />
            </div>
            <div class="form-field">
              <label for="rep-action">対応内容</label>
              <input id="rep-action" class="text-input" value="${escapeHtml(rev.form.action)}" placeholder="例: nginx.confを8080に修正した" />
            </div>
            <div class="form-field">
              <label for="rep-verify">確認結果</label>
              <input id="rep-verify" class="text-input" value="${escapeHtml(rev.form.verification)}" placeholder="例: 200 OKおよび保留注文2件を確認した" />
            </div>
            <div class="action-bar">
              <button type="button" class="btn btn-primary" data-submit-work ${canSubmit ? "" : "disabled"}>
                ${state.ticket.status === "changes_requested" ? "修正内容を再提出する" : "上司にレビューを依頼する"}
              </button>
              ${
                !canSubmit
                  ? '<span style="font-size:12px; color:var(--text-secondary);">上のセルフチェックをすべて満たすと提出できます。</span>'
                  : ""
              }
            </div>
          </div>
        `
            : `
          <div class="file-preview-box" style="border-left:4px solid var(--status-ok);">
            <strong>OPS-104 は承認・クローズされました</strong>
            <p style="margin:4px 0 8px; font-size:13px;">社内チャットで完了のやり取りを確認したり、3Dオフィスへ戻って上司に一言確認できます。</p>
            <div class="action-bar">
              <button type="button" class="btn btn-secondary btn-xs" data-go-chat>社内チャットを見る</button>
              <button type="button" class="btn btn-secondary btn-xs" data-go-office>3Dオフィス自席へ戻る</button>
            </div>
          </div>
        `
        }
      </div>
    `;

    container.querySelectorAll("[data-jump-fix]").forEach((btn) => {
      btn.addEventListener("click", () => {
        store.openFileInEditor(btn.dataset.jumpFix, Number(btn.dataset.jumpLine));
      });
    });

    const fillBtn = container.querySelector("[data-fill-sample]");
    if (fillBtn) {
      fillBtn.addEventListener("click", () => store.fillSampleReport());
    }

    const causeInput = container.querySelector("#rep-cause");
    const actionInput = container.querySelector("#rep-action");
    const verifyInput = container.querySelector("#rep-verify");
    if (causeInput) causeInput.addEventListener("input", (e) => { state.review.form.cause = e.target.value; });
    if (actionInput) actionInput.addEventListener("input", (e) => { state.review.form.action = e.target.value; });
    if (verifyInput) verifyInput.addEventListener("input", (e) => { state.review.form.verification = e.target.value; });

    const submitBtn = container.querySelector("[data-submit-work]");
    if (submitBtn) {
      submitBtn.addEventListener("click", () => {
        const res = store.submitWork();
        if (!res.ok) {
          showToast(res.reason, "warn");
          return;
        }
        if (res.decision === "changes_requested") {
          showToast("佐藤さんからレビューが届きました（1点修正依頼あり）。", "warn");
        } else {
          showToast("OPS-104 が承認・完了しました！", "ok");
        }
      });
    }

    const goChat = container.querySelector("[data-go-chat]");
    if (goChat) goChat.addEventListener("click", () => store.openApp("chat"));
    const goOffice = container.querySelector("[data-go-office]");
    if (goOffice) goOffice.addEventListener("click", () => store.returnToOffice());
  }

  globalScope.ITCS = globalScope.ITCS || {};
  globalScope.ITCS.Apps = globalScope.ITCS.Apps || {};
  globalScope.ITCS.Apps.review = renderReviewApp;
})(window);
