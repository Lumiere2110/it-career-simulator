# Codex 向け接続ガイド

`src/core`、`serve.mjs`、`index.html`、`src/main.mjs` は変更していない。下は、採用するときの手順の提案。

## 決めてほしいこと

1. 追加実務、長期プロジェクト、CT-09・CT-10 の補助演習の採用と、正式な ID、職種、前提
2. 自由入力の SQL を本番で使うか（残る危険は [security.md](security.md)）
3. DBE-08 を教材用の権限モデル（`db/roles.mjs`）で公開してよいか。PGlite を同梱する案もある（比較は [sqlite-postgresql.md](sqlite-postgresql.md)）
4. LP-01〜03、LP-06 と、既存の PJ-01〜03 の関係（`links` は対応の目安で、接続はしていない）

## 配信

`serve.mjs` は決めたファイルだけを配る。使う機能に合わせて、次を足す。今のゲームが読み込むファイルから、新しいファイルへの import は増やしていない（`served-modules.test.mjs`）。

| 機能 | 足すファイル（`src/virtual/` から） |
| --- | --- |
| 仮想 Linux | `os/*.mjs` |
| 追加実務 | `jobs/` と `os/`、`training/evaluate-database.mjs` |
| 長期プロジェクト | 上に加えて `projects/`、`business/records.mjs` |
| 端末の補完と履歴 | `completion.mjs`、`os/manual.mjs` |
| 研修の用語と提出前の確認 | `training/primer.mjs` |
| 成果物 | `business/artifacts.mjs` |
| DBE の仕様書、誤答の説明、練習用の環境 | `training/briefs.mjs`、`diagnosis.mjs`、`practice-labs.mjs`、`db/roles.mjs`、`sessions.mjs`、`recovery.mjs`、`os/time.mjs` |
| データベース管理 | `db/workbench.mjs`、`catalog.mjs`、`diagnose.mjs`、`csv.mjs`、`features.mjs`、`impact.mjs`、`design.mjs`、`browser/workbench-worker.mjs` |
| 業務用の SQL の Worker | `browser/practice-worker.mjs` と、追加実務、長期プロジェクトの全部 |

## 業務をゲームに入れる

```js
const job = createJob(key, seed);
const adapter = createWorkspaceAdapter(job.task, job.cases, { system: linux }); // 端末と Git
attempt.terminal = adapter.create();
const { code, data, state } = adapter.command(attempt.terminal, line);
const report = adapter.evaluate(attempt.terminal);                               // { passed, cases, comments, ... }
```

- SQL は `practice-worker.mjs` の `evaluate(cases, submission, publicOnly)` を、`createSqlClient` から呼ぶ。
- 保存は、業務の ID、シード、提出、アダプターの `state` だけ。共通の保存形式は変えていない。
- 既存のゲームは `{ system }` を渡さないので、今の保存データと動きは変わらない。
- 承認、解放、プロジェクトの進行は、ここでは持たない。`deliver` の `artifact` は、`pack.projects[].deliverables` と同じ `{ id, taskId, role, title, data }` に `producer` を足した形で、`data` は `projectId` を含む JSON の文字列。

## 差分案

[`../integration/terminal.patch`](../integration/terminal.patch) は、`main.mjs` の端末に Tab 補完と ↑↓ の履歴を足し、結果を文字で表示する。main の bc4fe89 に当てて、CT-02 をブラウザーで操作して確かめた。ゲーム本体のテスト（`test/`、`test/ui/`）も通る。保存データは変わらない。

```
git apply src/virtual/integration/terminal.patch
```

`serve.mjs` の `modules` にも、次の1行が要る（このファイルは改行が CRLF なので、差分には入れていない）。

```js
  'src/virtual/completion.mjs', 'src/virtual/os/manual.mjs',
```

[`../integration/training-ui.patch`](../integration/training-ui.patch) は、CT-08 の画面の使いにくい点を2つ直す。変えるのは `main.mjs` だけで、保存データと `serve.mjs` は変わらない。

