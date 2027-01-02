# Codex 向け接続ガイド

`src/core`、`serve.mjs`、`index.html`、`src/main.mjs` は変更していない。下は、採用するときの手順の提案。

## 決めてほしいこと

1. 追加実務、長期プロジェクト、CT-09・CT-10 の補助演習の採用と、正式な ID、職種、前提
2. 自由入力の SQL を本番で使うか（残る危険は [security.md](security.md)）
3. DBE-08 のための PGlite の同梱（結果は [sqlite-postgresql.md](sqlite-postgresql.md)）
4. LP-01〜03、LP-06 と、既存の PJ-01〜03 の関係（`links` は対応の目安で、接続はしていない）

## 配信

`serve.mjs` は決めたファイルだけを配る。使う機能に合わせて、次を足す。今のゲームが読み込むファイルから、新しいファイルへの import は増やしていない（`served-modules.test.mjs`）。

| 機能 | 足すファイル（`src/virtual/` から） |
| --- | --- |
| 仮想 Linux | `os/*.mjs` |
| 追加実務 | `jobs/` と `os/`、`training/evaluate-database.mjs` |
| 長期プロジェクト | 上に加えて `projects/`、`business/records.mjs` |
| データベース管理 | `db/workbench.mjs`、`catalog.mjs`、`diagnose.mjs`、`csv.mjs`、`features.mjs`、`browser/workbench-worker.mjs` |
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
```
