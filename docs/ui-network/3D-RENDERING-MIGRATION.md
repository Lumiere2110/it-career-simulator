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

## 本番統合レビュー

PR #23を先に統合。PR #24のキャリアシェルとChrome・Firefoxランナーで発生した競合を解消し、WebGL2のプレビュー試験とCodexの本番PC往復・初期化失敗試験を両方維持した。旧シェルの2Dコンテキスト取得を廃止し、使用するモジュールとMIT通知を本番の配信許可リストへ追加した。CSPとゲームのセーブ形式は従来どおり。旧0.8.2の低モーション設定を新しい設定に引き継ぎ、設定画面とツールバーの状態を同期した。

three@0.174.0の公式npm配布物と、同梱した2モジュールおよびMIT通知を照合した。拡張子と相対importの変更以外は一致した。シーン、テクスチャ、NPC、効果音はソースで生成され、独立した素材ファイルや外部アセットURLは追加されていない。

ChromeとFirefoxの実ブラウザー自動試験で通常起動時のWebGL2、PC往復、WebGL2初期化失敗時の業務導線、設定再読込を確認。独立プレビューで移動・対象選択・ドア操作を検証した。通常起動ルートでも両ブラウザーで共通研修10件、プログラマー・ネットワーク・データベース業務、プロジェクト、セーブ再読込を通過した。Node.jsは151件合格、失敗0件、任意のPGlite試験1件スキップ。

1280×820と800×600で試験した。Chromeの描画サンプルは約50 fps、平均処理時間1.45ms、190ドローコール。Firefoxは起動直後の集計で約8〜12 fps、初期処理後の短時間試行で約50 fps。値はこのPCのヘッドレス試行で、他のGPUや手動プレイでの体感を測定したものではない。

## 起動直後とPC往復の追加試験

- 初期化と初回の renderer.render を Performance Timeline で個別計測した。Firefoxのヘッドレス比較では準備に約200ms、初回描画呼び出しに約420msを観測し、その後は約50 fpsだった。GPU処理の内訳までは特定できていない。
- タイトル中のシェーダー準備だけでは、Firefoxの初回描画は短縮しなかった。小さなオフスクリーン描画を先行させると、初回表示の処理は8msに短縮したが、試行ではオフスクリーン処理だけで約892msを要した。タイトル側の待ち時間が増えたため採用しなかった。
- 初回描画前にオフィスの操作部と準備中の案内に描画機会を設けた。PCは先に開ける。初回WebGL描画そのものの処理時間を短縮する変更ではない。
- マウスの左ボタンだけで視点を取得する。視点解除・フォーカス喪失・PC遷移時は保持した移動キーに加えて移動速度をリセットし、再開直後の惰性を止める。
- Chromeのウィンドウ表示ありの試験で、通常起動時のPointer Lock、マウス視点入力、移動キー、Esc解除、PC往復を確認した。Firefoxはウィンドウを表示できたがOSフォーカスを取得できず、Pointer Lockを伴う前面試遊は未確認。ヘッドレスの視点照準・移動・PC往復は検証した。

## WebGL初回描画の呼び出し内訳

Firefoxの同じオフィス開始位置で、OFFICE_PROFILE=1 を指定してE2Eを実行。初回 renderer.render の期間内で、対象キャンバス上のWebGL呼び出しだけを記録した。時計の分解能により個々の短い呼び出しは0msに丸められる。同期呼び出しの合計からGPUの実行時間や内部コンパイルの待機時間は推定できない。

| 初回呼び出し | 変更前 | 形状共有後 |
| --- | ---: | ---: |
| bufferData | 727 | 390 |
| vertexAttribPointer | 295 | 165 |
| テクスチャ割り当て・転送・ミップマップ | 22 | 22 |
| compileShader / linkProgram | 18 / 9 | 18 / 9 |
| 描画・クリア | 195 | 194 |

代表試行の初回描画は418msと592ms。転送数と頂点属性設定数は減少したが、総時間の短縮を示す結果は得られなかった。同寸法かつ同材質の箱形状を共有し、位置、回転、材質、陰影、照準と当たり判定用のメッシュを維持した。共有リソースはオフィス破棄時に一度だけ解放する。

Firefoxはウィンドウを前面にしたものの文書フォーカスが復帰せず、Pointer Lockを自動試遊で確認できなかった。Windowsツールでの追加確認はFirefoxに対するURLポリシー適用がサポートされず停止した。

## 試遊ウィンドウのフォーカスと形状共有の追加検証

