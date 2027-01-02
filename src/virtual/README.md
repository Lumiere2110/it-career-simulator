# 仮想システム

仮想ファイル、ターミナル、Git、データベースと、それを使う研修・業務の評価。担当は Claude Code。ブラウザーと Node.js の両方で動く ES Modules で、外部の依存はない。ホストのファイル、シェル、Git、ネットワークは使わない。

テスト: `node --test "test/virtual/*.test.mjs"`

| 知りたいこと | 資料 |
| --- | --- |
| 仕様、対応機能、本物との違い、評価器、教材の作り方、保存、安全性 | [docs/](docs/README.md) |
| ゲームへの接続 | [Codex 向け](docs/guide-codex.md)、[Antigravity 向け](docs/guide-antigravity.md) |

| フォルダー | 内容 | 状態 |
| --- | --- | --- |
| `db/` | SQL の実行、データベース管理 API | 実装済み。PostgreSQL だけの機能は模擬か未対応 |
| `os/` | 仮想 Linux | 実装済み。プログラムの動きは教材が決める模擬 |
| `git.mjs` | Git と、模擬のリモート・PR・同僚 | 実装済み。リモートは模擬 |
| `cicd/`、`business/` | CI/CD、チケット・障害・変更の記録 | 模擬。外部には送らない |
| `training/` | CT と DBE の教材、評価、研修の進行 | 実装済み。DBE-08・11・13 は教材用のモデル |
| `jobs/`、`projects/` | 追加実務 68 種、長期プロジェクト 6 件 | 実装済み。ゲームには未接続。ID は暫定 |
| `evaluators.mjs` | 評価器の共通の入口 | 実装済み。ゲームには未接続 |
| `completion.mjs` | 端末の補完と履歴 | 実装済み。接続は差分案 |
| `integration/` | ゲームへの差分案 | 未適用 |
| `browser/` | Worker と、画面から使う窓口 | 実装済み。`sql-worker.mjs` 以外はゲームに未接続 |
| `tools/` | 本物との比較、ブラウザー確認、資料の生成 | 開発用 |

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

- 保存形式は `schemaVersion: 2`（仮想 Linux と拡張した Git を使うと 3。[保存の仕様](docs/save-format.md)）。コミット履歴、ブランチ、権限、模擬リモートを持つため、v1 の形には収まらない。`profile: 'v1'` でも 2 で保存する。
- `restore` は v1 の保存データも受け付け、v2 に移行する。作業ツリー・索引・HEAD・コミット番号・観測は残る。v1 に履歴はないため、HEAD は1件のコミットになる。v2 から v1 には戻せない。
- `training` は 1 行 1024 バイトまで。引用符、パイプ、リダイレクト、`*` と `?` を使える。
- 追加したエラー: `ALREADY_EXISTS`、`PERMISSION_DENIED`、`SAME_FILE`、`REFUSED`、`WOULD_OVERWRITE`、`MERGE_IN_PROGRESS`、`UNMERGED_PATHS`、`DIRTY_INDEX`、`NO_MERGE`、`NO_COMMITS`、`NO_REMOTE`、`NON_FAST_FORWARD`、`PROTECTED_BRANCH`、`NOT_MERGED`、`REVISION_NOT_FOUND`、`BRANCH_EXPECTED`、`NOTHING_TO_MERGE`、`REVIEW_REQUIRED`、`MERGE_CONFLICT`。
- 追加した条件の型は `conditions.mjs` の `checks` にある。

### 実際のシェルとの違い

簡易ターミナル（`scenario.system` のない教材）の違い。仮想 Linux の違いは [docs/linux-differences.md](docs/linux-differences.md)。

- 使えるコマンドとオプションは `help` に出るものだけ。変数、`;`、`&&`、`2>`、`[ ]` の展開、スクリプトの実行はない。未対応の構文は文字として通さず `INVALID_INPUT` にする。
- 1行のどこかで失敗すると、その行の変更をすべて取り消す。実際のシェルでは、失敗する前の変更が残る。
- 利用者は1人で、所有者の権限だけを判定に使う。日時、所有者、リンクはなく、`ls -l` にも出ない。
- `rm` と `mv` は、現在地を含むディレクトリを拒否する。`sort` は文字コード順。`grep` は基本正規表現の一部だけ。

