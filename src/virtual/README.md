# 仮想システム

仮想ファイル、ターミナル、Git、データベースと、それを使う研修・業務の評価。担当は Claude Code。ブラウザーと Node.js の両方で動く ES Modules で、外部の依存はない。ホストのファイル、シェル、Git、ネットワークは使わない。

テスト: `node --test "test/virtual/*.test.mjs"`

## 仮想ワークスペース（`runtime.mjs`）

```js
const runtime = createRuntime({ scenarios, network, profile });
const { revision, data } = runtime.createSession('CT-01', 1);
runtime.execute(data.sessionId, revision, 'ls -l');
// → { code: 'OK', revision, data: { stdout, exitCode, ... } }
```

結果はすべて `{ code, revision, data }`。失敗すると `data` は `null` で、状態もリビジョンも変わらない。`training` では、原因になった語やパスを `subject` に入れる。状態が変わる操作には、直前の結果の `revision` を渡す。

| 操作 | 内容 |
| --- | --- |
| `createSession(scenarioId, version)`、`closeSession(id)` | 開始と破棄 |
| `execute(id, revision, line)` | コマンドの実行 |
| `snapshot(id)`、`restore(json)` | 保存と、新しいセッションへの復元 |
| `evaluate(id, taskId)` | 課題の判定。`{ taskId, revision, status, unmetConditionIds }` |
| `inspect(id)` | 画面の表示用。現在地、一覧、履歴、ブランチ、競合、PR |
| `readFile(id, path)`、`writeFile(id, revision, path, text)`、`removeFile(id, revision, path)` | エディターからの読み書き |
| `openPull(id, revision, { title, body, source, target })`、`requestReview(id, revision, number)`、`mergePull(id, revision, number)` | 模擬 PR と NPC のレビュー |

`profile: 'v1'` は[共通インターフェース v1](../../phase0/COMMON-INTERFACE.md) の文法・コマンド・`data` だけに絞る。上の表の最初の4行だけを使える。既定の `training` は v1 の拡張案。

### v1 との違い（Codex の確認が必要）

- 保存形式は `schemaVersion: 2`。コミット履歴、ブランチ、権限、模擬リモートを持つため、v1 の形には収まらない。`profile: 'v1'` でも 2 で保存する。
- `restore` は v1 の保存データも受け付け、v2 に移行する。作業ツリー・索引・HEAD・コミット番号・観測は残る。v1 に履歴はないため、HEAD は1件のコミットになる。v2 から v1 には戻せない。
- `training` は 1 行 1024 バイトまで。引用符、パイプ、リダイレクト、`*` と `?` を使える。
- 追加したエラー: `ALREADY_EXISTS`、`PERMISSION_DENIED`、`SAME_FILE`、`REFUSED`、`WOULD_OVERWRITE`、`MERGE_IN_PROGRESS`、`UNMERGED_PATHS`、`DIRTY_INDEX`、`NO_MERGE`、`NO_COMMITS`、`NO_REMOTE`、`NON_FAST_FORWARD`、`PROTECTED_BRANCH`、`NOT_MERGED`、`REVISION_NOT_FOUND`、`BRANCH_EXPECTED`、`NOTHING_TO_MERGE`、`REVIEW_REQUIRED`、`MERGE_CONFLICT`。
- 追加した条件の型は `conditions.mjs` の `checks` にある。

### 実際のシェルとの違い

- 使えるコマンドとオプションは `help` に出るものだけ。変数、`;`、`&&`、`2>`、`[ ]` の展開、スクリプトの実行はない。未対応の構文は文字として通さず `INVALID_INPUT` にする。
- 1行のどこかで失敗すると、その行の変更をすべて取り消す。実際のシェルでは、失敗する前の変更が残る。
- 利用者は1人で、所有者の権限だけを判定に使う。日時、所有者、リンクはなく、`ls -l` にも出ない。
- `rm` と `mv` は、現在地を含むディレクトリを拒否する。`sort` は文字コード順。`grep` は基本正規表現の一部だけ。

### 実際の Git との違い

- コミット ID は内容から作る16桁の番号で、SHA ではない。日時と実行権限は記録しない。
- `.git`、`.gitignore`、`stash`、`rebase`、`reset`、`tag`、`clone`、`init` はない。リモートは `origin` だけで、`push` と `pull` の相手は同じ名前のブランチになる。
- 改名は、削除と追加として扱う。共通の祖先が複数あるときは、そのうち1つだけを使って統合する。行の対応付けが 400 万通りを超える差分は、全体の置き換えとして扱う。
- `status` などの表示は簡略化している。PR とレビューは Git の機能ではなく、模擬リモートの機能。

### ネットワークの接続口（Antigravity 向け）

`createRuntime({ network })` に、`network.mjs` の冒頭に書いた形の `NetworkProvider` を渡す。既定は v1 の `resolve` と `tcp-check`。コマンド名、状態、観測は提供側が決められ、パイプ、保存、判定はそのまま使える。

## 仮想データベース（`db/`）

```js
const db = createDatabase(engine);
const { code, results, inTransaction, notes } = db.execute('SELECT 1 AS one');
```

- `execute(sql, params)` は文ごとの結果 `{ code, kind, columns, rows, truncated, changes, sql }` を返し、最初のエラーで止まる。エラーには `subject`（列や制約）と `message`（SQLite の原文）が付く。`notes` は PostgreSQL との違いの注意で、すべてを網羅してはいない。
- `schema()` は表・列・外部キー・索引・VIEW を返す。`dump()` と `restore(dump)` は控えと復元。取引中の控えは `TRANSACTION_OPEN` になる。
- `createDbClient(db)` は、プログラム実行環境に渡す窓口。1文ずつ、値は `?` で渡す。
- `compareResults` は列名・行順・許容差を切り替えて結果を比べる。`diffContents` は2つの `contents()` から、変わった行を求める。

