(function (globalScope) {
  function initOffice3D(store, onStartDemoFromOffice) {
    const appRoot = document.getElementById("app-root");
    const viewport = document.getElementById("office-viewport");
    const monitorEl = document.getElementById("scene-monitor");
    const mentorEl = document.getElementById("scene-mentor");
    const wbEl = document.getElementById("scene-whiteboard");
    const wbCard = document.getElementById("whiteboard-context-card");
    const camButtons = Array.from(document.querySelectorAll(".cam-btn"));

    // 微細な着席視線パララックス（酔いや不要な移動を生まない ±10px 以内）
    viewport.addEventListener("mousemove", (e) => {
      const state = store.getState();
      if (state.mode !== "office" || state.cameraAnchor !== "cam_desk") return;
      const rect = viewport.getBoundingClientRect();
      const nx = (e.clientX - rect.left) / rect.width - 0.5;
      const ny = (e.clientY - rect.top) / rect.height - 0.5;
      appRoot.style.setProperty("--parallax-x", `${(-nx * 14).toFixed(1)}px`);
      appRoot.style.setProperty("--parallax-y", `${(-ny * 8).toFixed(1)}px`);
    });

    camButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        store.setCamera(btn.dataset.cam);
      });
    });

    document.getElementById("enter-pc-btn").addEventListener("click", () => {
      store.enterDesktop();
    });

    monitorEl.addEventListener("click", () => store.enterDesktop());
    monitorEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        store.enterDesktop();
      }
    });

    mentorEl.addEventListener("click", (e) => {
      if (e.target.closest("button")) return;
      store.setCamera("cam_mentor");
    });

    wbEl.addEventListener("click", () => store.setCamera("cam_whiteboard"));

    document.getElementById("office-back-desk-btn").addEventListener("click", () => {
      store.setCamera("cam_desk");
    });
    document.getElementById("wb-back-desk-btn").addEventListener("click", () => {
      store.setCamera("cam_desk");
    });
    document.getElementById("wb-open-pc-btn").addEventListener("click", () => {
      store.enterDesktop("task");
    });
    document.getElementById("office-start-demo-btn").addEventListener("click", () => {
      store.enterDesktop("network");
      if (typeof onStartDemoFromOffice === "function") {
        setTimeout(() => onStartDemoFromOffice(), 380);
      }
    });

    // 操作ガイドモーダル
    const guideModal = document.getElementById("guide-modal");
    document.getElementById("office-help-btn").addEventListener("click", () => {
      guideModal.classList.remove("hidden");
    });
    document.getElementById("close-guide-btn").addEventListener("click", () => {
      guideModal.classList.add("hidden");
    });
    document.getElementById("guide-ok-btn").addEventListener("click", () => {
      guideModal.classList.add("hidden");
    });

    function render(state) {
      appRoot.classList.toggle("mode-office", state.mode === "office");
      appRoot.classList.toggle("mode-desktop", state.mode === "desktop");
      appRoot.setAttribute("data-camera", state.cameraAnchor);

      document.getElementById("desktop-layer").setAttribute("aria-hidden", state.mode !== "desktop" ? "true" : "false");

      camButtons.forEach((btn) => {
        const active = btn.dataset.cam === state.cameraAnchor;
        btn.classList.toggle("active", active);
        btn.setAttribute("aria-selected", active ? "true" : "false");
      });

      wbCard.classList.toggle("hidden", state.cameraAnchor !== "cam_whiteboard");

      // 3Dモニター・ホワイトボード・上司セリフへ実務状態をリアルタイム同期
      const unreadChat = state.channels.reduce((sum, c) => sum + (c.unread || 0), 0);
      const unreadMail = state.mails.filter((m) => m.unread).length;
      const statusLabelMap = {
        in_progress: "対応中",
        changes_requested: "要修正（差し戻し）",
        approved: "承認・完了"
      };
      const statusText = statusLabelMap[state.ticket.status] || "対応中";

      document.getElementById("office-task-status").textContent = `担当中: OPS-104（${statusText}）`;
      document.getElementById("wb-ops104-status").textContent = statusText;
      document.getElementById("preview-ticket-status").textContent = `注文一覧APIの502エラー調査（${statusText}）`;

      const chatBadge = document.getElementById("preview-chat-badge");
      chatBadge.textContent = unreadChat > 0 ? `社内チャット 未読 ${unreadChat}` : "社内チャット 既読";
      chatBadge.className = "preview-chip " + (unreadChat > 0 ? "info" : "ok");

      const mailBadge = document.getElementById("preview-mail-badge");
      mailBadge.textContent = unreadMail > 0 ? `監視アラート ${unreadMail}` : "メール確認済";
      mailBadge.className = "preview-chip " + (unreadMail > 0 ? "warn" : "ok");

      const rackLed = document.getElementById("rack-alert-led");
      rackLed.className = "led " + (store.isNginxPortFixed() ? "green" : "amber");

      const speechEl = document.getElementById("mentor-office-speech-text");
      if (state.ticket.status === "approved") {
        speechEl.textContent = "OPS-104の対応お疲れさま！原因特定から修正までとてもスムーズだったよ。";
      } else if (state.ticket.status === "changes_requested") {
        speechEl.textContent = "提出ありがとう！1点だけレビューコメントを入れたから、PCの提出画面を見てみてね。";
      } else {
        speechEl.textContent = "おはよう！OPS-104をチャットで共有したよ。まずはPC画面を開いて確認してみて。";
      }
    }

    return { render };
  }

  globalScope.ITCS = globalScope.ITCS || {};
  globalScope.ITCS.initOffice3D = initOffice3D;
})(window);