### 実際の Git との違い

[本物の Git との差異](docs/git-differences.md) を参照。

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

- `erModel(db.schema())`（`er.mjs`）は、ER 図の箱と線になるデータを返す。`simulateLocks`（`locks.mjs`）は、行ロックの待ち合いを調べる教材用の模擬。

### エンジン

| ファイル | 用途 |
| --- | --- |
| `engine-wasm.mjs` | 公式の SQLite WASM 3.55.0（`vendor/` に同梱）。自由に書いた SQL はこれで動かす。Node.js のテストもこれを使う |
| `engine-sqljs.mjs` | ゲームの CT-06 が使っている sql.js。時間とメモリの制限がないので、固定した検索だけに使う |
| `test/virtual/support/node-engine.mjs` | Node.js 内蔵の SQLite。結果の比較用 |

公式版を選んだのは、実行中の検索を止める機能、操作ごとの許可の確認、メモリの上限を使えるため。sql.js の公開 API には、どれもない。

形は `{ open() → { run(sql, params, maxRows) → { columns, rows, truncated, steps }, inTransaction(), limitTime(ms), foreignKeys(on), close() } }`。`steps` は SQLite の命令数で、処理量の評価に使う。

### ブラウザーで動かす（`browser/`）

```js
const client = createSqlClient({ workerUrl, wasmUrl });
await client.reset(setupSql);
await client.execute('SELECT ...');             // { code, results, inTransaction, notes }
await client.evaluate(cases, submission, true); // { code, report }。true なら公開ケースだけ
```

ほかに `schema()`、`er()`、`dump()`、`restore(dump)`、`close()`。今の `serve.mjs` の CSP のままで動く。

| 制限 | 値 | 超えたとき |
| --- | --- | --- |
| 1回の実行時間 | 1 秒 | `TIME_LIMIT`。DB はそのまま使える |
| 応答のない Worker | 実行 5 秒、評価 20 秒 | `WORKER_TIMEOUT`。Worker を作り直し、最後に確定した状態へ戻す。取引中の変更は消える |
| メモリ | 64 MiB | `MEMORY_LIMIT` |
| 結果 | 1000 行、約 1 MiB | `truncated: true` |
| 1つの値、SQL、文の数、控え | 1 MB、64 KiB、200 文、1 MiB | `LIMIT_EXCEEDED`、SQL の長さだけは `INVALID_INPUT`。1 MiB を超える DB は、強制停止の後に以前の控えまで戻る |

Worker だけを安全の境界にはしていない。守り方と残る危険は [docs/security.md](docs/security.md)。

実際のブラウザーでの確認: `node src/virtual/tools/browser-check/run.mjs "<Firefox か Chrome の実行ファイル>"`。隠れたタブ、遅い端末、長時間の操作などは、同じ場所の `environments.mjs`。ゲーム本体の画面で、新規ゲームから CT-01〜08 を順番に合格まで進める確認は、同じ場所の `game.mjs`（使い方は同じ）。

### SQLite と PostgreSQL

中身は SQLite で、利用者と権限、MVCC、行ロック、並行する取引、WAL は再現できない。違いと PGlite の検証結果は [docs/sqlite-postgresql.md](docs/sqlite-postgresql.md)。

## ゲーム基盤との接続（`adapter.mjs`）

CT-01・02・08 のゲームへの接続に使っている（[統合の記録](../../docs/VIRTUAL-INTEGRATION.md)）。状態は JSON の文字列1つなので、`attempt.terminal` などにそのまま保存できる。

| `src/core/terminal.mjs` | アダプター |
| --- | --- |
| `newTerminal()` | `adapter.create()` |
| `command(state, workspace, line)` | `adapter.command(state, line)`。戻り値は同じ `{ code, data, state }` |
| `validTerminal(state)` | `adapter.valid(state)` |
| `evaluateTerminal(conditions, state, workspace)` | `adapter.evaluate(state)`。`passed`、`code`、`cases`、`hiddenFailures` に、助言の `comments` を足した形 |

