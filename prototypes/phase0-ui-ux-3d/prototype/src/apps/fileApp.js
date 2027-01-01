(function (globalScope) {
  function renderFileApp(container, store) {
    const state = store.getState();
    const { escapeHtml } = globalScope.ITCS.Help;
    const folders = ["infra", "src", "sql", "docs"];
    const folderFiles = Object.values(state.files).filter((f) => f.folder === state.selectedFolder);
    const selectedFile = state.files[state.selectedFilePath] || folderFiles[0];

    container.innerHTML = `
      <div class="app-split-view">
        <div class="app-sidebar">
          <div class="app-sidebar-title">order-portal/</div>
          ${folders
            .map(
              (folder) => `
            <button type="button" class="sidebar-item ${state.selectedFolder === folder ? "active" : ""}" data-folder="${folder}">
              <span>📂 ${folder}/</span>
            </button>
          `
            )
            .join("")}
        </div>

        <div class="app-main">
          <div style="font-size:12px; color:var(--text-secondary); font-family:var(--font-mono);">
            /projects/order-portal/${escapeHtml(state.selectedFolder)}/
          </div>

          <table class="file-table">
            <thead>
              <tr>
                <th>ファイル名</th>
                <th>状態</th>
                <th>最終更新</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              ${folderFiles
                .map((file) => {
                  const isChanged = file.content !== file.originalContent;
                  const demoAttr = file.path === "infra/nginx.conf" ? 'data-demo-target="file-nginx-open"' : "";
                  return `
                  <tr data-select-file="${file.path}" style="cursor:pointer; ${selectedFile && selectedFile.path === file.path ? "background:#f0f6ff;" : ""}">
                    <td style="font-family:var(--font-mono); font-weight:600;">${escapeHtml(file.name)}${file.dirty ? " *" : ""}</td>
                    <td>
                      ${
                        isChanged
                          ? '<span class="badge badge-ok">編集済</span>'
                          : `<span class="badge ${file.tag === "要確認" ? "badge-warn" : "badge-neutral"}">${escapeHtml(file.tag)}</span>`
                      }
                    </td>
                    <td>${escapeHtml(file.updatedAt)}</td>
                    <td>
                      <button type="button" class="btn btn-primary btn-xs" ${demoAttr} data-open-editor="${file.path}">エディターで開く</button>
                    </td>
                  </tr>
                `;
                })
                .join("")}
            </tbody>
          </table>

          ${
            selectedFile
              ? `
            <div class="file-preview-box">
              <div style="font-weight:700; margin-bottom:4px;">ファイル概要: <code>${escapeHtml(selectedFile.path)}</code></div>
              <p style="margin:0 0 10px; font-size:13px; color:var(--text-secondary);">${escapeHtml(selectedFile.summary)}</p>
              <button type="button" class="btn btn-secondary btn-xs" data-open-editor="${selectedFile.path}">このファイルをコードエディターで開く</button>
            </div>
          `
              : ""
          }
        </div>
      </div>
    `;

    container.querySelectorAll("[data-folder]").forEach((btn) => {
      btn.addEventListener("click", () => store.selectFolder(btn.dataset.folder));
    });
    container.querySelectorAll("[data-select-file]").forEach((row) => {
      row.addEventListener("click", (e) => {
        if (e.target.closest("button")) return;
        store.selectFile(row.dataset.selectFile);
      });
    });
    container.querySelectorAll("[data-open-editor]").forEach((btn) => {
      btn.addEventListener("click", () => store.openFileInEditor(btn.dataset.openEditor));
    });
  }

  globalScope.ITCS = globalScope.ITCS || {};
  globalScope.ITCS.Apps = globalScope.ITCS.Apps || {};
  globalScope.ITCS.Apps.file = renderFileApp;
})(window);
