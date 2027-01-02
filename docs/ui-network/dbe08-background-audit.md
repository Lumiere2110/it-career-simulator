## DBE-08 バックグラウンド停止とメモリの再検証

PR #19をレビューしてmainへ統合。PGlite 0.6.4を使い、Chrome 159とFirefox 162で前景と非表示タブを検証した。非表示は負荷開始前と停止時の両方で確認した。

| 250msに設定した停止タイマー | Chrome 159 | Firefox 162 |
| --- | ---: | ---: |
| 前景の実測 | 約254ms | 約251ms |
| 非表示タブの実測 | 約995ms | 約1001ms |

全4試行でWorkerの終了と再生成、未コミット表の消失、権限設定の復旧、保存領域の分離を確認。非表示での停止は設定時間を超過した。長時間の非表示、ページの凍結やOSスリープは未検証。SQL自体の150msタイムアウトも約1秒の固定クエリーを止めなかった。

両ブラウザーの観測対象WASMメモリ3個に対する個別上限256 MiBは有効。WASMの外で16 MiBのバッファを確保して実際に書き込めた。通常の配信設定ではWorker上の推定メモリ測定APIも利用できず、JSヒープやブラウザー内部割り当てを含むWorker全体に対する強制上限は確認できなかった。

DBE-08は公開保留。自由入力SQLは無効。GitHubでGeminiの正式教材が見つからず、NE-01・02・09の正式教材との照合は保留。Node.jsテストは148件合格、失敗0件、任意のPGliteテスト1件スキップ。

再現には Node.js で test/ui/pglite-audit/dbe08-audit-run.mjs にブラウザーの実行ファイル、PGliteのdistディレクトリー、非表示試験の場合は第三引数 background を渡す。

- [Chromeの非表示ページにおけるタイマー制御](https://developer.chrome.com/blog/timer-throttling-in-chrome-88/)
- [ページ可視性とバックグラウンドの制御](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API)
- [メモリ使用量推定API](https://developer.mozilla.org/en-US/docs/Web/API/Performance/measureUserAgentSpecificMemory)
