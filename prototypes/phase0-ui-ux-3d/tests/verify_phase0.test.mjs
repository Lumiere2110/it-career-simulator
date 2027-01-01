import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");

const ScenarioData = require(path.join(rootDir, "prototype/src/data/scenarioData.js"));
const { createEventBus } = require(path.join(rootDir, "prototype/src/core/eventBus.js"));
const { createStore } = require(path.join(rootDir, "prototype/src/core/store.js"));

test("Phase 0 設計ドキュメント4種とプロトタイプ本体が存在する", () => {
  const requiredFiles = [
    "README.md",
    "docs/01_screen_transitions.md",
    "docs/02_wireframes.md",
    "docs/03_ui_ux_specification.md",
    "docs/04_codex_interface_proposal.md",
    "prototype/index.html",
    "prototype/styles/tokens.css",
    "prototype/styles/office3d.css",
    "prototype/styles/desktop.css",
    "prototype/styles/apps.css"
  ];
  for (const rel of requiredFiles) {
    const full = path.join(rootDir, rel);
    assert.ok(fs.existsSync(full), `Missing required file: ${rel}`);
    assert.ok(fs.statSync(full).size > 200, `File unexpectedly small: ${rel}`);
  }
});

test("担当範囲の全10アプリ（連絡3・開発5・提出/資料2）が定義されている", () => {
  const ids = ScenarioData.APPS.map((a) => a.id);
  const expected = ["chat", "mail", "task", "file", "editor", "terminal", "sql", "network", "review", "docs"];
  assert.deepEqual(ids, expected);
});

test("上司実演ステップは長文一括表示を避け、全ステップ短文同期キャプション（80文字以内）である", () => {
  assert.ok(ScenarioData.MENTOR_DEMO_STEPS.length >= 4);
  for (const step of ScenarioData.MENTOR_DEMO_STEPS) {
    assert.ok(step.caption.length > 10 && step.caption.length <= 80, `Caption length invalid: ${step.caption}`);
    assert.ok(step.appId, "Each demo step must target an appId");
    assert.ok(step.targetSelector, "Each demo step must specify a highlight targetSelector");
  }
});

test("禁止要素（経験値・スキルレベル・制限時間タイマー・スコア）がプロトタイプに混入していない", () => {
  const protoDir = path.join(rootDir, "prototype");
  const files = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else files.push(p);
    }
  }
  walk(protoDir);

  const forbiddenPatterns = [
    /経験値/,
    /\bXP\b/,
    /スキルレベル/,
    /レベルアップ/,
    /カウントダウン/,
    /残り時間/,
    /ハイスコア/
  ];

  for (const file of files) {
    const content = fs.readFileSync(file, "utf8");
    for (const pat of forbiddenPatterns) {
      assert.equal(pat.test(content), false, `Forbidden gamification term ${pat} found in ${path.relative(rootDir, file)}`);
    }
  }
});

test("3Dオフィス視点切替・PC集中遷移・復帰および2画面分割が正しく動作する", () => {
  const bus = createEventBus();
  const store = createStore(ScenarioData, bus);

  assert.equal(store.getState().mode, "office");
  assert.equal(store.getState().cameraAnchor, "cam_desk");

  store.setCamera("cam_mentor");
  assert.equal(store.getState().mode, "office");
  assert.equal(store.getState().cameraAnchor, "cam_mentor");

  store.setCamera("cam_whiteboard");
  assert.equal(store.getState().cameraAnchor, "cam_whiteboard");

  store.enterDesktop("task");
  assert.equal(store.getState().mode, "desktop");
  assert.equal(store.getState().cameraAnchor, "cam_pc_focus");
  assert.equal(store.getState().primaryApp, "task");

  store.setLayoutMode("split");
  assert.equal(store.getState().layoutMode, "split");
  assert.notEqual(store.getState().primaryApp, store.getState().secondaryApp);

  store.returnToOffice();
  assert.equal(store.getState().mode, "office");
  assert.equal(store.getState().cameraAnchor, "cam_desk");
  // 業務画面状態は保持される
  assert.equal(store.getState().primaryApp, "task");
});

