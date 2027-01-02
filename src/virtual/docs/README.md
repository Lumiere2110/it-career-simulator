# 仮想システムの技術資料

担当は Claude Code（`src/virtual/`）。使い方の入口は [../README.md](../README.md)。

| 資料 | 内容 |
| --- | --- |
| [virtual-os.md](virtual-os.md) | 仮想 OS 仕様書 |
| [commands.md](commands.md) | 対応コマンド一覧（自動生成） |
| [linux-differences.md](linux-differences.md) | 実際の Linux との差異 |
| [git-features.md](git-features.md) | Git 対応機能一覧 |
| [git-differences.md](git-differences.md) | 本物の Git との差異 |
| [sqlite-postgresql.md](sqlite-postgresql.md) | SQLite と PostgreSQL の違い、PGlite の検証結果 |
| [database-features.md](database-features.md) | データベース機能一覧（自動生成） |
| [evaluators.md](evaluators.md) | 評価器の仕様 |
| [adding-material.md](adding-material.md) | 教材の追加方法 |
| [job-generation.md](job-generation.md) | 業務の生成方法 |
| [job-catalog.md](job-catalog.md) | 追加実務と長期プロジェクトの一覧（自動生成） |
| [save-format.md](save-format.md) | 保存・復元の仕様 |
| [security.md](security.md) | セキュリティ上の制約と、残る危険 |
| [guide-codex.md](guide-codex.md) | Codex 向け接続ガイド |
| [guide-antigravity.md](guide-antigravity.md) | Antigravity 向け UI 接続ガイド |

自動生成の資料は `node src/virtual/tools/docs/build.mjs` で作り直す。実装とのずれは `test/virtual/docs.test.mjs` で見つかる。
