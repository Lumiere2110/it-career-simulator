(function (globalScope) {
  function renderMailApp(container, store) {
    const state = store.getState();
    const { escapeHtml, renderRichText } = globalScope.ITCS.Help;
    const activeMail = state.mails.find((m) => m.id === state.activeMailId) || state.mails[0];

    container.innerHTML = `
      <div class="app-split-view">
        <div class="app-sidebar">
          <div class="app-sidebar-title">受信トレイ (${state.mails.length})</div>
          ${state.mails
            .map(
              (mail) => `
            <button type="button" class="sidebar-item mail-list-item ${mail.id === activeMail.id ? "active" : ""}" data-mail-id="${mail.id}">
              <span class="mail-subject-line">${mail.unread ? "● " : ""}${escapeHtml(mail.subject)}</span>
              <span class="mail-meta-line">${escapeHtml(mail.from)} ・ ${escapeHtml(mail.time)}</span>
            </button>
          `
            )
            .join("")}
        </div>
        <div class="app-main">
          <div class="mail-header-box">
            <h3>${escapeHtml(activeMail.subject)}</h3>
            <div class="mail-meta-line">差出人: ${escapeHtml(activeMail.from)}　|　受信時刻: ${escapeHtml(activeMail.time)}</div>
          </div>
          <div class="mail-body">${renderRichText(activeMail.body)}</div>
        </div>
      </div>
    `;

    container.querySelectorAll("[data-mail-id]").forEach((btn) => {
      btn.addEventListener("click", () => store.selectMail(btn.dataset.mailId));
    });
  }

  globalScope.ITCS = globalScope.ITCS || {};
  globalScope.ITCS.Apps = globalScope.ITCS.Apps || {};
  globalScope.ITCS.Apps.mail = renderMailApp;
})(window);
