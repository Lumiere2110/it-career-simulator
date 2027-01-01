# Codex 統合ガイド（UI・3Dオフィス・ネットワークシミュレーター）

本ドキュメントは、Antigravity 担当領域（`src/ui/`, `src/network/`, `assets/ui/`, `test/ui/`, `test/network/`）を Codex 管理の本番基盤（`src/core/`, `index.html`, `main.mjs`, `serve.mjs`）へ安全に統合するための引き継ぎ資料です。

## 1. 競合防止の設計

- Antigravity の PR 群は `src/core/`, `src/programmer/`, `src/virtual/`, `fixtures/`, ルート `index.html`, `main.mjs`, `serve.mjs`, `package.json` を一切変更していません。
- 本番UIプレビューは `node src/ui/serve-preview.mjs`（`http://127.0.0.1:4174/`）で即座に起動でき、実 `src/core/game.mjs`・`src/core/virtual-pack.mjs`・`src/virtual/`・`sql.js` と直接接続して動作します。

## 2. 使用している共通インターフェース

1. **Codex ゲーム基盤 (`src/core/game.mjs`)**
   - `createGame({ mode, pack })`, `dispatch(state, action, pack)`, `scopedTasks(state, pack)`, `available(state, task, pack)`, `checkWorkspace(task, attempt, pack, publicOnly)`, `serialize(state)`, `restore(json, pack)` を `src/ui/core-bridge.mjs` からそのまま呼び出しています。
   - IndexedDB データベース `it-career-simulator` の `slots` ストアを共有し、Codex のセーブ JSON（キー `'1'`, `'2'`, `'3'`）を破壊せず、UIウィンドウ配置・ネットワーク状態の拡張データのみ別キー（`'itcs-ui-ext-slot-1'` 等）へ付随保存しています。
2. **Claude Code 仮想システム (`src/virtual/network.mjs`, `src/virtual/runtime.mjs`)**
   - `src/network/cli-adapter.mjs` の `createNetworkCliProvider()` は `NetworkProvider` 契約（`id`, `commands`, `create`, `validate`, `execute`）を完全実装しており、`createRuntime({ scenarios, network: createNetworkCliProvider() })` へ無改造で差し込めます。
3. **職種間連携 (`PJ-01〜03`)**
   - `src/network/jobs/project-network.mjs` の各プロジェクトは `codexDeliverable: { id, taskId, role: 'network-engineer', title, data }` を提供しており、`fixtures/foundation-pack.json` の `projects[].deliverables` へそのまま組み込めます。

## 3. 本番 `index.html` / `serve.mjs` への切り替え手順（Codex判断）

1. `serve.mjs` のルート表に `/assets/ui/desktop-ui.css`、`/src/ui/*.mjs`、`/src/network/*.mjs`、`/src/network/jobs/*.mjs` を追加し、CSP の `style-src` に `'self'` を許可する（現在は `'unsafe-inline'` のみ）。
2. `index.html` を `src/ui/preview.html` 相当のマークアップと `/src/ui/app.mjs` へ切り替える。
3. Gemini の正式カタログが到着したら、`src/network/jobs/advanced-jobs.mjs`（現在 `provisional: true`）の業務文言・詳細制約を差し替える（ID `NE-01`〜`NE-15`, `CT-05`, `CT-07` は変更不要）。
