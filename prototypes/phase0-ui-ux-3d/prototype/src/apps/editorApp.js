(function (globalScope) {
  function buildDiffHtml(originalText, currentText, escapeHtml) {
    const a = originalText.split("\n");
    const b = currentText.split("\n");
    const max = Math.max(a.length, b.length);
    const out = [];
    for (let i = 0; i < max; i++) {
      if (a[i] === b[i]) {
        out.push(`<div class="diff-line">  ${escapeHtml(a[i] || "")}</div>`);
      } else {
        if (a[i] !== undefined) out.push(`<div class="diff-line removed">- ${escapeHtml(a[i])}</div>`);
        if (b[i] !== undefined) out.push(`<div class="diff-line added">+ ${escapeHtml(b[i])}</div>`);
      }
    }
    return out.join("");
  }

  function renderEditorApp(container, store) {
    const state = store.getState();
    const { escapeHtml, showToast } = globalScope.ITCS.Help;
    const file = state.files[state.activeEditorFile] || state.files["infra/nginx.conf"];
    const lines = file.draftContent.split("\n");
    const showReviewBanner =
      file.path === "infra/nginx.conf" &&
      state.ticket.status === "changes_requested" &&
      !store.hasRequestIdHeader();

    container.innerHTML = `
      <div class="editor-shell">
        <div class="editor-toolbar">
          <div class="editor-tabs">
            ${state.openEditorTabs
              .map((path) => {
                const f = state.files[path];
                return `<button type="button" class="editor-tab ${path === file.path ? "active" : ""}" data-tab-file="${path}">${escapeHtml(f.name)}${f.dirty ? " ●" : ""}</button>`;
              })
              .join("")}
          </div>
          <div class="editor-actions">
            <button type="button" class="btn btn-secondary btn-xs" data-toggle-diff>${state.editorDiffMode ? "編集に戻る" : "差分 (diff) を見る"}</button>
            <button type="button" class="btn btn-secondary btn-xs" data-revert-file ${file.dirty ? "" : "disabled"}>元に戻す</button>
            <button type="button" class="btn btn-primary btn-xs" data-demo-target="editor-save-btn" data-save-file>変更を保存</button>
          </div>
        </div>

        ${
          showReviewBanner
            ? `
          <div class="editor-review-banner">
            <span><strong>レビュー指摘 (佐藤):</strong> 19行目付近に <code>proxy_set_header X-Request-ID $request_id;</code> を追加してください。</span>
            <button type="button" class="btn btn-primary btn-xs" data-insert-reqid>指摘行を挿入する</button>
          </div>
        `
            : ""
        }

        <div class="editor-content-area">
          ${
            state.editorDiffMode
              ? `<div class="editor-diff-view">${buildDiffHtml(file.originalContent, file.draftContent, escapeHtml)}</div>`
              : `
            <div class="editor-gutter" aria-hidden="true">
              ${lines
                .map((_, idx) => {
                  const lineNo = idx + 1;
                  const hl = state.editorHighlightLine === lineNo ? "highlighted" : "";
                  return `<div class="editor-gutter-line ${hl}">${lineNo}</div>`;
                })
                .join("")}
            </div>
            <textarea class="editor-textarea" spellcheck="false" aria-label="${escapeHtml(file.path)} の編集欄">${escapeHtml(file.draftContent)}</textarea>
          `
          }
        </div>

        <div class="editor-statusbar">
          <span>${escapeHtml(file.path)} | UTF-8 | ${file.dirty ? "未保存の変更あり" : "保存済み"}</span>
          <span>
            用語:
            <span class="glossary-term" data-term="port-number" style="color:#93c5fd; border-color:#93c5fd;">ポート番号</span> /
            <span class="glossary-term" data-term="diff" style="color:#93c5fd; border-color:#93c5fd;">差分 (diff)</span> /
            <span class="glossary-term" data-term="request-id" style="color:#93c5fd; border-color:#93c5fd;">X-Request-ID</span>
          </span>
        </div>
      </div>
    `;

    container.querySelectorAll("[data-tab-file]").forEach((btn) => {
      btn.addEventListener("click", () => store.openFileInEditor(btn.dataset.tabFile));
    });

    container.querySelector("[data-toggle-diff]").addEventListener("click", () => {
      store.toggleEditorDiff();
    });

    const revertBtn = container.querySelector("[data-revert-file]");
    revertBtn.addEventListener("click", () => {
      store.revertEditorFile(file.path);
      showToast("未保存の変更を元に戻しました。");
    });

    const saveBtn = container.querySelector("[data-save-file]");
    saveBtn.addEventListener("click", () => {
      store.saveEditorFile(file.path);
      if (file.path === "infra/nginx.conf" && store.isNginxPortFixed()) {
        showToast("nginx.conf を保存しました（ポート8080設定を反映）。", "ok");
      } else {
        showToast(`${file.name} を保存しました。`, "ok");
      }
    });

    const insertBtn = container.querySelector("[data-insert-reqid]");
    if (insertBtn) {
      insertBtn.addEventListener("click", () => {
        store.insertRequestIdHelper();
        showToast("X-Request-ID 設定行を挿入しました。「変更を保存」を押してください。", "ok");
      });
    }

    const textarea = container.querySelector(".editor-textarea");
    if (textarea) {
      textarea.addEventListener("input", (e) => {
        // 入力中にフォーカスを失わないよう、直接下書き更新しつつ保存ボタン状態を維持
        file.draftContent = e.target.value;
        file.dirty = file.draftContent !== file.content;
        revertBtn.disabled = !file.dirty;
      });
    }
  }

  globalScope.ITCS = globalScope.ITCS || {};
  globalScope.ITCS.Apps = globalScope.ITCS.Apps || {};
  globalScope.ITCS.Apps.editor = renderEditorApp;
})(window);
