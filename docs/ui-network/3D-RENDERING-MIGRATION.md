# 3D描画方式の比較・WebGL2 (Three.js) 移行設計および Codex 統合手順

## 1. Phase 1 現状分析と描画方式比較

### 旧方式（2D Canvas ソフトウェア投影 + ペインター法）の課題
- Zバッファがないため家具・壁が重なり描画崩れが起きやすい
- リアルタイムシャドウ・PBR材質・テクスチャ・発光モニター・曲面ケーブル等の表現が困難
- ドラッグ継続が必要な視点操作で、一般的な一人称3Dゲーム（Supermarket Simulator 等）と比べ操作性が大きく劣っていた

### 描画方式の比較

| 方式 | サイズ / 依存 | PBR・影・Raycast | 既存Web基盤との整合 | 判定 |
| --- | --- | --- | --- | --- |
| 現行 2D Canvas | 0 KB | 不可（簡易フラット箱のみ） | 高 | 不十分 |
| **Three.js (WebGL2)** | **約706 KB**（`three.module.min.mjs` + `three.core.min.mjs`、依存ゼロ） | **PBR・PCFSoftShadowMap・ACESトーンマップ・InstancedMesh・Raycaster完備** | **極めて高（`src/ui/vendor/` へローカル配置で厳格CSP・オフライン完結）** | **採用** |
| Babylon.js | 約4〜6 MB | 高機能だがオフィス用途には過大 | 中（バンドル大・起動負荷増） | 見送り |

既存の Codex ゲーム基盤（`src/core/**`）や保存契約・評価器・11業務アプリは一切変更せず、`src/ui/office-3d.mjs` の内部実装を WebGL2 (Three.js) へ刷新しています（エクスポート契約は 100% 後方互換）。

## 2. 使用した外部ライブラリ・ライセンス記録

- **ライブラリ**: `three` v0.174.0（MIT License）
- **出典**: https://github.com/mrdoob/three.js / npm `three@0.174.0`
- **配置先**:
  - `src/ui/vendor/three.module.min.mjs`（内部の相対参照を `./three.core.min.mjs` に合わせて `.mjs` 化）
  - `src/ui/vendor/three.core.min.mjs`
  - `src/ui/vendor/THREE-LICENSE.txt`（MIT ライセンス原文）
- **3Dモデル・テクスチャ・音声**: すべて独自プロシージャル生成（外部有料・著作権リスク素材ゼロ、外部ネットワーク通信ゼロ）。

## 3. Codex による `serve.mjs` への統合手順（非破壊差分案）

競合防止ルールに従い、`serve.mjs`・`index.html`・`main.mjs`・`package.json`・`src/core/**` は直接変更していません。
Codex が `serve.mjs` から新しい WebGL2 3Dオフィスモジュールを配信する際は、以下の 8 行を `serve.mjs` の `modules` 配列へ追加するだけで完了します（`career-shell.mjs` 側の `getContext('2d')` 制限解除と `⚙ 3D設定` ボタン追加は本ブランチで対応済み）。

```diff
--- a/serve.mjs
+++ b/serve.mjs
@@ -24,6 +24,14 @@ const modules = [
   'src/ui/visual-learning/catalog.mjs', 'src/ui/visual-learning/schema.mjs',
   'src/ui/visual-learning/engine.mjs', 'src/ui/visual-learning/renderer.mjs',
   'src/ui/career-shell.mjs', 'src/ui/office-3d.mjs', 'src/ui/window-manager.mjs', 'src/ui/mentor-demo.mjs',
+  'src/ui/vendor/three.core.min.mjs',
+  'src/ui/vendor/three.module.min.mjs',
+  'src/ui/office3d/config.mjs',
+  'src/ui/office3d/textures.mjs',
+  'src/ui/office3d/models.mjs',
+  'src/ui/office3d/npc.mjs',
+  'src/ui/office3d/audio.mjs',
+  'src/ui/office3d/settings-ui.mjs',
```

- 独立プレビュー確認コマンド: `node src/ui/serve-preview.mjs` → `http://127.0.0.1:4174/`
- 全自動テスト: `node --test phase0/phase0.mjs test/*.test.mjs test/virtual/*.test.mjs test/network/*.test.mjs test/ui/*.test.mjs`
- Chrome WebGL2 QA: `node test/ui/browser-e2e.mjs`
- Firefox WebGL2 QA: `node test/ui/firefox-e2e.mjs`