`adapter` は `createWorkspaceAdapter(task, cases, { network })` で業務ごとに作る。エディターの内容も仮想ファイルなので、`workspace` は渡さず `writeFile` と `readFile` を使う。SQL の業務は `evaluateSqlTask(cases, submission, engine, publicOnly)` で、同じ形の結果を返す。履歴は保存の対象外で、アダプターを通すと `history` は今の1行だけになる。

DBE の業務は、Codex がゲームに入れた（DBE-08 を除く。SQL は用意した候補から選ぶ形）。端末の補完と履歴、CT-08 の入力欄の改善は、ゲームに入れた。CT-06 を結果で判定する差分案は [`integration/free-query.patch`](integration/free-query.patch)（未適用。設計の判断が要る）。画面からの使い方は [自主練習](../../docs/PRACTICE-LAB.md)。

ゲームのサーバーは決めたファイルだけを配信する。`adapter.mjs` などから新しいファイルを読み込むときは `serve.mjs` の一覧にも要る。抜けは `served-modules.test.mjs` で見つかる。

## 研修と業務（`training/`）

`tasks/` は画面に出してよいデータ、`cases/` は評価用のデータ。評価するときだけ `cases/` を読み込む。文字列の配列は、改行でつないで使う。

- SQL: `evaluateSql({ cases, submission, engine })`。ケースごとに新しい DB で実行し、結果と状態を比べる。CT-06 の提出は `{ filter, join, aggregate }`。非公開ケースは、合否と助言だけを返す。
- ワークスペース: `workspaceScenario(task, cases)` を `createRuntime` に渡し、`evaluate` で判定する。`explainUnmet` で、足りない点を文にする。
- レビュー: `reviewOf(task, evaluation)` が、SQL の評価結果を NPC の指摘に変える。

- 共通研修の進行: `createLesson({ task, cases, sql })`（`lesson.mjs`）。実演、誘導、自主作業、提出、レビュー、修正の状態と、NPC の発言などのできごとを返す。使い方はファイルの冒頭にある。
- 実物との違いの資料: `help differences` と、`commands.mjs` の `DIFFERENCES`。業務ごとの違いは、教材の `fidelity` にある。

状態の一覧は `catalog.mjs`。

| ID | 内容 | 状態 |
| --- | --- | --- |
| CT-01、CT-02、CT-06、CT-08 | ファイル管理、コマンド、DB 基礎、Git・チーム開発 | 実装・検証済み |
| DBE-01 | 月次売上集計 | 実装・検証済み |
| DBE-02 | 未購入顧客の抽出 | 実装・検証済み |
| DBE-03 | データ品質チェック | 実装・検証済み |
| DBE-04 | 第3正規形と ER 図 | 実装・検証済み |
| DBE-05 | DDL と整合性制約 | 実装・検証済み |
| DBE-06 | ランキング・累計・前月差 | 実装・検証済み |
| DBE-07 | 安全なデータ修正 | 実装・検証済み |
| DBE-08 | 最小権限のロール | 教材用のモデル（`db/roles.mjs`）で動く。本物（PGlite）でも同じ評価になることを確認済み。ゲームには未接続 |
| DBE-09 | 論理削除と VIEW | 実装・検証済み |
| DBE-10 | 実行計画と索引 | 実装・検証済み。実行計画は SQLite のもの |
| DBE-11 | デッドロック | 模擬。教材用のモデルで、本物との比較はしていない。承認待ち |
| DBE-12 | 段階的なスキーマ移行 | 実装・検証済み。移行中のロックは再現しない |
| DBE-13 | バックアップと時点指定の復旧 | 模擬。教材用のモデルで、本物との比較はしていない。承認待ち |
| DBE-14 | 個人情報のマスキング | 実装・検証済み。元の表の権限は扱わない |
| DBE-15 | 複合的な性能障害 | 実装・検証済み。処理量は SQLite の命令数で測る |

`toPackTask(task)`（`adapter.mjs`）で、`fixtures/foundation-pack.json` の業務と同じ形になる。教材パックにない項目は `review`、`steps`、`status`、`fidelity`、`lesson`。評価器の ID は `virtual.sql`、`virtual.workspace`、`virtual.postgres`。正本は Gemini の `content/` なので、取り込むときに形式と文面を合わせる。