test("OPS-104 業務フルサイクル（調査→修正→検証→SQL確認→提出→差し戻し→修正再提出→承認）が完走する", () => {
  const bus = createEventBus();
  const store = createStore(ScenarioData, bus);

  // 1. 調査前: 502エラー
  store.enterDesktop("terminal");
  store.executeTerminalCommand("curl -i http://localhost/api/orders");
  const firstLog = store.getState().terminalLogs.at(-1);
  assert.match(firstLog.out, /502 Bad Gateway/);
  assert.equal(store.getState().ticket.acceptanceCriteria.ac_diagnose, true);
  assert.equal(store.getState().ticket.acceptanceCriteria.ac_verify_http, false);

  // 2. ディープリンクで nginx.conf を開き、8081 -> 8080 へ修正・保存
  store.openDeepLink("file", "infra/nginx.conf#L18");
  assert.equal(store.getState().primaryApp, "editor");
  assert.equal(store.getState().editorHighlightLine, 18);

  const orig = store.getState().files["infra/nginx.conf"].draftContent;
  store.updateEditorDraft("infra/nginx.conf", orig.replace("order-api:8081", "order-api:8080"));
  store.saveEditorFile("infra/nginx.conf");
  assert.equal(store.isNginxPortFixed(), true);
  assert.equal(store.getState().ticket.acceptanceCriteria.ac_fix_port, true);

  // 3. ネットワーク管理のヘルスチェックで 200 OK
  store.runNetworkHealthCheck();
  assert.equal(store.getState().networkLastCheck.ok, true);
  assert.equal(store.getState().ticket.acceptanceCriteria.ac_verify_http, true);

  // 4. SQL管理で pending 注文を確認（2件）
  store.executeSqlQuery("SELECT id, customer_name, status, total_yen FROM orders WHERE status = 'pending';");
  assert.equal(store.getState().sqlResult.error, null);
  assert.equal(store.getState().sqlResult.rows.length, 2);
  assert.equal(store.getState().ticket.acceptanceCriteria.ac_check_sql, true);

  // 5. 第1回提出 → 上司レビューで X-Request-ID 追記の差し戻し（要修正）
  store.fillSampleReport();
  const submit1 = store.submitWork();
  assert.equal(submit1.ok, true);
  assert.equal(submit1.decision, "changes_requested");
  assert.equal(store.getState().ticket.status, "changes_requested");

  // 6. 指摘修正（X-Request-ID追記）→ 保存 → 再提出 → 承認・完了
  store.insertRequestIdHelper();
  store.saveEditorFile("infra/nginx.conf");
  assert.equal(store.hasRequestIdHeader(), true);

  const submit2 = store.submitWork();
  assert.equal(submit2.ok, true);
  assert.equal(submit2.decision, "approved");
  assert.equal(store.getState().ticket.status, "approved");

  // 7. Codex向けインターフェースイベントが発行されていること
  const emittedNames = bus.getHistory().map((e) => e.eventName);
  assert.ok(emittedNames.includes("office.camera.select"));
  assert.ok(emittedNames.includes("editor.file.save"));
  assert.ok(emittedNames.includes("terminal.command.execute"));
  assert.ok(emittedNames.includes("sql.query.execute"));
  assert.ok(emittedNames.includes("network.healthcheck.run"));
  assert.ok(emittedNames.includes("work.submission.create"));
});

test("DOM ID参照および上司実演のハイライト対象セレクタがHTML/JSと整合している", () => {
  const html = fs.readFileSync(path.join(rootDir, "prototype/index.html"), "utf8");
  const jsFiles = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.name.endsWith(".js")) jsFiles.push(fs.readFileSync(p, "utf8"));
    }
  }
  walk(path.join(rootDir, "prototype/src"));

  const allSource = html + "\n" + jsFiles.join("\n");
  const definedIds = new Set([...allSource.matchAll(/id=["']([^"']+)["']/g)].map((m) => m[1]));
  const referencedIds = [...jsFiles.join("\n").matchAll(/getElementById\(["']([^"']+)["']\)/g)].map((m) => m[1]);
  const missingIds = referencedIds.filter((id) => !definedIds.has(id));
  assert.deepEqual(missingIds, [], `Missing DOM IDs: ${missingIds.join(", ")}`);

  for (const step of ScenarioData.MENTOR_DEMO_STEPS) {
    const m = step.targetSelector.match(/data-demo-target='([^']+)'/);
    assert.ok(m, `Unexpected targetSelector format: ${step.targetSelector}`);
    const token = m[1];
    const found =
      allSource.includes(`data-demo-target="${token}"`) ||
      allSource.includes(`demoTarget: "${token}"`);
    assert.ok(found, `Missing demo target in UI templates: ${token}`);
  }
});
