# Antigravity 向け UI 接続ガイド

画面に要るデータは、どれも JSON で表せる値で返る。DOM は作らない。ここにある部品をゲームで使えるかは、Codex の接続が先に要る。

## ターミナル

```js
const { code, data, subject, state } = adapter.command(state, line);
```

- 簡易ターミナル: `code` が `OK` 以外なら失敗。文は `data.stdout`。
- 仮想 Linux: 失敗したコマンドも `code` は `OK` で、`data.exitCode` と `data.stderr` で表す。`stdout` と `stderr` は別の色にできる。`LIMIT_EXCEEDED` だけは `subject` に説明が入り、その行は取り消されている。
- 1行は 4,096 文字まで。貼り付けた複数行も、改行を含む1つの文字列で渡せる。
- 出力は必ず `textContent` で入れる。HTML として扱わない。
- Tab での補完は `completeLine(line, adapter.inspect(state), cursor)`、上下キーの履歴は `createHistory()`（`completion.mjs`）。キーの割り当てと `Ctrl+C` は画面側の仕事。命令は同期で終わるので、途中で止める操作はない。

## 画面用の要約

`adapter.inspect(state)` が、ファイル、Git、PR、仮想 Linux の状態をまとめて返す。

| 画面 | 使う項目 |
| --- | --- |
| プロンプト | `system.user`、`system.hostname`、`cwd` |
| ファイル一覧、エディター | `inspect` の一覧と、`readFile`、`writeFile`、`removeFile` |
| Git と PR | `git.branches`、`git.head`、`git.conflicts`、`git.remote.pulls`。履歴は `git log --graph --oneline --all` の出力。操作は、`pullDiff`、`openPull`、`submitReview` |
| タスクマネージャー | `system.processes`、`system.units`、`system.memory`、`system.disks` |

## データベース

`createSqlClient({ workerUrl, wasmUrl })` で Worker を作り、`client.call(名前, ...)` を呼ぶ。`workerUrl` は用途で選ぶ。

| 画面 | 呼び出し（`workbench-worker.mjs`） |
| --- | --- |
| 接続の一覧 | `list`、`use`、`create`、`drop` |
| 表、列、制約、索引、VIEW、トリガー | `catalog` |
| ER 図 | `er`。箱と線のデータ。配置は画面側 |
| 表の編集 | `records(表, { page, size, orderBy, descending })`、`insertRecord`、`updateRecord`、`deleteRecord`。`editable` が `false` の表は読むだけ |
| ER 図（配置、主キー、外部キー、多重度まで） | `diagram` |
| テーブル定義書、索引の確認 | `definitions(説明)`、`indexes` |
| 変更の前の確認 | `preview(sql)`。変わる件数と、`WHERE` がないなどの警告 |
| 実行の中止 | `client.cancel()` |
| SQL の入力と履歴 | `execute`、`history`、`transaction` |
| 実行計画 | `plan` |
| CSV | `importCsv`、`exportCsv` |
| 控えと差分 | `backup`、`backups`、`restoreBackup`、`compare`、`verify` |

- エラーには `diagnosis: { code, title, line, hint }` が付く。画面に出すのは `title` と `hint` を先に、原文は後に。
- `restarted: true` は、Worker を作り直した印。取引中の変更が消えたことを知らせる。
- 時間がかかるので、実行中は操作を止め、`WORKER_TIMEOUT` まで最大 5 秒（隠れていたタブでは、それより長く）待つ。

## 業務、書類、CI/CD

- 業務: `task` の `title`、`instructions`、`guidance`、`dialogue`、`fidelity.notes`。`fidelity` は「模擬」の説明なので、必ずどこかに表示する。
- 指摘: `readFeedback(comment)` で、場所、理由、あるべき状態、ヒントに分かれる。
- チケット、障害、変更: `ticketView`、`incidentView`、`changeView`。正解は含まない。
- 仕様書、進め方、確認の観点、成果物の種類: `briefOf(task)`（`training/briefs.mjs`）。成果物の一覧と書き漏れ: `artifactsView(state)`（`business/artifacts.mjs`）。
- 誤りの種類: 評価結果の `diagnosis`。`suspects` は推測なので「〜かもしれません」と見せる。
- 障害報告の画面には、「再調査に戻す」ボタン（`{ type: 'incident.reopen' }`）が要る。解決や終了の後に指摘を受けたとき、これがないと直せない。書いた内容は残る。確認専用の小さな画面 `tools/browser-check/records-screen.mjs` が、入力、選択、ボタンだけで合格まで進む例になる。
- 端末、エディター、PR の研修: 同じ場所の `workspace-screen.mjs` が例になる。仮想 Linux では、失敗したコマンドも `code` は `OK` なので、`data.stderr` を必ず表示する。よくある失敗には `events` に先輩の助言も付くが、知らないエラーには付かない。研修の状態は `state.practice`（誘導まで）と `state.work`（自主作業から）に分かれ、ファイルの一覧と中身は、それぞれの環境のアダプターの `inspect` と `readFile` で読む。
- CI/CD: `delivery.overview(state)`。工程の結果、リリース、各環境の今の版。

`cases` と `solution` は表示しない。