`engine` は `{ open() → { run(sql, params, maxRows) → { columns, rows, truncated }, inTransaction(), close() } }`。テストでは Node.js 内蔵の SQLite を使う。

### 制約

- **ブラウザー用のエンジンは未検証。** `engine-sqljs.mjs` は sql.js の公開 API に沿って書いたが、まだ動かしていない。ADR 001 は、SQLite WASM の採用を配布と隔離の検証後としている。
- **長い検索を途中で止められない。** 再帰する CTE と巨大なデータを作る関数は断るが、大きな直積などは止められない。画面に組み込むときは Worker で動かし、時間を超えたら Worker ごと作り直す必要がある。
- `ATTACH`、`VACUUM`、拡張の読み込み、設定を変える `PRAGMA` は `FORBIDDEN_SQL`。結果は 1000 行まで。
- 中身は SQLite で、PostgreSQL ではない。利用者と権限、行ロック、並行する取引、デッドロックは再現できない。これらの業務は、疑似的な判定で完成扱いにせず保留する。

## 今の端末の置き換え（`foundation.mjs`）

`command` と `validTerminal` だけを差し替えると、TR-LAB の研修で全コマンドを使える。判定条件、教材、以前の保存データはそのまま使える。差分案は [`integration/terminal.patch`](integration/terminal.patch)。

| 項目 | `src/core/terminal.mjs` | `foundation.mjs` |
| --- | --- | --- |
| コマンド | `pwd`、`cd`、`cat`、`git status`・`add`・`commit` | 左に加え、`help` に出るすべて |
| 構文 | 空白区切りだけ | 引用符、パイプ、リダイレクト、`*`、`?` |
| ファイル | `/lab/workspace.json` の1つ | 512 件まで。ディレクトリと権限あり |
| Git | 直前のコミットだけ | 履歴、差分、ブランチ、統合、取り消し |
| コミットメッセージ | 英数字1語 | 空白と日本語も可 |
| 端末からの編集 | できない | できる。結果の `workspace` をエディターに戻す |
| 状態 | 5項目 | 同じ5項目と `save` |
| `git push` など | `UNSUPPORTED_COMMAND` | 同じ（この端末にリモートはない） |

今の端末が受け付ける操作を 1,500 回ずつ行い、結果コード、`data`、5項目、判定が一致することをテストしている。

## ゲーム基盤との接続（`adapter.mjs`）

共通インターフェースが決まるまでの暫定アダプター。状態は JSON の文字列1つなので、`attempt.terminal` などにそのまま保存できる。

| `src/core/terminal.mjs` | アダプター |
| --- | --- |
| `newTerminal()` | `adapter.create()` |
| `command(state, workspace, line)` | `adapter.command(state, line)`。戻り値は同じ `{ code, data, state }` |
| `validTerminal(state)` | `adapter.valid(state)` |
| `evaluateTerminal(conditions, state, workspace)` | `adapter.evaluate(state)`。`passed`、`code`、`cases`、`hiddenFailures` に、助言の `comments` を足した形 |

`adapter` は `createWorkspaceAdapter(task, cases, { network })` で業務ごとに作る。エディターの内容も仮想ファイルなので、`workspace` は渡さず `writeFile` と `readFile` を使う。SQL の業務は `evaluateSqlTask(cases, submission, engine, publicOnly)` で、同じ形の結果を返す。履歴は保存の対象外で、アダプターを通すと `history` は今の1行だけになる。

職種 ID の `database-engineer` は仮の名前。`foundation-pack.json` の `roles` にはまだない。

## 研修と業務（`training/`）

`tasks/` は画面に出してよいデータ、`cases/` は評価用のデータ。評価するときだけ `cases/` を読み込む。文字列の配列は、改行でつないで使う。

- SQL: `evaluateSql({ cases, submission, engine })`。ケースごとに新しい DB で実行し、結果と状態を比べる。CT-06 の提出は `{ filter, join, aggregate }`。非公開ケースは、合否と助言だけを返す。
- ワークスペース: `workspaceScenario(task, cases)` を `createRuntime` に渡し、`evaluate` で判定する。`explainUnmet` で、足りない点を文にする。
- レビュー: `reviewOf(task, evaluation)` が、SQL の評価結果を NPC の指摘に変える。

| ID | 内容 | 状態 |
| --- | --- | --- |
| CT-01、CT-02、CT-06、CT-08 | ファイル管理、コマンド、DB 基礎、Git・チーム開発 | 実装済み |
| DBE-01、DBE-05、DBE-07 | 月次売上集計、DDL・整合性制約、安全なデータ修正 | 実装済み |
| DBE-DRAFT-WINDOW、-MASKING、-INDEX、-MIGRATION | ウィンドウ関数、個人情報を隠す VIEW、索引と実行計画、正規化と移行 | 試作。正式な番号の割り当て待ち |
| 残りの DBE 業務 | 番号ごとの業務名と要件がリポジトリにない | 未着手 |
| 権限管理、同時実行制御、デッドロック | SQLite では再現できない | 保留 |
| バックアップ・リストアの業務 | 機能（`dump`・`restore`）はある | 業務は未作成 |

`toPackTask(task)`（`adapter.mjs`）で、`fixtures/foundation-pack.json` の業務と同じ形になる。教材パックにない項目は `review`、`steps`（CT-06）、`status: 'draft'`。評価器の ID は `virtual.sql` と `virtual.workspace`。正本は Gemini の `content/` なので、取り込むときに形式と文面を合わせる。
