# SQLite と PostgreSQL の違い

自由に書いた SQL は、公式の SQLite WASM 3.55.0（`db/vendor/`）で動かす。SQL を実行すると、PostgreSQL と結果が変わりやすい書き方には `notes` で注意が付く。すべてを網羅してはいない。

| 項目 | SQLite（この環境） | PostgreSQL |
| --- | --- | --- |
| 型 | 列の型は目安。`INTEGER` の列に文字列も入る（`STRICT` の表は拒む） | 型に合わない値を拒む |
| 日付 | 文字列か数値で持つ。`2026-02-31` も入る | `date` `timestamp` 型があり、存在しない日付を拒む |
| 文字数 | `VARCHAR(10)` の 10 は無視する | 超えるとエラー |
| 整数の割り算 | `1 / 2` は 0 | 同じ |
| `LIKE` | 英字の大文字と小文字を区別しない | 区別する。区別しないのは `ILIKE` |
| `GROUP BY` | まとめていない列も選べてしまう | エラー |
| `"名前"` の誤り | この環境では、存在しない列としてエラーにする | エラー |
| `NULL` の並び | 最も小さい | 昇順で最後 |
| 外部キー | 既定では検査しない。この環境では常に検査する | 常に検査する |
| `ALTER TABLE` | 改名と、列の追加・削除だけ | 型や制約も変えられる |
| 連番 | `INTEGER PRIMARY KEY` | `GENERATED ... AS IDENTITY` |
| 実行計画 | `EXPLAIN QUERY PLAN` | `EXPLAIN (ANALYZE, BUFFERS)` |
| 利用者と権限 | ない | ロール、`GRANT`、行単位の権限 |
| 同時実行 | 書き込みは1つずつ | MVCC、行ロック、分離レベル |
| 復旧 | ファイルの控え | WAL による時点指定の復旧 |

## 模擬で扱っている業務

| 業務 | 扱い |
| --- | --- |
| DBE-08 最小権限 | 評価は本物の PostgreSQL（PGlite）用に書いてある。PGlite を同梱していないので、そのままではゲームで動かない |
| DBE-11 デッドロック | `locks.mjs` の模擬。行ロックの待ち合いの順番だけを再現し、実際の同時実行はない |
| DBE-13 時点指定の復旧 | 変更の記録を順に当てる練習。WAL も `pg_basebackup` も使わない |
| DBE-10、DBE-15 の性能 | SQLite の実行計画と命令数で測る。PostgreSQL の計画や時間とは違う |

PostgreSQL の権限管理、MVCC、行ロック、デッドロック、PITR は「実装完了」としない。

## PGlite の検証結果（採用は Codex の判断待ち）

PGlite 0.6.4 はブラウザーで動く PostgreSQL。新しい依存なので、本番には入れていない。

| 観点 | 結果 |
| --- | --- |
| 配信容量 | 約 16 MB。SQLite WASM（約 1.6 MB）の約 10 倍 |
| 権限 | ロール、`GRANT`、列ごとの権限を実際に確かめられる。DBE-08 の2つの正解と誤答を Node.js で評価できた |
| 時間の制限 | `statement_timeout` が効かない。止まらない SQL は、Worker ごと終わらせるしかない |
| 同時実行 | 接続は1つ。行ロックの待ちやデッドロックは再現できない |
| メモリ | SQLite のような上限の設定がない |
| ブラウザーでの隔離 | Codex が確認している（[再検証の記録](../../../docs/ui-network/dbe08-isolation-recheck.md)、`codex/dbe08-background-audit`） |

提案: 使うなら DBE-08 だけに絞り、その業務を開いたときだけ読み込む。DBE-11 と DBE-13 には使えない。
