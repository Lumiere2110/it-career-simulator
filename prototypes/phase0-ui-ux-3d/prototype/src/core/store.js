(function (globalScope) {
  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function createStore(scenarioData, eventBus) {
    const files = {};
    for (const [path, file] of Object.entries(scenarioData.INITIAL_FILES)) {
      files[path] = {
        ...clone(file),
        content: file.originalContent,
        draftContent: file.originalContent,
        dirty: false
      };
    }

    const state = {
      mode: "office", // "office" | "desktop"
      cameraAnchor: "cam_desk", // "cam_desk" | "cam_mentor" | "cam_whiteboard" | "cam_pc_focus"
      layoutMode: "single", // "single" | "split"
      primaryApp: "chat",
      secondaryApp: "task",
      activeChannelId: "dev-onboarding",
      activeMailId: "mail-1",
      activeTicketId: "OPS-104",
      activeDocId: "runbook-502",
      selectedFolder: "infra",
      selectedFilePath: "infra/nginx.conf",
      openEditorTabs: ["infra/nginx.conf", "infra/ports.yaml"],
      activeEditorFile: "infra/nginx.conf",
      editorDiffMode: false,
      editorHighlightLine: null,
      files,
      channels: clone(scenarioData.INITIAL_CHANNELS),
      mails: clone(scenarioData.INITIAL_MAILS),
      terminalLogs: [
        {
          cmd: "",
          out: "WorkOS Terminal — プロジェクトディレクトリ: ~/projects/order-portal\n「help」または下のコマンド候補をクリックして調査を開始できます。",
          tone: "normal"
        }
      ],
      sqlQuery: "SELECT id, customer_name, status, total_yen\nFROM orders\nWHERE status = 'pending';",
      sqlResult: null,
      networkLastCheck: null,
      revealedHints: [],
      demo: {
        active: false,
        stepIndex: 0,
        playing: false
      },
      ticket: {
        id: "OPS-104",
        title: "注文一覧APIの502エラー調査と復旧",
        status: "in_progress", // "in_progress" | "changes_requested" | "approved"
        assignee: "あなた",
        reviewer: "佐藤（シニアエンジニア）",
        purpose: "ステージング環境の注文一覧APIで発生している502 Bad Gatewayの原因を特定し、設定を修正して正常応答を確認する。",
        acceptanceCriteria: {
          ac_diagnose: false,
          ac_fix_port: false,
          ac_verify_http: false,
          ac_check_sql: false
        }
      },
      review: {
        submissionCount: 0,
        form: {
          cause: "",
          action: "",
          verification: ""
        },
        latestReview: null
      }
    };

    const subscribers = new Set();

    function notify() {
      for (const fn of subscribers) fn(state);
    }

    function isNginxPortFixed() {
      const content = state.files["infra/nginx.conf"].content;
      return /proxy_pass\s+http:\/\/order-api:8080;/.test(content);
    }

    function hasRequestIdHeader() {
      const content = state.files["infra/nginx.conf"].content;
      return /proxy_set_header\s+X-Request-ID\s+\$request_id;/.test(content);
    }

    function checkAcceptanceAuto() {
      state.ticket.acceptanceCriteria.ac_fix_port = isNginxPortFixed();
    }

    const actions = {
      subscribe(fn) {
        subscribers.add(fn);
        return () => subscribers.delete(fn);
      },

      getState() {
        return state;
      },

      isNginxPortFixed,
      hasRequestIdHeader,

      setCamera(anchorId) {
        state.cameraAnchor = anchorId;
        if (anchorId === "cam_pc_focus") {
          state.mode = "desktop";
        } else {
          state.mode = "office";
        }
        eventBus.emit("office.camera.select", { anchorId });
        notify();
      },

      enterDesktop(targetAppId) {
        state.cameraAnchor = "cam_pc_focus";
        state.mode = "desktop";
        if (targetAppId) {
          state.primaryApp = targetAppId;
        }
        eventBus.emit("office.camera.select", { anchorId: "cam_pc_focus" });
        notify();
      },

      returnToOffice() {
        state.demo.active = false;
        state.demo.playing = false;
        state.mode = "office";
        state.cameraAnchor = "cam_desk";
        eventBus.emit("office.camera.select", { anchorId: "cam_desk" });
        notify();
      },

      setLayoutMode(layoutMode) {
        state.layoutMode = layoutMode === "split" ? "split" : "single";
        if (state.layoutMode === "split" && state.secondaryApp === state.primaryApp) {
          state.secondaryApp = state.primaryApp === "task" ? "editor" : "task";
        }
        notify();
      },

      openApp(appId, options) {
        const opts = options || {};
        if (state.mode !== "desktop") {
          state.mode = "desktop";
          state.cameraAnchor = "cam_pc_focus";
        }
        const pane = opts.pane || (state.layoutMode === "split" && opts.preferSecondary ? "secondary" : "primary");
        if (pane === "secondary") {
          state.layoutMode = "split";
          state.secondaryApp = appId;
        } else {
          state.primaryApp = appId;
        }

        if (appId === "chat") {
          const ch = state.channels.find((c) => c.id === state.activeChannelId);
          if (ch) ch.unread = 0;
        }
        if (appId === "mail") {
          const mail = state.mails.find((m) => m.id === state.activeMailId);
          if (mail) mail.unread = false;
        }
        if (appId === "network") {
          state.ticket.acceptanceCriteria.ac_diagnose = true;
        }

        eventBus.emit("desktop.app.open", { appId, pane, target: opts });
        notify();
      },

      openDeepLink(linkType, targetValue) {
        if (linkType === "ticket") {
          state.activeTicketId = targetValue || "OPS-104";
          actions.openApp("task");
          return;
        }
        if (linkType === "file") {
          const [filePath, linePart] = String(targetValue).split("#L");
          actions.openFileInEditor(filePath, linePart ? Number(linePart) : null);
          return;
        }
        if (linkType === "app") {
          actions.openApp(targetValue);
          return;
        }
        if (linkType === "doc") {
          state.activeDocId = targetValue;
          actions.openApp("docs");
          return;
        }
      },

      selectChannel(channelId) {
        state.activeChannelId = channelId;
        const ch = state.channels.find((c) => c.id === channelId);
        if (ch) ch.unread = 0;
        notify();
      },

      sendChatMessage(text) {
        const trimmed = (text || "").trim();
        if (!trimmed) return;
        const ch = state.channels.find((c) => c.id === state.activeChannelId);
        if (!ch) return;
        ch.messages.push({
          id: "m_" + Date.now(),
          author: "あなた",
          self: true,
          time: "09:43",
          text: trimmed
        });
        eventBus.emit("chat.message.send", { channelId: ch.id, text: trimmed });

        // 初心者向けの自然な短い返信（長文にしない）
        if (/了解|確認|見てみ/.test(trimmed)) {
          ch.messages.push({
            id: "m_reply_" + Date.now(),
            author: "佐藤（シニアエンジニア）",
            self: false,
            time: "09:43",
            text: "ありがとうございます！まずは [[app:network|ネットワーク管理]] か [[app:terminal|ターミナル]] で状況を見てみてください。"
          });
        } else if (/分から|迷|教え/.test(trimmed)) {
          ch.messages.push({
            id: "m_reply_" + Date.now(),
            author: "佐藤（シニアエンジニア）",
            self: false,
            time: "09:43",
            text: "大丈夫ですよ。上の「上司の実演を見る」を押してもらえれば、実際の画面を動かしながら説明しますね。"
          });
        }
        notify();
      },

      selectMail(mailId) {
        state.activeMailId = mailId;
        const mail = state.mails.find((m) => m.id === mailId);
        if (mail) mail.unread = false;
        notify();
      },

      selectFolder(folder) {
        state.selectedFolder = folder;
        const first = Object.values(state.files).find((f) => f.folder === folder);
        if (first) state.selectedFilePath = first.path;
        notify();
      },

      selectFile(path) {
        if (state.files[path]) {
          state.selectedFilePath = path;
          notify();
        }
      },

      openFileInEditor(path, highlightLine) {
        if (!state.files[path]) return;
        if (!state.openEditorTabs.includes(path)) {
          state.openEditorTabs.push(path);
        }
        state.activeEditorFile = path;
        state.editorDiffMode = false;
        state.editorHighlightLine = highlightLine || null;
        actions.openApp("editor");
      },

      updateEditorDraft(path, newText) {
        const file = state.files[path];
        if (!file) return;
        file.draftContent = newText;
        file.dirty = file.draftContent !== file.content;
        notify();
      },

      saveEditorFile(path) {
        const file = state.files[path];
        if (!file) return false;
        file.content = file.draftContent;
        file.dirty = false;
        file.updatedAt = "09:45";
        checkAcceptanceAuto();
        eventBus.emit("editor.file.save", { path, content: file.content });
        notify();
        return true;
      },

      revertEditorFile(path) {
        const file = state.files[path];
        if (!file) return;
        file.draftContent = file.content;
        file.dirty = false;
        notify();
      },

      toggleEditorDiff() {
        state.editorDiffMode = !state.editorDiffMode;
        notify();
      },

      insertRequestIdHelper() {
        const file = state.files["infra/nginx.conf"];
        if (!file) return;
        if (/X-Request-ID/.test(file.draftContent)) return;
        file.draftContent = file.draftContent.replace(
          "proxy_connect_timeout 5s;",
          "proxy_connect_timeout 5s;\n      proxy_set_header X-Request-ID $request_id;"
        );
        file.dirty = file.draftContent !== file.content;
        state.editorHighlightLine = 20;
        notify();
      },

      executeTerminalCommand(rawCommand) {
        const cmd = (rawCommand || "").trim();
        if (!cmd) return;
        eventBus.emit("terminal.command.execute", { command: cmd, cwd: "~/projects/order-portal" });

        let out = "";
        let tone = "normal";
        const fixed = isNginxPortFixed();

        if (cmd === "clear") {
          state.terminalLogs = [];
          notify();
          return;
        } else if (cmd === "help") {
          out = [
            "利用可能なコマンド:",
            "  ls                              ファイル一覧を表示",
            "  systemctl status order-api      APIサービスの稼働ポート確認",
            "  curl -i http://localhost/api/orders  注文APIのHTTP応答確認",
            "  git diff                        設定ファイルの変更差分確認",
            "  npm test                        API結合テストの実行",
            "  clear                           画面クリア"
          ].join("\n");
        } else if (cmd === "ls") {
          out = "docs/  infra/  sql/  src/";
        } else if (cmd.startsWith("systemctl status")) {
          state.ticket.acceptanceCriteria.ac_diagnose = true;
          out = [
            "● order-api.service - Order API Service",
            "   Loaded: loaded (/etc/systemd/system/order-api.service)",
            "   Active: active (running)",
            "   Listen: 0.0.0.0:8080 (正常稼働中)"
          ].join("\n");
          tone = "ok";
        } else if (cmd.startsWith("curl")) {
          state.ticket.acceptanceCriteria.ac_diagnose = true;
          if (fixed) {
            state.ticket.acceptanceCriteria.ac_verify_http = true;
            const reqHeader = hasRequestIdHeader() ? "\nX-Request-ID: req-9f21a04c" : "";
            out =
              "HTTP/1.1 200 OK" +
              reqHeader +
              '\nContent-Type: application/json\n\n{"status":"ok","totalOrders":5,"pendingOrders":2}';
            tone = "ok";
          } else {
            out = [
              "HTTP/1.1 502 Bad Gateway",
              "Server: nginx/1.24",
              "",
              "[nginx error] connect() failed (111: Connection refused) while connecting to upstream http://order-api:8081"
            ].join("\n");
            tone = "err";
          }
        } else if (cmd === "git diff") {
          const file = state.files["infra/nginx.conf"];
          if (file.content === file.originalContent) {
            out = "（保存済みの変更差分はありません）";
          } else {
            const origLines = file.originalContent.split("\n");
            const currLines = file.content.split("\n");
            const diffLines = ["--- a/infra/nginx.conf", "+++ b/infra/nginx.conf"];
            const max = Math.max(origLines.length, currLines.length);
            for (let i = 0; i < max; i++) {
              if (origLines[i] !== currLines[i]) {
                if (origLines[i] !== undefined) diffLines.push("- " + origLines[i]);
                if (currLines[i] !== undefined) diffLines.push("+ " + currLines[i]);
              }
            }
            out = diffLines.join("\n");
          }
        } else if (cmd === "npm test") {
          if (fixed) {
            state.ticket.acceptanceCriteria.ac_verify_http = true;
            out = [
              "PASS tests/orders.api.test.js",
              "  ✓ GET /api/orders returns 200 OK (18 ms)",
              "  ✓ Proxy upstream matches order-api:8080 (4 ms)",
              "Test Suites: 1 passed, 1 total"
            ].join("\n");
            tone = "ok";
          } else {
            out = [
              "FAIL tests/orders.api.test.js",
              "  ✕ GET /api/orders expected 200 OK, received 502 Bad Gateway",
              "  ヒント: infra/nginx.conf の転送先ポートを確認してください"
            ].join("\n");
            tone = "err";
          }
        } else {
          out = `command not found: ${cmd}\n「help」で使えるコマンドを確認できます。`;
          tone = "err";
        }

        state.terminalLogs.push({ cmd, out, tone });
        notify();
      },

      executeSqlQuery(queryText) {
        const q = (queryText || "").trim();
        state.sqlQuery = q;
        eventBus.emit("sql.query.execute", { query: q, database: "order_db" });

        const lower = q.toLowerCase();
        if (!lower.startsWith("select")) {
          state.sqlResult = {
            error: "この環境は読み取り確認モードです。SELECT文でデータを確認してください。",
            columns: [],
            rows: []
          };
          notify();
          return;
        }

        let tableKey = "orders";
        if (lower.includes("from products")) tableKey = "products";
        else if (lower.includes("from service_logs")) tableKey = "service_logs";

        const table = scenarioData.SQL_TABLES[tableKey];
        let rows = table.rows.slice();

        if (tableKey === "orders" && lower.includes("pending")) {
          rows = rows.filter((r) => r.status === "pending");
          state.ticket.acceptanceCriteria.ac_check_sql = true;
        } else if (tableKey === "orders" && lower.includes("completed")) {
          rows = rows.filter((r) => r.status === "completed");
        }

        if (lower.includes("count(")) {
          state.sqlResult = {
            error: null,
            elapsedMs: 9,
            columns: ["count"],
            rows: [{ count: rows.length }]
          };
          if (tableKey === "orders" && lower.includes("pending")) {
            state.ticket.acceptanceCriteria.ac_check_sql = true;
          }
        } else {
          state.sqlResult = {
            error: null,
            elapsedMs: 12,
            columns: table.columns,
            rows
          };
        }
        notify();
      },

      runNetworkHealthCheck() {
        state.ticket.acceptanceCriteria.ac_diagnose = true;
        const fixed = isNginxPortFixed();
        if (fixed) {
          state.ticket.acceptanceCriteria.ac_verify_http = true;
          state.networkLastCheck = {
            ok: true,
            status: "200 OK",
            message: "Nginx (:80) → Order API (:8080) → PostgreSQL (:5432) すべて正常疎通しました。",
            time: "09:46"
          };
        } else {
          state.networkLastCheck = {
            ok: false,
            status: "502 Bad Gateway",
            message: "Nginx が order-api:8081 へ転送を試みましたが接続拒否されました（Order APIは :8080 で稼働中）。",
            time: "09:44"
          };
        }
        eventBus.emit("network.healthcheck.run", { environment: "staging-order-cluster", ok: fixed });
        notify();
      },

      revealHint(stage) {
        if (!state.revealedHints.includes(stage)) {
          state.revealedHints.push(stage);
          eventBus.emit("help.hint.reveal", { ticketId: state.ticket.id, stage });
          notify();
        }
      },

      selectDoc(docId) {
        state.activeDocId = docId;
        notify();
      },

      updateReviewForm(field, value) {
        state.review.form[field] = value;
        notify();
      },

      fillSampleReport() {
        state.review.form.cause = "infra/nginx.conf の転送先ポートが8081になっており、Order APIの実稼働ポート8080と不一致だった。";
        state.review.form.action = "proxy_pass の転送先を http://order-api:8080; に修正した。";
        state.review.form.verification = "ヘルスチェックとcurlで200 OKを確認し、SQL管理で保留中（pending）の注文が2件であることを確認した。";
        notify();
      },

      submitWork() {
        checkAcceptanceAuto();
        const ac = state.ticket.acceptanceCriteria;
        const allBaseReady = ac.ac_fix_port && ac.ac_verify_http && ac.ac_check_sql;
        if (!allBaseReady) {
          return { ok: false, reason: "提出前チェックの未完了項目を確認してください。" };
        }

        state.review.submissionCount += 1;
        eventBus.emit("work.submission.create", {
          ticketId: state.ticket.id,
          summary: clone(state.review.form)
        });

        const hasHeader = hasRequestIdHeader();
        const ch = state.channels.find((c) => c.id === "dev-onboarding");

        if (!hasHeader) {
          state.ticket.status = "changes_requested";
          state.review.latestReview = {
            reviewId: "rev_" + state.review.submissionCount,
            decision: "changes_requested",
            reviewer: "佐藤（シニアエンジニア）",
            summary: "原因特定と8080ポート修正は的確です！今後の障害追跡をしやすくするため、1点だけヘッダー転送設定を追加して再提出してください。",
            comments: [
              {
                id: "c_1",
                severity: "good",
                target: { path: "infra/nginx.conf", line: 18 },
                message: "転送先ポート 8080 への修正と200 OK確認、問題ありません。"
              },
              {
                id: "c_2",
                severity: "must_fix",
                target: { path: "infra/nginx.conf", line: 19 },
                message: "障害調査用の追跡IDを渡すため、`proxy_set_header X-Request-ID $request_id;` を追記しましょう。"
              }
            ]
          };
          if (ch) {
            ch.unread += 1;
            ch.messages.push({
              id: "m_rev_" + Date.now(),
              author: "佐藤（シニアエンジニア）",
              self: false,
              time: "09:48",
              text: "[[ticket:OPS-104|OPS-104]] のレビューを入れました！ポート修正バッチリです。1点だけ改善コメントを入れたので [[app:review|提出・レビュー画面]] を確認お願いします。"
            });
          }
        } else {
          state.ticket.status = "approved";
          state.review.latestReview = {
            reviewId: "rev_" + state.review.submissionCount,
            decision: "approved",
            reviewer: "佐藤（シニアエンジニア）",
            summary: "X-Request-IDの追記も含めて確認しました。問題ないため承認・クローズとします。お疲れさまでした！",
            comments: [
              {
                id: "c_ok_1",
                severity: "good",
                target: { path: "infra/nginx.conf", line: 18 },
                message: "ポート不整合の解消および追跡ヘッダー追加を確認しました。本番反映の準備も万全です。"
              }
            ]
          };
          if (ch) {
            ch.unread += 1;
            ch.messages.push({
              id: "m_app_" + Date.now(),
              author: "佐藤（シニアエンジニア）",
              self: false,
              time: "09:52",
              text: "[[ticket:OPS-104|OPS-104]] の再提出を確認して承認しました。最初の障害調査、丁寧な対応ありがとうございます！"
            });
          }
        }

        notify();
        return { ok: true, decision: state.review.latestReview.decision };
      },

      setDemoState(patch) {
        Object.assign(state.demo, patch);
        eventBus.emit("demo.step.change", {
          demoId: "demo_ops_104",
          stepIndex: state.demo.stepIndex,
          mode: state.demo.active ? (state.demo.playing ? "play" : "pause") : "handoff"
        });
        notify();
      }
    };

    return actions;
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { createStore };
  }
  if (globalScope) {
    globalScope.ITCS = globalScope.ITCS || {};
    globalScope.ITCS.createStore = createStore;
  }
})(typeof window !== "undefined" ? window : globalThis);
