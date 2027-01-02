# Git 対応機能一覧

`src/virtual/git.mjs`。簡易ターミナルと仮想 Linux の両方で同じものが動く。表にないオプションはエラーになる。

| コマンド | 対応するオプション・書き方 |
| --- | --- |
| `git init` | `-b`、`-q`、場所 |
| `git clone` | 場所。教材が用意した仮想の URL だけ |
| `git status` | `-s`、`--short`、`--porcelain`、`-b`（`-sb`）、`-uall`。改名は `R`、競合は `UU` `AA` `DU` `UD` |
| `git add` | パス、`-A`、`--all`、`-u` |
| `git commit` | `-m`、`-a`、`-am`、`--amend`、`--no-edit`、`--allow-empty`、`-q`、パスの指定 |
| `git log` | `--oneline`、`--graph`、`--all`、`--decorate`、`--stat`、`--name-only`、`-p`、`-n`、`-3`、`--author=`、`--grep=`、`--merges`、`--no-merges`、`--first-parent`、`--reverse`、`--format=`（`%H %h %s %an %n %P %p %%`）、`a..b`、`-- パス` |
| `git show` | コミット、`コミット:パス`、`--stat`、`--name-only`、`--name-status` |
| `git blame` | `[版] ファイル`。日時は出ない |
| `git diff` | `--staged`、`--cached`、`--stat`、`--name-only`、`--name-status`、`--check`（消し忘れた競合の印と行末の空白）、`a b`、`a..b`、`a...b`、パス |
| `git branch` | 一覧、作成、`-d`、`-D`、`-m`、`-M`、`-a`、`-r`、`--merged`、`--no-merged`、`-v`、`-vv`、`--show-current` |
| `git switch` | `-c`、`--detach`、`-`（直前の枝） |
| `git checkout` | `-b`、`-- パス`、`-`、`--ours`、`--theirs` |
| `git merge` | `--no-ff`、`--ff-only`、`--squash`、`-m`、`--no-edit`、`--continue`、`--abort` |
| `git rebase` | 枝、`--onto`、`--continue`、`--skip`、`--abort` |
| `git cherry-pick` | 1件以上、`--continue`、`--skip`、`--abort` |
| `git revert` | 1件以上、`--no-edit`、`--continue`、`--skip`、`--abort` |
| `git reset` | `--soft`、`--mixed`、`--hard`、`--merge`、パス |
| `git restore` | パス、`--staged`、`--worktree`、`--source`、`--ours`、`--theirs` |
| `git stash` | `push`、`-m`、`-u`、`list`、`show`、`apply`、`pop`、`drop`、`clear`、`--index` |
| `git tag` | 一覧、作成、`-a`、`-m`、`-d`、`-l`、`-n` |
| `git fetch` | `--all`、`--prune`、`--tags` |
| `git pull` | `--rebase`、`--no-rebase`、`--ff-only`、`--no-edit` |
| `git push` | `-u`、`--tags`、`--delete`、`--force`、`--force-with-lease` |
| `git remote` | `-v`、`add origin URL`（教材が用意した仮想の URL だけ） |
| `git reflog` | 一覧。`HEAD@{1}` も使える |
| `git rm`、`git mv` | `rm` は `--cached`、`-r`、`-f`、`-q` |
| `git clean` | `-n`、`-f`、`-d`、`-x` |
| `git ls-files`、`git rev-parse` | `rev-parse` は `--short`、`--abbrev-ref`、`--show-toplevel` |

コミットの指定は、番号の先頭、枝、タグ、`origin/枝`、`HEAD~2`、`HEAD^`、`HEAD@{1}`。`.gitignore` は、否定（`!`）、`/`、`**`、フォルダーごとの指定に対応する。

## 模擬リモートとチーム

Git の機能ではなく、GitHub のようなサービスの模擬。

- 保護された枝、プルリクエスト、NPC のレビュー、差し戻し、統合
- 同僚の変更（`scenario.git.events`）: 決めた操作をきっかけに、別の人のコミットがリモートに増える
- 同僚が出したプルリクエストを、自分がレビューする（`submitReview`）

## 教材での判定

`history_is`、`branch_contains`、`branch_lacks`、`branch_text_equals`、`head_includes_remote`、`tag_on`、`git_settled`、`stash_empty`、`tracked`、`ignored`、`review_given`、`pull_status`、`commit_touches`、`never_committed` など。手順ではなく、できた履歴と中身を見る。使い方は `conditions.mjs`。
