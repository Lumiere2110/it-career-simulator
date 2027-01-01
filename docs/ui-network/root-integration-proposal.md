# Task 9: ルートファイル・共通配信サーバーへの非破壊統合差分案（Codex 検討用）

> **方針**: 競合防止ルールに従い、`serve.mjs`・`index.html`・`main.mjs`・`src/core/**` は直接変更していません。
> Codex が `src/ui/**`（本番3Dオフィス・仮想デスクトップ・パケット可視化・視覚教材基盤）を本番サーバーから配信・統合する際の最小差分案を以下に提示します。

## 1. `serve.mjs` への提案差分（静的アセット `/assets/ui/` および `/preview.html` の追加許可）

`serve.mjs` の静的配信許可リストおよび CSP に以下を追加するだけで、現行 `index.html` を一切壊さずに本番UIプレビュー（`/preview.html`）と外部視覚教材 JSON（`/assets/ui/visual-lessons/*.json`）を配信できます。

```diff
--- a/serve.mjs
+++ b/serve.mjs
@@ -10,6 +10,8 @@ const routes = new Map([
   ['/', 'index.html'],
+  ['/preview.html', 'src/ui/preview.html'],
   ...
 ]);
+
+// 許可プレフィックスへ '/assets/ui/' と '/src/ui/' を追加
+// Content-Security-Policy に img-src 'self' data:; を追加（Firefox の /favicon.ico ブロック抑止）
```

## 2. `index.html` への提案差分（任意・段階移行用）

現行の Codex 最小検証UI (`main.mjs`) を維持しつつ、本番3Dオフィス/仮想デスクトップUIへ切り替えられる導線を置く場合の案：

```diff
--- a/index.html
+++ b/index.html
@@ -5,6 +5,7 @@
   <title>IT Career Simulator</title>
+  <link rel="icon" href="data:," />
 </head>
 <body>
   <main id="app"></main>
   <p id="status" role="status"></p>
+  <!-- 本番UI統合時: <a href="/preview.html">3Dオフィス・仮想デスクトップUIで開く</a> -->
```

## 3. Gemini 視覚教材データの差し替え・追加契約

- 配置先: `assets/ui/visual-lessons/*.json`
- マニフェスト: `assets/ui/visual-lessons/index.json`
- スキーマ検証: `src/ui/visual-learning/schema.mjs` の `validateVisualLesson(json)`
- `src/core/**` のインターフェース変更は不要です。
