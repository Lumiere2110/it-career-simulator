# 教材の追加方法

業務 ID、職種、前提、解放の順番は Codex が決める。ここで作る教材は、`status: 'proposal'` と暫定の ID にする。教材の正本は Gemini の `content/` で、`training/` は暫定版。

## 置き場所

| 種類 | 場所 |
| --- | --- |
| 固定の業務 | `training/tasks/<ID>.json`（画面に出す）と `training/cases/<ID>.json`（評価用） |
| データを変えて何度も作る業務 | `jobs/db/`、`jobs/os/`、`jobs/git/` のテンプレート。[業務の生成方法](job-generation.md) |
| 複数の工程 | `projects/` |

`cases/` と `solution` は、画面に渡さない。評価は Worker かゲーム基盤の中だけで行う。

## SQL の業務（`cases`）

```json
{
  "taskId": "X-1",
  "cases": [
    { "id": "basic", "visible": true, "setup": ["CREATE TABLE t (...);"], "checks": [{ "kind": "result", "columns": ["n"], "rows": [[1]], "feedback": "..." }] }
  ]
}
```

- 公開ケースを1つ、非公開ケースを2つ以上。非公開では、空の表、`NULL`、同じ値、境界の日付など、公開ケースにない条件を試す。
- 実在の会社、人、連絡先を使わない。メールアドレスは `example.test`、電話番号は架空の番号にする。

## 端末の業務

`task.starter.workspace` が最初の状態で、`cases.condition` が判定になる。仮想 Linux を使うときは `workspace.system` を書く。使える項目は `os/kernel.mjs` の `create`、プログラムの書き方は `os/machine.mjs` の冒頭にある。

## 必ず足す確認

1. 何もしない提出が不合格になる
2. 模範解答と、考え方の違う別の答えが合格する
3. よくある誤りが、狙った指摘とともに不合格になる
4. 頼んでいない変更をした提出が不合格になる
5. `fidelity` に、模擬であることと本物との違いが書いてある

テストは `node --test "test/virtual/*.test.mjs"`。ゲームに配信するファイルを増やすときは `serve.mjs`（Codex）の一覧にも要る。
