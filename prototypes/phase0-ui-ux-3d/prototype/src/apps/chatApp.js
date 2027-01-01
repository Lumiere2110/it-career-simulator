(function (globalScope) {
  function renderChatApp(container, store) {
    const state = store.getState();
    const { escapeHtml, renderRichText } = globalScope.ITCS.Help;
    const activeChannel = state.channels.find((c) => c.id === state.activeChannelId) || state.channels[0];

    container.innerHTML = `
      <div class="app-split-view">
        <div class="app-sidebar">
          <div class="app-sidebar-title">チャンネル / DM</div>
          ${state.channels
            .map(
              (ch) => `
            <button type="button" class="sidebar-item ${ch.id === activeChannel.id ? "active" : ""}" data-channel-id="${ch.id}">
              <span>${escapeHtml(ch.name)}</span>
              ${ch.unread > 0 ? `<span class="badge badge-err">${ch.unread}</span>` : ""}
            </button>
          `
            )
            .join("")}
        </div>
        <div class="app-main">
          <div class="chat-messages" id="chat-messages-list">
            ${activeChannel.messages
              .map(
                (msg) => `
              <div class="chat-msg ${msg.self ? "self" : ""}">
                <div class="chat-msg-meta">
                  <span class="chat-msg-author">${escapeHtml(msg.author)}</span>
                  <span class="chat-msg-time">${escapeHtml(msg.time)}</span>
                </div>
                <p class="chat-msg-text">${renderRichText(msg.text)}</p>
              </div>
            `
              )
              .join("")}
          </div>

          <div class="chat-composer">
            <div class="quick-chips">
              <button type="button" class="chip-btn" data-quick-msg="了解しました、OPS-104を確認します！">了解しました、確認します</button>
              <button type="button" class="chip-btn" data-quick-msg="調査の手順が分からないので教えていただけますか？">手順を質問する</button>
              <button type="button" class="chip-btn" data-quick-msg="修正と確認が完了したのでレビュー依頼を出しました！">レビュー依頼を連絡</button>
            </div>
            <form class="composer-row" data-chat-form>
              <input type="text" class="text-input" placeholder="${escapeHtml(activeChannel.name)} へメッセージを入力..." />
              <button type="submit" class="btn btn-primary">送信</button>
            </form>
          </div>
        </div>
      </div>
    `;

    container.querySelectorAll("[data-channel-id]").forEach((btn) => {
      btn.addEventListener("click", () => store.selectChannel(btn.dataset.channelId));
    });

    container.querySelectorAll("[data-quick-msg]").forEach((btn) => {
      btn.addEventListener("click", () => store.sendChatMessage(btn.dataset.quickMsg));
    });

    const form = container.querySelector("[data-chat-form]");
    const input = form.querySelector("input");
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!input.value.trim()) return;
      store.sendChatMessage(input.value);
    });

    const listEl = container.querySelector("#chat-messages-list");
    if (listEl) listEl.scrollTop = listEl.scrollHeight;
  }

  globalScope.ITCS = globalScope.ITCS || {};
  globalScope.ITCS.Apps = globalScope.ITCS.Apps || {};
  globalScope.ITCS.Apps.chat = renderChatApp;
})(window);
