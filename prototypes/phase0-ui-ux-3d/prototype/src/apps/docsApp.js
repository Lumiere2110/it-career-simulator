(function (globalScope) {
  function renderDocsApp(container, store, helpers) {
    const state = store.getState();
    const { escapeHtml, renderRichText } = globalScope.ITCS.Help;
    const articles = helpers.scenarioData.DOCS_ARTICLES;
    const glossary = helpers.scenarioData.GLOSSARY;
    const isGlossaryTab = state.activeDocId === "__glossary__";
    const activeArticle = articles.find((a) => a.id === state.activeDocId) || articles[0];

    container.innerHTML = `
      <div class="app-split-view">
        <div class="app-sidebar">
          <div class="app-sidebar-title">社内Wiki・技術資料</div>
          ${articles
            .map(
              (a) => `
            <button type="button" class="sidebar-item ${!isGlossaryTab && a.id === activeArticle.id ? "active" : ""}" data-doc-id="${a.id}">
              <span>📘 ${escapeHtml(a.title)}</span>
            </button>
          `
            )
            .join("")}
          <div class="app-sidebar-title" style="margin-top:8px;">初心者リファレンス</div>
          <button type="button" class="sidebar-item ${isGlossaryTab ? "active" : ""}" data-doc-id="__glossary__">
            <span>📖 IT業務 用語解説一覧</span>
          </button>
        </div>

        <div class="app-main">
          ${
            isGlossaryTab
              ? `
            <h3 style="margin:0;">IT業務 用語解説一覧</h3>
            <p style="margin:0; font-size:13px; color:var(--text-secondary);">画面上の青い破線の用語をクリックしても、同じ解説をその場で確認できます。</p>
            ${Object.values(glossary)
              .map(
                (item) => `
              <div class="ticket-card-section">
                <h4 style="color:var(--brand-primary); font-size:14px;">${escapeHtml(item.term)}</h4>
                <p style="margin:0 0 6px;">${escapeHtml(item.short)}</p>
                <div class="glossary-example">${escapeHtml(item.example)}</div>
              </div>
            `
              )
              .join("")}
          `
              : `
            <div>
              <span class="badge badge-info">${escapeHtml(activeArticle.category)}</span>
              <h3 style="margin:6px 0 4px;">${escapeHtml(activeArticle.title)}</h3>
              <p style="margin:0; color:var(--text-secondary); font-size:13px;">${escapeHtml(activeArticle.summary)}</p>
            </div>
            ${activeArticle.sections
              .map(
                (sec) => `
              <div class="ticket-card-section">
                <h4>${escapeHtml(sec.heading)}</h4>
                <p style="margin:0;">${renderRichText(sec.text)}</p>
              </div>
            `
              )
              .join("")}
          `
          }
        </div>
      </div>
    `;

    container.querySelectorAll("[data-doc-id]").forEach((btn) => {
      btn.addEventListener("click", () => store.selectDoc(btn.dataset.docId));
    });
  }

  globalScope.ITCS = globalScope.ITCS || {};
  globalScope.ITCS.Apps = globalScope.ITCS.Apps || {};
  globalScope.ITCS.Apps.docs = renderDocsApp;
})(window);
