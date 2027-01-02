# コードの実行環境

プログラマー業務と CT-03・04・09 のプログラムは、`src/programmer/code/` の自作の読み取り機（構文解析と実行）で動かす。`eval`、`Function`、`<script>`、Worker にプレイヤーの文字列を渡さない。

## 守っていること

- 使える名前は、読み取り機が用意したものだけ。`window`、`document`、`fetch`、`localStorage`、`globalThis`、`constructor` には届かない
- 実行の手数、値の量、出力の長さ、入れ子の深さに上限がある。無限ループは、画面を止めずに「手数の上限」で止まる
- 時刻と乱数は使えない。同じ入力なら、いつも同じ結果になる
- データベースの代わりの道具（`db.query`）は、用意した配列を調べる模擬で、外へ接続しない

## 使える書き方

関数、アロー関数、`const`・`let`、`if`、`for`、`for...of`、`while`、`switch`、`try`・`throw`、分割代入、スプレッド、テンプレート文字列、`?.`、`??`、正規表現（一部）、`class` を除く普通の JavaScript。配列、文字列、`Map`、`Set`、`Math`、`Number`、`JSON`、`Object` の主な機能。

## 実物との違い

- `async`・`await`、`class`、`import`、`this`、`new Date()`、タイマーは使えない。画面のエラーでも「この研修環境では使えない」と伝える
- `npm test` と `node --test` は、公開テストを動かす模擬。パッケージの取得はしない
- `db.query` の SQL は、教材に必要な `SELECT` の形だけを読む

評価は、公開と非公開の入力で実行した結果で決める。文字列の一致では決めない。正解、別解、よくある誤りは `test/support/code-answers.mjs` にあり、ゲームには配信しない。
