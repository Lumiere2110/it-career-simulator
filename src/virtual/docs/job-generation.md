# 業務の生成方法

`jobs/`。68 種のテンプレートから業務を作る。一覧は [job-catalog.md](job-catalog.md)。

```js
import { createJob, listJobs, standardJobs } from './jobs/index.mjs';
const job = createJob('X-DB-07', 'run-42'); // { task, cases, solution }。知らない ID や使えないシードなら null
```

- シードは英数字、`_`、`-` の 32 文字まで。同じ ID とシードからは、必ず同じ業務ができる。保存するのは ID とシードだけでよい。
- `standardJobs()` は、シード 1 の 68 件。固定の追加実務として使う。追加実務 68 件とテンプレート 68 種は、別々に作ったものではなく、同じものの2つの使い方。
- 難しさをレベルや経験値で変える仕組みはない。変わるのは、題材、数値、データ、故障の場所。
- `job.solution` は模範解答と誤答で、テスト用。画面に渡さない。

## 継続業務（DB エンジニア）

`jobs/continuous.mjs`。7つの分野（データ抽出、集計、データ不整合、制約違反、性能改善、安全なデータ修正、スキーマ更新）を巡って、次の業務を選ぶ。

```js
const queue = createContinuousWork({ engine, seed: 'run-1' });
const { number, category, key, seed, task, cases } = queue.at(0);
```

- 同じシードと番号なら、途中から作っても同じ業務になる。保存するのはシードと番号だけでよい。
- 一巡の中で分野は重ならない。分野の中でも、全部のテンプレートを1度ずつ使ってから次に進む。
- 渡す前に、模範解答と別解が合格し、初期状態、空の提出、よくある誤答が不合格になることを、実際に動かして確かめる（`verifyJob`）。合わなければ枝番を変えて作り直し、5回とも合わなければ例外にする。2027-01-02 に 15 シードの 630 件を作り、作り直しは 0 件だった。1件の用意は最長で約 0.6 秒なので、Worker（`practice-worker.mjs` の `work`）で呼ぶ。
- 権限、同時実行、復旧の業務は含まない。何件まで出すか、いつ出すかは、ゲーム基盤が決める。

## テンプレートの書き方

```js
{ key: 'X-OS-99', title: '...', topic: '...', themes: [...],
  build({ r, theme }) { return { brief, talk, guidance, workspace, checks, answer, others, wrong }; } }
```

- 乱数は `r`（`jobs/kit.mjs` の `createRandom`）だけを使う。`Math.random` と日時は使えない（`isolation.test.mjs` が見つける）。
- DB の業務は、正解の SQL を `reference` に書く。評価は、提出と正解の結果を比べる。
- `checks` は `[名前, 条件, 指摘]`。指摘は `feedback(場所, 理由, あるべき状態, ヒント)` で作る。

## 保証と確かめ方

| 保証 | 確かめ方 |
| --- | --- |
| 同じシードで同じ業務 | 2回作って比べる |
| 必ず解ける | 模範解答を実際に動かして合格 |
| 最初の状態で合格しない | 何もせずに評価 |
| 複数の正解 | 別の答え（`others`）も合格 |
| 評価の正しさ | 誤答（`wrong`）が不合格 |
| 初期化 | 最初の状態を作り直して同じ |
| 保存と復元 | 途中で保存し、復元しても結果が同じ |

`JOB_SEEDS=1,2,3 node --test test/virtual/jobs-os.test.mjs` で、試すシードを変えられる。

## 長期プロジェクト

```js
const projects = createProjects(DEFINITIONS, { engine, system: linux });
const artifacts = projects.npcArtifacts('LP-01', seed);               // ほかの職種（NPC）の資料
const { data: job } = projects.open('LP-01', 'design', artifacts, seed);
const { data } = projects.deliver('LP-01', 'design', artifacts, submission, seed);
if (data.report.passed) artifacts.push(data.artifact);               // 次の工程の材料
```

進行は持たない。どの工程か、承認されたかは、ゲーム基盤が決める。次の工程は、模範解答ではなく、プレイヤーが実際に出した成果物から作る。表の名前や書き方がほかの人と違っても、そのまま続けられる。

| code | 意味 |
| --- | --- |
| `NOT_FOUND` | 知らないプロジェクト、工程、シード |
| `MISSING_ARTIFACT` | 前の工程の成果物がない（`subject` がその ID） |
| `BROKEN_ARTIFACT` | 成果物が壊れているか、ほかの案件のもの |
| `INVALID_ARGUMENT`、`INVALID_SAVE` | 提出の形が違う |
| `LIMIT_EXCEEDED` | 成果物が 64 KiB を超えた |
