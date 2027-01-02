# 引き継ぎ資料（2027-01-03、0.10.0）

Codex の停止中は、Claude Code が主な開発と統合を担当している（作業の目安は Claude Code 70%、Antigravity 30%）。Codex が戻ったら、このファイルから読む。

## いまの状態

- 業務ごとの状態は [教材カタログ](../CATALOG.md)、変わったことは [0.10.0 の更新履歴](../RELEASE-0.10.md)
- main に入れた PR: [#48](https://github.com/Lumiere2110/it-career-simulator/pull/48) コードの実行環境と研修、[#49](https://github.com/Lumiere2110/it-career-simulator/pull/49) 継続 NE 業務と 3D（Antigravity）、[#50](https://github.com/Lumiere2110/it-career-simulator/pull/50) 自由入力の SQL、[#51](https://github.com/Lumiere2110/it-career-simulator/pull/51) 連携 9 ルートとメール、[#52](https://github.com/Lumiere2110/it-career-simulator/pull/52) 技術資料と用語集、その次の PR で継続業務と保存の移行
- Codex の作業フォルダー（`codex/programmer-curriculum-v2`）の未コミットの変更は、触っていない

## 決めたこと

| 内容 | 理由 |
| --- | --- |
| 新しい教材は `programmerCurriculum: 3`（`pack.practical`）。前のセーブは元の教材のまま | 途中の作業の形が違う。切り替えは本人が選び、控えを残す |
| 業務の ID は変えない。継続業務は `CONT-*-01〜15`、受けた1件は `CONT-PG-01@番号` | 同じ業務が、いくつもの ID を持たないようにする |
| `PG-NEXT-*`・`DBE-NEXT-*`・`GEN-*` は、受けたことのあるセーブでだけ見せる | 前のセーブを読むため |
| 継続業務で保存するのは `{ template, seed, branch }` だけ | 作り直せば同じ業務になる。生成器を変えるときは、下の注意を読む |
| 自由入力の SQL は、処理の量・時間・値の長さ・関数を絞ったメモリ上の DB で動かす | [ADR-002](../ADR-002-sql-input.md) |

**生成器を変えるときの注意**: 乱数を使う順番や条件を変えると、同じ番号の業務が別の内容になり、受けている途中の人の作業と合わなくなる。変えるときは、今の定義を残し、新しい番号の範囲か、新しいテンプレートとして足す。

## 残っていること

1. DBE-08。PostgreSQL 互換の環境（PGlite など）の容量、初期化の時間、隔離、保存を測ってから決める。教材用の権限モデル（`src/virtual/db/roles.mjs`）はある
2. NE の構成を、JSON ではなく画面で編集する（Antigravity。[頼むこと](../CURRICULUM.md)）
3. Gemini の正式原稿の反映。届いたら同じ ID のまま置き換える
4. 3D の描画、マウスの固定、日本語入力を、人が実際の画面で確かめる

## 確認の方法

```
npm ci --ignore-scripts
npm test
node src/virtual/tools/browser-check/game.mjs "<Chrome か Firefox の実行ファイル>" [start | database | programmer | network | saves]
```

最後の行は、画面を出さずにブラウザーを動かし、入社から継続業務までを、ボタンと入力欄だけで進める。部分ごとに分けて、同時に動かせる。部分を書かなければ、`saves` 以外を1回で続けて進める。

教材を変えたら `node tools/catalog.mjs` でカタログを作り直す。公開版は `my_web` の `tools/build-it-career-simulator.mjs` で作る。

## 作業の約束

main への直接プッシュと強制プッシュはしない。ほかの担当のブランチは変えない。ファイルの担当は [教材の管理](../CURRICULUM.md)。
