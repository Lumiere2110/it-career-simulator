(function (globalScope) {
  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // 本文中の [[term:id|label]] と [[ticket/file/app/doc:target|label]] をクリック可能要素へ変換
  function renderRichText(text) {
    const escaped = escapeHtml(text);
    return escaped.replace(/\[\[(term|ticket|file|app|doc):([^|\]]+)\|([^\]]+)\]\]/g, (_, type, target, label) => {
      if (type === "term") {
        return `<span class="glossary-term" role="button" tabindex="0" data-term="${target}">${label}</span>`;
      }
      return `<button type="button" class="deep-link" data-link-type="${type}" data-link-target="${target}">${label}</button>`;
    });
  }

  function showToast(message, tone) {
    const container = document.getElementById("toast-container");
    if (!container) return;
    const el = document.createElement("div");
    el.className = "toast" + (tone ? " " + tone : "");
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 3200);
  }

  function initHelpSystem(store, scenarioData, onStartDemo) {
    const popover = document.getElementById("glossary-popover");
    const drawer = document.getElementById("help-drawer");
    const drawerBody = document.getElementById("hint-drawer-body");

    function closePopover() {
      popover.classList.add("hidden");
    }

    function openGlossary(termKey, anchorEl) {
      const entry = scenarioData.GLOSSARY[termKey];
      if (!entry) return;
      document.getElementById("glossary-term-title").textContent = "📖 " + entry.term;
      document.getElementById("glossary-term-short").textContent = entry.short;
      document.getElementById("glossary-term-example").textContent = entry.example;

      popover.classList.remove("hidden");

      const rect = anchorEl ? anchorEl.getBoundingClientRect() : { left: 100, bottom: 100 };
      const popRect = popover.getBoundingClientRect();
      const left = Math.min(Math.max(12, rect.left), window.innerWidth - popRect.width - 12);
      const top = rect.bottom + 8 + popRect.height > window.innerHeight
        ? Math.max(54, rect.top - popRect.height - 8)
        : rect.bottom + 8;
      popover.style.left = `${left}px`;
      popover.style.top = `${top}px`;
    }

    document.getElementById("close-glossary-btn").addEventListener("click", closePopover);
    document.getElementById("glossary-open-docs-btn").addEventListener("click", () => {
      closePopover();
      store.openApp("docs");
    });

    document.getElementById("topbar-hint-btn").addEventListener("click", () => {
      drawer.classList.toggle("hidden");
      renderHints(store.getState());
    });
    document.getElementById("close-hint-btn").addEventListener("click", () => {
      drawer.classList.add("hidden");
    });
    document.getElementById("drawer-start-demo-btn").addEventListener("click", () => {
      drawer.classList.add("hidden");
      if (typeof onStartDemo === "function") onStartDemo();
    });

    // イベント委譲：用語クリックとディープリンクを全画面で一元処理
    document.addEventListener("click", (e) => {
      const termEl = e.target.closest(".glossary-term");
      if (termEl) {
        e.stopPropagation();
        openGlossary(termEl.dataset.term, termEl);
        return;
      }

      const linkEl = e.target.closest(".deep-link");
      if (linkEl) {
        e.stopPropagation();
        closePopover();
        store.openDeepLink(linkEl.dataset.linkType, linkEl.dataset.linkTarget);
        return;
      }

      if (!e.target.closest("#glossary-popover")) {
        closePopover();
      }
    });

    function renderHints(state) {
      drawerBody.innerHTML = scenarioData.PROGRESSIVE_HINTS.map((hint) => {
        const revealed = state.revealedHints.includes(hint.stage);
        const canUnlock = hint.stage === 1 || state.revealedHints.includes(hint.stage - 1);
        return `
          <div class="hint-card ${revealed ? "revealed" : ""}">
            <div class="hint-card-head">
              <span>${escapeHtml(hint.title)}</span>
              ${
                revealed
                  ? '<span class="badge badge-ok">開示済</span>'
                  : `<button type="button" class="btn btn-secondary btn-xs" data-unlock-hint="${hint.stage}" ${canUnlock ? "" : "disabled"}>開く</button>`
              }
            </div>
            ${
              revealed
                ? `<p>${escapeHtml(hint.body)}</p>`
                : `<p>${canUnlock ? "クリックするとこの段階のヒントを表示します。" : "前の段階を開くと利用できます。"}</p>`
            }
          </div>
        `;
      }).join("");

      drawerBody.querySelectorAll("[data-unlock-hint]").forEach((btn) => {
        btn.addEventListener("click", () => {
          store.revealHint(Number(btn.dataset.unlockHint));
        });
      });
    }

    return {
      renderHints,
      closePopover,
      closeDrawer: () => drawer.classList.add("hidden")
    };
  }

  globalScope.ITCS = globalScope.ITCS || {};
  globalScope.ITCS.Help = {
    escapeHtml,
    renderRichText,
    showToast,
    initHelpSystem
  };
})(window);
