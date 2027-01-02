# 評価器の仕様

提出した文字列ではなく、動かした結果と、できた状態を比べる。書き方や手順が違っても、結果が正しければ合格にする。

| ID | 対象 | 入口 |
| --- | --- | --- |
| `virtual.sql` | SQL | `evaluateSqlTask(cases, submission, engine, publicOnly, extension)`（`adapter.mjs`） |
| `virtual.workspace` | 端末、ファイル、Git、仮想 Linux | `adapter.evaluate(state)` |
| `virtual.postgres` | DBE-08 | `training/evaluate-postgres.mjs`。教材用の権限モデルか、PGlite を渡す |
| `virtual.records` | 障害報告、変更申請 | `createRecordsAdapter(job).evaluate(state)`（`projects/kit.mjs`） |

どれも、共通の入口 `evaluators.mjs` から同じ形で呼べる。

```js
const evaluators = createEvaluators({ engine, system: linux }); // network と postgres（本物を開く関数）も渡せる
const report = await evaluators.evaluate({ task, cases, submission, mode: 'final' });
```

| 項目 | 内容 |
| --- | --- |
| `task`、`cases` | 教材。`task.evaluator.id` で評価器を選ぶ。`cases.taskId` が違えば `INVALID_REQUEST` |
| `submission` | SQL は文字列か `{ 手順: SQL }`。ほかはアダプターの `state` |
| `mode` | `trial` は公開ケースだけ（提出の前の試し）、`final` は全部。端末と報告書には公開ケースの区別がなく、どちらも同じ |
| `code` | `EVALUATED` のときだけ `passed` に意味がある。ほかは `UNKNOWN_EVALUATOR`、`INVALID_REQUEST`、`INVALID_SUBMISSION`、`INVALID_SAVE`、`SQL_ENGINE_UNAVAILABLE`、`SYSTEM_UNAVAILABLE` で、`passed` は必ず `false` |
| `cases`、`hiddenFailures`、`comments` | 公開ケースの合否、非公開ケースの失敗の数、指摘 |
| `diagnosis` | 誤りの種類 `categories: [{ category, title, advice }]`。DBE では、よくある誤答との照合 `suspects` も付く。推測なので、断定しない文で見せる |
| `contract` | この形の版。いまは 1 |

Codex の評価器を同じ入口に足すときは、同じ依頼と結果の形にする。進行、提出の回数、承認は、この入口では扱わない。Worker の中では `practice-worker.mjs` の `assess` で呼ぶ。

そのほかの比較:

| 関数 | 用途 |
| --- | --- |
| `compareOutput(actual, expected, options)` | 出力の比較。行末の空白の扱い、行の順、大文字と小文字、数の許容差を選べる。違う行の番号を返す |
| `checkOperations(history, rules)` | 操作の履歴の比較。した、していない、先にした、後で確かめた、回数。入力した文字列ではなく、操作の種類と対象で比べる |
| `historyOfSql(database.events())` | SQL の記録を、上の履歴にする |

個別の入口の戻り値は `{ passed, code, cases, hiddenFailures, comments }`（`virtual.records` は `{ passed, code, comments }`）。非公開ケースは、数と助言だけを返し、中身は返さない。

## 守っていること

- 何もしていない状態では合格しない。
- 別の解き方を受け入れる。
- 頼んでいない変更、多すぎる権限、余計な索引、関係のないファイルの変更を見つける。
- データを書き写しただけの答えは、件数や値の違う非公開ケースで見つける。
- 追加実務の指摘には、問題の場所、理由、あるべき状態、直し方のヒントの4つがそろう。`readFeedback(text)` で分けて取り出せる。
- 再提出では、前回から直った点と、まだの点、新しく増えた点を返す（`training/lesson.mjs`）。

## SQL

ケースごとに新しい DB を作り、`setup`、提出した SQL、検査の順に動かす。検査の種類は `training/evaluate.mjs`、`evaluate-database.mjs`、`jobs/sql-checks.mjs` にある。

| 種類 | 見るもの |
| --- | --- |
| `result`、`state` | 検索結果、実行後の DB への問い合わせの結果 |
| `matches`（追加実務） | 正解の SQL を別の DB で動かした結果と同じか |
| `changes`、`unchanged` | 変わった行が、期待とちょうど同じか |
| `probes` | 正しいデータが入り、誤ったデータが拒まれるか |
| `plan`、`cost`、`indexes` | 実行計画、処理量（命令数）、索引の数と重なり |
| `window_order` | `LAG` など前後の行を見る関数に、並び順の指定があるか（DBE-06） |
| `careful_change` | 取引の中で変更し、確かめてから確定したか |
| `relations` | 表の分け方と外部キー |

DBE-06 では、`LAG` の `ORDER BY` を忘れても、SQLite では並びがたまたま正しくなる。結果では見分けられないので、指定の有無を調べる。区切りと同じ列や定数だけを指定したものも、不合格にする。

並び順を求める業務で `ORDER BY` がないと、たまたま並んでいても不合格にする。

## 端末と Git

`conditions.mjs`（ファイル、Git、PR）と `os/kernel.mjs` の `checksFor`（仮想 Linux）の条件を、`all` と `any` で組み合わせる。

`probe` は、状態の複製の上で実際にコマンドを動かして確かめる。利用者を変える、時間を進める、ファイルを置き換える、もできる。提出した状態は変わらない。例: 一般の利用者で読めないこと、2時間後もサービスが動いていること、別のデータでもスクリプトが正しいこと。

`never_happened` と `removed_only_within` は、途中で行った危険な操作（データの削除、全体の停止など）を見つける。

## 評価そのものの確かめ方

- 追加実務と長期プロジェクトは、模範解答、別の解き方、誤答を教材と一緒に持つ。テストは、全テンプレートを複数のシードで作り、正解が合格し、誤答が不合格になり、未提出が不合格になることを確かめる。
- `tools/mutate-sql` は、DBE の正解を少しずつ壊し、合格してしまうものを探す。2027-01-02 の結果では、188 件のうち 4 件が合格した。
  - DBE-04 の2件: 主キーの列から `NOT NULL` を外したもの。PostgreSQL では主キーに含まれるので、意味は変わらない。
  - DBE-13 の2件: 復元先の表から `NOT NULL` を外したもの。`CREATE TABLE ... AS` で作る正解を認めているため、受け入れる。

## 限界

- 権限、同時実行、復旧は教材用のモデルで評価する。本物との差は [sqlite-postgresql.md](sqlite-postgresql.md)。
- 有限のデータで比べるので、試していないデータでだけ誤る答えは見つけられない。
- スクリプトの読みやすさ、表や列の名前のよさ、報告書の文章の質は見ない。報告書は、選んだ原因、根拠、対応の組み合わせで判定する。
