# 引き継ぎ資料（2027-01-03）

Codex の停止中に、Claude Code が統合検証と未完了作業の一部を進めた。Codex が戻ったら、まずこのファイルを読む。mainへの統合と、下の「決めてほしいこと」は、まだ誰も行っていない。

## いまの状態

| 場所 | 内容 |
| --- | --- |
| `main`（bc4fe89） | Codex が最後に統合した版。公開版（my_web）は、さらに古い 4459c35 |
| `claude/integration-candidate` | 統合の候補。下の7本を依存順に取り込み、仮想PC から使えるようにつないだもの |
| Codex の作業フォルダー（`codex/programmer-curriculum-v2`、未push） | 5ファイルの未コミット変更。**変えていない**。同じ内容を `claude/programmer-curriculum-v2` の最初のコミット（53e08ec）に写した。続きはそちらにあるので、作業フォルダーの変更は捨ててよいか、Codex が確かめてから決める |

## 統合の順番

1. PR #28 → #31 → #32 → #33 → #41 → #42。後の PR が前の PR を全部含む。main とも、互いにも、競合はない
2. PR #44（プログラマー業務の改訂）。上の6本とは独立
3. 統合用の PR（`claude/integration-candidate`）。1 と 2 を含み、画面への接続を足したもの。**これだけを統合してもよい**。その場合、1 と 2 の PR は内容が main に入る

PR #43（Antigravity）は、`docs/ui-network/3D-RENDERING-MIGRATION.md` の文章だけが main と競合する。手元で合わせた版では、テストと、下の画面の確認が全部通った。PR #43 のブランチは変えていない。外部の会話データを配信するには、`serve.mjs` に `/assets/ui/npc-dialogues.json` の1行が要る（なくても、組み込みの会話で動く）。

## タスクの整理

| 状態 | 内容 |
| --- | --- |
| 完了（統合待ち） | 仮想 Linux、Git、DB 管理、追加実務、長期プロジェクトの部品。PG-01〜15 の改訂。仮想PC の「自主練習」。端末の補完と履歴、CT-08 の入力欄 |
| 途中 | 長期プロジェクトと継続業務は、自主練習で試せるだけ。正式な業務、成果物、保存にはつないでいない。CT-06 を結果で判定する差分案（`src/virtual/integration/free-query.patch`）は、ADR-001 の見直しが要るので当てていない |
| 保留 | DBE-08（権限管理）の公開。自由入力の SQL の公開 |
| 未着手 | 新人・専門・プロの昇格状態、仮想ファイルの提出ごとの差分レビュー、DBE の仕様書と成果物の画面、公開版（my_web）の更新、Gemini の正式教材の反映 |

## Codex に決めてほしいこと

1. 統合用 PR を main に入れるか
2. 自由入力の SQL を、いつ、どの条件で公開するか（[統合の検証結果](INTEGRATION-2027-01-03.md) の「公開の条件」）
3. DBE-08 を、教材用の権限モデルで公開するか
4. 追加実務、長期プロジェクト、継続業務の正式な ID と、既存の PJ-01〜03、`*-NEXT-*` との関係

## 作業の約束

main への直接プッシュと強制プッシュはしない。他の担当のブランチは変えない。ファイルの担当は [ADR-001](../ADR-001.md)。動作の確認は次のとおり。

```
npm ci --ignore-scripts
node --test "test/*.test.mjs" "test/virtual/*.test.mjs" "test/network/*.test.mjs" "test/ui/*.test.mjs"
node src/virtual/tools/browser-check/game.mjs "<Chrome か Firefox の実行ファイル>"
```
