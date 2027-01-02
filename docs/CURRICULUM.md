# 教材の管理

業務の一覧と状態は [教材カタログ](CATALOG.md)。

## 教材の版

| 版（`programmerCurriculum`） | 使う場面 |
| --- | --- |
| 3 | 新規ゲーム。実際に操作する教材（`pack.practical`） |
| 2、なし | 前の版のセーブ。元の教材のまま続く。画面のボタンで 3 に切り替えられ、切り替え前の控えが残る |

業務の ID は版で変えない。継続業務の正式な ID は `CONT-PG-01〜15`、`CONT-DBE-01〜15`、`CONT-NE-01〜15`。前の版の `PG-NEXT-*`、`DBE-NEXT-*`、`GEN-*` は、前のセーブを読むためだけに残す。

## 1件の業務の流れ

背景 → 用語 → 実演 → いっしょに練習 → 自主作業 → 動作確認 → 提出 → レビュー → 修正と再提出 → 振り返り。中身は `src/content/study.mjs` と `src/programmer/code/lessons.mjs` にある。実演と練習は写しの環境で動き、提出する作業を変えない。

## Gemini 教材の不足一覧（2027-01-03）

すべてのリモートブランチ、PR、課題、手元の作業フォルダーを `CONT-PG-`、`CONT-DBE-`、`CONT-NE-`、会話、用語集の名前で探したが、次の原稿は見つからなかった。**取り込んでいない。** 届いたら、同じ ID のまま置き換える。

| 教材 | 今の扱い |
| --- | --- |
| 共通研修・部門別研修・専門研修の正式原稿 | Claude Code が書いた暫定教材 |
| PG・DBE の正式原稿（PG-01〜15 の改訂指定は反映済み） | 暫定教材 |
| 継続業務 45 件の原稿 | 暫定教材（PG は `continuous-pg.mjs`、DBE は `continuous-db.mjs`、NE は Antigravity の生成器） |
| NPC の会話 100 件 | 3D オフィスの `npc-dialogues.json`（Antigravity 作、3人分）だけを使う |
| 技術資料 20 テーマ、用語集 200 語 | 暫定教材（`src/content/handbook.mjs`、`glossary.mjs`） |
| 連携 3 件の仕様書と成果物 | 暫定教材（`src/content/projects.mjs`） |

## 継続業務の作り方

`src/core/continuous.mjs` が、3職種の生成器を同じ形で扱う。受けるときに、正解（書き方の違うものを2つ以上）で合格し、最初の状態と、よくある誤りでは不合格になることを、実際に動かして確かめる。だめなら枝番を進めて作り直す。

変わる条件は、`range(最小, 最大, 刻み)`（範囲）か `oneOf(値, 値, …)`（選択肢）で書く。ただの配列は、どちらの意味か分からないので受け付けない（`src/core/continuous-params.mjs`）。

## 担当の境界

| 担当 | ファイル |
| --- | --- |
| Antigravity | `src/ui/**`、`src/network/**`、`assets/ui/career-office.css`・`desktop-ui.css`・`visual-learning.css`、3D、NPC の動き、ネットワークの構成画面と教材（NE、CT-05・07、`CONT-NE`） |
| Claude Code | `src/core/**`、`src/content/**`、`src/programmer/**`、`src/virtual/**`、`assets/ui/workbench.css`、`serve.mjs`、`index.html`、`main.mjs`、`fixtures/**`、`test/*.test.mjs`、`tools/**` |

新しい画面を仮想PC に足すときは、`data-work-app="<アプリ名>"` の要素を作れば、同じ名前の窓に入る。配信するファイルは `serve.mjs` に登録する（担当は Claude Code。PR に書いてあれば足す）。

### Antigravity に頼むこと

- NE-01〜15 と CT-05・07 の構成は、今は JSON を直接書く。`src/ui/network-visualizer.mjs` の編集ツールを業務の入力に使えるようにする。入口は `createNetworkEditor(container, { text, onChange(text) })` の形を望む（`text` は今の JSON と同じ）
- `career-shell.mjs` の `parseLiveTopology` が、描画のたびに JSON を読み直している