PR #27をmainへ統合。Firefoxの従来の試遊ランナーでは既存のコンテキストが表示されても文書フォーカスを取得できない場合があった。試遊専用のトップレベルウィンドウを作り、ナビゲーションの完了後にそのコンテキストを有効化したところ、通常の本番ページで document.hasFocus() が true になった。ブラウザーやOS内部の原因までは特定していない。シェルは画面遷移時のフォーカス設定後に入力状態を同期し、キャンバスのフォーカスと最初のポインター操作でも再確認する。OSのフォーカス制御やブラウザーの許可設定は変更していない。

材質の違う同寸法の箱にも、同じオフィス内で形状データを共有した。椅子の支柱・車輪、モニター面も同寸法・同形状なら共有する。位置・回転・材質・解像度・影・当たり判定は従来の値を使用する。

Firefoxの前面試験で初回描画の bufferData は390回から378回、vertexAttribPointer は165回から158回へ減少した。テクスチャ22回とシェーダーのコンパイル18回・リンク9回は従来と同じ。初回描画呼び出しは本番経路の前面試行で約391〜395ms。前回の419msはヘッドレスの試行であり、その差を最適化による短縮とはみなさない。

- [文書フォーカスとアクティブ要素](https://developer.mozilla.org/en-US/docs/Web/API/Document/hasFocus)
- [WebDriver BiDiのコンテキスト有効化](https://developer.mozilla.org/en-US/docs/Web/WebDriver/Reference/BiDi/Modules/browsingContext/activate)

## NPC形状共有の前面ブラウザー比較

PR #29統合直後を基準に、同じPC・ブラウザー実行ファイル・通常の配信経路・1280×820のビューポート・DPR 1・既定画質で比較した。各版・ブラウザーで前面の試遊を1回実行し、その後に同じブラウザーセッション内で本番ページを新規ナビゲーションして初回描画を5回計測した。各回で新しいオフィスを初期化したが、ブラウザーおよびドライバーのキャッシュは消去していない。再現時は OFFICE_HEADED、OFFICE_PROFILE、OFFICE_PROFILE_REPEATS を1に設定し、既存Chrome・FirefoxのE2Eを順に実行する。

| ブラウザー | 変更前 ms | 変更後 ms | 中央値 | 初回bufferData |
| --- | --- | --- | --- | --- |
| Firefox | 419, 423, 425, 420, 425 | 394, 383, 381, 389, 394 | 423 → 389 ms | 378〜379 → 314〜315 |
| Chrome | 63, 51, 78, 53, 63 | 57, 51, 70, 52, 64 | 63 → 57 ms | 378〜381 → 314〜315 |

本番経路の最初の試遊自体では、Chromeは約113msから91ms、Firefoxは417msから395msだった。5回の中央値はこのPCでの比較で、他のGPUでの改善や完全なコールドスタートを保証する値ではない。

オフィスごとにNPCの頂点データを共有した。関節、各NPCの材質、個別の照準対象、影、解像度は維持。共有ジオメトリは破棄時に一度だけ解放する。両ブラウザーの前面試遊でマウス視点、移動入力、Escでの視点解除、EキーでのPC起動とオフィスへの復帰を確認した。

## ブラウザーを再起動する初回描画比較

OFFICE_HEADED=1 と OFFICE_COLD_START=1 を設定し、各ブラウザーのE2Eランナーを測定ごとに別プロセスで起動した。毎回新しい一時プロファイルを使用し、プレビューを経由せず本番タイトルから開始した。1280×820、DPR 1、既定画質、同じPCとブラウザー実行ファイルで各条件3回。計測対象は最初の renderer.render 呼び出し。OSやドライバー全体のキャッシュは消去していない。

| 比較 | ブラウザー | 基準の3回 ms | 変更後の3回 ms | 中央値 ms |
| --- | --- | --- | --- | --- |
| PR #30のNPC形状共有 | Firefox | 401, 401, 399 | 401, 403, 395 | 401 → 401 |
| PR #30のNPC形状共有 | Chrome | 344, 345, 350 | 348, 356, 362 | 345 → 356 |
| 追加の設備形状共有 | Firefox | 400, 408, 415 | 392, 397, 400 | 408 → 397 |
| 追加の設備形状共有 | Chrome | 345, 342, 345 | 348, 350, 348 | 345 → 348 |

PR #30前後は同じ本番ソースからNPCモジュールだけを切り替え、交互に測定した。頂点バッファ転送は378〜381回から314〜317回に減ったが、既存セッション内の5回比較で得た時間短縮は再起動条件で再現しなかった。

追加変更では、ラックのパネル・LED、検証台のLED・モニター面、案内板、床と天井で同じ形状を共有した。LEDの個別材質と点滅、照明、解像度、当たり判定は維持。追加比較は設備モジュールだけを切り替え、試行順を交互にして、初回転送が314〜316回から310〜312回に減った。総描画時間はブラウザー間で方向が一致せず、3回の比較から安定した短縮は判断できない。
