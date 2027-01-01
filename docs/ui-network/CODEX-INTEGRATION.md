# Antigravity 品質向上・視覚教材基盤・UI統合ガイド（Codex 向け）

本ドキュメントは `antigravity/quality-and-visual-v2` ブランチ（最新 `main` v7 ベース）で実装した品質向上・可視化・3Dオフィス改善・仮想デスクトップ改善・汎用視覚教材基盤・ブラウザーQA の引き継ぎ資料です。

## 1. 競合防止と変更境界の遵守

- **無変更を維持した Codex / 他AI管理ファイル**:
  - `src/core/**`（`game.mjs`, `network-career.mjs`, `virtual-pack.mjs`, `dbe-plans.mjs` 等）
  - `src/virtual/**`, `src/programmer/**`, `fixtures/**`
  - ルートファイル（`index.html`, `main.mjs`, `serve.mjs`, `package.json`）
- 既存 PR（#8, #11, #13）のブランチは無断変更せず、最新 `origin/main` (`d84e4e4`, pack v7) から独立ブランチ `antigravity/quality-and-visual-v2` を作成しています。

## 2. 主な実装・品質向上内容（Task 1〜Task 9）

1. **Task 1（ネットワークシミュレーター品質向上）**:
   - `src/network/simulator.mjs`:
     - DNAT 往路・復路逆変換（`DNAT逆変換`）および NAPT ポート対応付けの双方向化
     - ネットワークアドレス / ブロードキャストアドレスの不正ホストIP送信拒否
     - 全12段階の可視化メタデータ出力（Ethernet / ARP / MAC学習 / IP / ルーティング / TTL / VLAN 802.1Qタグ変化 / NAT変換 / ACL判定 / TCPフラグ / DNS `traceDnsQuery` / DHCP DORA `traceDhcpFlow`）
   - `src/network/model.mjs`:
     - `EDUCATIONAL_MODEL_LIMITATIONS` に教育用モデルの再現範囲（`modelScope`）と実機との差異（`realDifference`）を全プロトコル分野で明記
   - `src/network/jobs/{pilot-jobs,advanced-jobs}.mjs`:
     - 全15業務について不正設定・ズルによる偽合格（DHCP固定IP回避、VLAN平坦化、RTR-INTERNALのstateful改ざん、defaultAction permit、STP物理ケーブル切断、NE-01容量不足IF、NE-02ルーター改ざん等）を防止
     - NE-11 VRRP 評価に非破壊クローンによるフェイルオーバー検証を追加
2. **Task 2（初心者向けネットワーク可視化）**:
   - `src/ui/network-visualizer.mjs`: ICMP/TCP/UDP・DNS問い合わせ・DHCP(DORA)の3モード切替、再生/一時停止/最初/戻る/次へ/ステップジャンプ/速度調整（0.5x/1x/2x）、ヘッダー変化パネル、判断理由・失敗原因の同期表示
3. **Task 3（3Dオフィス改善）**:
   - `src/ui/office-3d.mjs`: AABB当たり判定 `resolveOfficeCollision()`、自由移動＋固定視点切替、低モーション（画面酔い軽減）、操作対象ハイライト、アイドル時ダーティ描画スキップによる描画負荷最適化
4. **Task 4（仮想デスクトップ11アプリ改善）**:
   - `src/ui/window-manager.mjs`, `src/ui/production-apps.mjs`, `assets/ui/desktop-ui.css`: ARIAロール・キーボード操作（`Alt+O`, `Alt+Tab`, `Esc`, `Ctrl+S`）、フォーカス管理、インラインエラー表示、ファイル間移動、ディープリンク（URLハッシュ含む）、長文折り返し、`800x600`/`960x640` 小画面レスポンシブ対応、状態保存・復元
5. **Task 5（上司実演・レビュー改善）**:
   - `src/ui/mentor-demo.mjs`, `src/ui/core-bridge.mjs`: 強調対象のリサイズ/スクロール追従、一時停止・自主作業切替、`explainMistake()` による誤操作別解説、再提出時の前回比変更差分（`getResubmissionDiff`）、必須条件と推奨事項の区別、対象機器/画面への直接ジャンプ、実演がプレイヤー作業状態を一切変更しない回帰テスト
6. **Task 6（汎用視覚教材基盤）**:
   - `src/ui/visual-learning/{schema,engine,renderer}.mjs` + `assets/ui/visual-lessons/{index,prog-variables-ref,algo-binary-search,git-branch-merge,os-process-memory,net-arp-routing,db-index-join}.json`
   - Geminiが `assets/ui/visual-lessons/` に JSON を追加するだけで6分野（プログラミング・アルゴリズム・Git・OS・ネットワーク・データベース）の視覚教材を拡張可能（初期状態・操作対象・パラメーター・アニメーション・字幕・結果予測・自由実験・確認問題）
7. **Task 7（継続ネットワーク業務生成）**:
   - `src/network/generator.mjs`: 既存10カテゴリ × 3難易度（`beginner` / `standard` / `advanced`）へ拡張、シード再現性・複数正解・不正合格防止・複合障害・リセット/保存復元・50シードファズテスト検証済み

## 3. Codex 側での統合手順

1. 本ブランチの `src/network/**` は `src/core/network-career.mjs` と 100% 後方互換であり、そのまま `main` へ統合可能です（Codexの `test/network-career.test.mjs` を含む全テスト通過確認済み）。
2. `src/ui/**` および `assets/ui/**` を本番エントリ（`serve.mjs` / `index.html`）から配信する場合は、同ディレクトリの `root-integration-proposal.md` にある最小差分案をご参照ください（Codexによる最終判断・統合作業を前提とし、本PRではルートファイルを直接変更していません）。
3. 独立プレビュー起動コマンド:
   - `node src/ui/serve-preview.mjs` → `http://127.0.0.1:4174/`
4. テスト実行コマンド:
   - Node全テスト: `node --test phase0/phase0.mjs test/*.test.mjs test/virtual/*.test.mjs test/network/*.test.mjs test/ui/*.test.mjs`
   - Chrome E2E: `node test/ui/browser-e2e.mjs`
   - Firefox E2E: `node test/ui/firefox-e2e.mjs`
