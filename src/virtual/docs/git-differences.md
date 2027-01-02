# 本物の Git との差異

## 比べて確かめたこと

`node src/virtual/tools/compare-git/run.mjs <空のディレクトリ> [シード]` が、無作為な操作を本物の Git にも行い、ファイル、状態、履歴の形を比べる。対象は add、commit、枝、merge、rebase、cherry-pick、revert、reset、restore、stash など。2027-01-02 の確認では Git 2.55 と 1,299 操作を比べ、違いは 0 件。下の「知っている違い」は、比較から除いている。

## 知っている違い

| 対象 | この環境 | 本物 |
| --- | --- | --- |
| コミットの番号 | 内容から作る 16 桁。暗号としての強さはない | SHA-1 の 40 桁（または SHA-256） |
| 日時 | 記録しない。`--since` などは使えない | 作成日時とコミット日時を記録する |
| 名前の変更 | 削除と追加として扱う | `status`、`diff`、`merge` で改名を見つける |
| `stash pop` が失敗したとき | 何も変えない | 管理外のファイルだけ先に戻ることがある |
| 共通の祖先が複数ある統合 | 1つを選んで使う | 祖先どうしを仮に統合してから使う |
| とても大きい差分 | 行の対応付けが 400 万通りを超えると、全体の置き換えとして扱う | 行ごとに対応付ける |
| `status` の管理外のフォルダー | 中のファイルを1つずつ出す | フォルダー名だけを出す |
| `status -s` の競合 | いつも `UU` | `UU` `AA` `DU` などに分かれる |
| `.git` ディレクトリ | 見えない | 実際のファイルがある |
| 実行権限、シンボリックリンク | 記録しない | 記録する |
| 表示 | 一部を日本語にし、簡略にしている。`diff` に `index` の行はない | 英語 |

## 使えないもの（エラーになる）

`config`、`blame`、`bisect`、`describe`、`worktree`、`submodule`、`gc`、`archive`、`apply`、`format-patch`、`add -p`、`rebase -i`、`log -S`、`log --since`、`branch -vv`、`switch -`、`status -b`、`clean -X`、`remote remove`、`cherry-pick -x`、`diff --word-diff`、hooks、LFS、署名。

1つの環境で使えるリポジトリは1つ、リモートは `origin` だけ。`push` と `pull` の相手は、同じ名前の枝になる。

本物のリポジトリや GitHub には接続しない。