- 練習用 `menu.txt` の欄に、今のファイルの内容を出す。書きかけの入力は、ほかの操作をしても残る。「今の内容を開く」で、書きかけを捨てて読み直す。
- 模擬 PR の操作が断られたとき、`REVIEW_REQUIRED` などの記号だけでなく、次にすることを文で出す。

main の bc4fe89 とこのブランチの両方に当て、Chrome と Firefox で CT-08 を合格まで操作して確かめた。`terminal.patch` とは、どちらを先に当ててもよい。当てた後は `tools/browser-check/game.mjs` が、この2点も確かめる。

[`../integration/free-query.patch`](../integration/free-query.patch) は、CT-06 を、検索の書き方ではなく結果で判定する。変えるのは `src/core/virtual-pack.mjs` とそのテスト。**ADR-001 の「プレイヤーの SQL 文字列を評価器へ渡す方式は、検証を終えるまで有効にしない」の見直しになるので、採用は設計の判断が要る。**

- `statements.mjs` の `readQuery` が、短い `SELECT` 1つだけを通す。読めるのは2つの表だけで、全部で6回まで。`WITH`、`UNION`、文字列の連結、決めたもの以外の関数は断る。表の大きさが決まっているので、手間にも上限がある。
- 動かすのは、時間とメモリの上限がある `dbeEngine` だけ。渡されないとき（`sql.js` だけのとき）は、今までの固定の形で判定する。
- 確かめたこと: 無作為に組み立てた約270万件で、ほかの表の内容が出たもの、時間切れ、データの変更は0件。通した検索で最も重い形でも約30ミリ秒（Node.js）。
- 残る危険: SQLite 自体に欠陥があれば、この検査では防げない。Worker や別オリジンでの隔離はしていない。

ほかは、次の形でつなぐ。

| 機能 | 変える場所 |
| --- | --- |
| 研修の「動作確認」と用語 | `ct-practice.mjs` の `createLesson({ task, cases, sql, primer: PRIMERS[task.id], confirmed })`。画面に `{ type: 'check' }` のボタンと `primer.terms` を足す。CT-06 は `allowed` にない文を断るので、自由入力を許すまでは選択式のまま |
| SQL の中止 | `createSqlClient` の `cancel()`。実行中は `CANCELLED` で終わり、最後に確定した状態から続く |
| 変更の前の確認 | `workbench-worker.mjs` の `preview(sql)`。実際には変えず、件数と警告を返す |
| DBE-08 | `serve.mjs` の教材の一覧に `DBE-08` を足し、`createEvaluators()` で評価する。権限の一覧は `createPermissionLab` の `matrix()`。「教材用のモデル」と画面に出す |
| 継続業務 | `practice-worker.mjs` の `work(seed, number)` と `assess(...)`。保存はシードと番号 |
| 成果物 | 業務ごとに `createArtifacts(task.id, briefOf(task).deliverables.map(item => item.kind))` を持つ。共通の保存形式に置く場所は Codex が決める |

## プログラマーの実行環境とのつなぎ目

- CI/CD（`cicd/pipeline.mjs`）の `runners` に、プログラムのテストを動かす関数を渡せる。形は `(input) => { passed, log, artifacts }` で、同期の関数だけ。非同期の実行環境は、先に動かした結果を返す runner にする。
- `createDbClient(db)` は、プログラムから SQL を1文ずつ、値を `?` で渡して呼ぶ窓口。

## 業務記録

`business/records.mjs` は、チケット、障害報告、変更申請の中身だけを持つ。進み具合は `ticketView(state, definition, id, progress)` の `progress` に、ゲームの状態を渡す。

## 統合するときの確認

```
node --test "test/virtual/*.test.mjs"
node --test "test/*.test.mjs"
node src/virtual/tools/browser-check/run.mjs "<Chrome か Firefox の実行ファイル>"
node src/virtual/tools/browser-check/game.mjs "<Chrome か Firefox の実行ファイル>"   # ゲーム本体の画面で、新規ゲームから CT-01〜08 を順番に合格まで進める
```
