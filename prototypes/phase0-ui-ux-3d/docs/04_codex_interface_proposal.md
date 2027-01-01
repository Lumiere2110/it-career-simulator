# 04. Codex統合用・ゲームエンジン非依存インターフェース提案書

## 1. 目的と責任境界

AI共同開発ルールに基づき、**ゲームエンジン選定・メインシーン・共通管理システム・入力システム・セーブシステム・シーン遷移基盤は Codex が管理**します。
Antigravity（UI・UX・3D空間担当）は、Phase 0のプロトタイプおよび今後のUI資産が **どのゲームエンジン／ランタイム（Unity, Unreal, Godot, WebView/React, Electron 等）に統合される場合でも作り直しを最小化できる** よう、UI層とコア層の境界コントラクトを提案します。

> **注記**: 本ドキュメントは「提案（Proposal）」です。最終的な型定義・イベント命名・通信方式は Codex のアーキテクチャ決定に合わせて調整します。

---

## 2. 責務分離モデル

```mermaid
flowchart TB
    subgraph CodexCore["Codex 管理領域（共通基盤・シミュレーションコア）"]
        Engine["ゲームエンジン / シーン遷移 / 入力管理"]
        SimState["業務シナリオ状態・仮想FS・仮想Terminal/SQL/Network評価エンジン"]
        SaveSys["セーブ / ロード管理"]
        ReviewEngine["提出評価・レビュー生成エンジン"]
    end

    subgraph Boundary["共通インターフェース層（提案：JSON State + Typed Events）"]
        StateRead["Read-Only ViewModel Snapshot"]
        ActionDispatch["UI Intent / Command Events"]
    end

    subgraph AntigravityUI["Antigravity 管理領域（UI・UX・3D空間プレゼンテーション）"]
        OfficeView["小規模3Dオフィス空間＆カメラアンカー演出"]
        DesktopUI["仮想デスクトップ＆全業務アプリUI"]
        DemoOverlay["上司操作実演・同期解説オーバーレイ"]
        HelpOverlay["用語解説・ヒント・技術資料UI"]
    end

    CodexCore -- "State Snapshot / Notification" --> StateRead
    StateRead --> AntigravityUI
    AntigravityUI -- "User Intent Events" --> ActionDispatch
    ActionDispatch --> CodexCore
```

---

## 3. UI → コア層へ送信する主要イベント（Intent Contract 案）

UI層はゲームロジックや判定を直接書き換えず、以下のイベントをコア層へ発行する設計を推奨します。

| イベント名 | ペイロード例 | 用途 |
| --- | --- | --- |
| `office.camera.select` | `{ anchorId: "cam_desk" \| "cam_pc_focus" \| "cam_mentor" \| "cam_whiteboard" }` | 3Dオフィス視点切替およびPC集中遷移 |
| `desktop.app.open` | `{ appId: string, pane?: "primary" \| "secondary", target?: object }` | アプリ起動・分割ペイン配置・ディープリンク |
| `editor.file.save` | `{ path: string, content: string }` | ファイル編集内容の保存（仮想FS更新はコア側） |
| `terminal.command.execute` | `{ command: string, cwd: string }` | ターミナルコマンドの実行要求 |
| `sql.query.execute` | `{ query: string, database: string }` | SQLクエリの実行要求 |
| `network.healthcheck.run` | `{ environment: string }` | ネットワーク疎通・ヘルスチェック要求 |
| `chat.message.send` | `{ channelId: string, text: string }` | 社内チャットへの報告・質問送信 |
| `demo.step.change` | `{ demoId: string, stepIndex: number, mode: "play" \| "pause" \| "handoff" }` | 上司実演ステップの同期・引き継ぎ通知 |
| `work.submission.create` | `{ ticketId: string, summary: { cause, action, verification } }` | 業務提出・再提出の実行 |
| `help.hint.reveal` | `{ ticketId: string, stage: 1 \| 2 \| 3 }` | 段階的ヒントの開示記録 |

---

## 4. コア層 → UI層へ提供する ViewModel 契約案

### 4.1 チケット・受け入れ条件（非ゲーム化構造）
```json
{
  "ticketId": "OPS-104",
  "title": "注文一覧APIの502エラー調査と復旧",
  "status": "in_progress",
  "assignee": "あなた",
  "reviewer": "佐藤（シニアエンジニア）",
  "purpose": "顧客の注文確認画面で発生している502エラーの原因を特定し修正する。",
  "acceptanceCriteria": [
    { "id": "ac_diagnose", "label": "ターミナルまたはネットワーク管理で502の原因を確認する", "completed": false },
    { "id": "ac_fix_port", "label": "infra/nginx.conf の転送先ポートを8080に修正・保存する", "completed": false },
    { "id": "ac_verify_http", "label": "ヘルスチェックまたはcurlで 200 OK を確認する", "completed": false },
    { "id": "ac_check_sql", "label": "SQL管理で保留中（pending）注文の件数を確認する", "completed": false }
  ]
}
```
※ 経験値（XP）・レベル・制限時間フィールドは契約上も含めない方針を推奨します。

### 4.2 上司実演ステップ定義（同期解説データ構造）
```json
{
  "demoId": "demo_ops_104",
  "title": "502エラー調査の基本手順（佐藤による実演）",
  "mentorName": "佐藤（シニアエンジニア）",
  "steps": [
    {
      "stepIndex": 0,
      "title": "ネットワーク全体を確認する",
      "caption": "まずはネットワーク管理を開き、どこで通信が止まっているか全体像を見ます。",
      "appId": "network",
      "targetSelector": "[data-demo-target='network-broken-edge']",
      "actionType": "highlight",
      "autoDurationMs": 4500
    }
  ]
}
```

### 4.3 レビューコメント定義（インライン修正ジャンプ対応）
```json
{
  "reviewId": "rev_1",
  "ticketId": "OPS-104",
  "decision": "changes_requested",
  "reviewer": "佐藤（シニアエンジニア）",
  "summary": "原因特定とポート修正は的確です。運用調査用のヘッダー転送設定だけ追加してください。",
  "comments": [
    {
      "id": "c_1",
      "severity": "good",
      "target": { "appId": "editor", "path": "infra/nginx.conf", "line": 18 },
      "message": "転送先ポート8080への修正を確認できました。"
    },
    {
      "id": "c_2",
      "severity": "must_fix",
      "target": { "appId": "editor", "path": "infra/nginx.conf", "line": 19 },
      "message": "障害追跡のため `proxy_set_header X-Request-ID $request_id;` を追記しましょう。"
    }
  ]
}
```

---

## 5. Codexによる統合時の確認事項（Phase 0 → Phase 1）

1. **仮想デスクトップの表示方式**: ゲームエンジン内ネイティブUI（Unity UI Toolkit / Godot Control等）で再構築するか、組み込みWebViewでHTML/CSS UIを活用するかの選定。本Phase 0のCSSトークン・コンポーネント構造はいずれにも移植しやすい設計としています。
2. **3Dオフィスアセット連携**: `03_ui_ux_specification.md` の4カメラアンカー（`cam_desk`, `cam_pc_focus`, `cam_mentor`, `cam_whiteboard`）およびモニター面のレンダーテクスチャ／状態表示仕様をメインシーン側のカメラシステムへマッピングしてください。
3. **共通入力システムとの整合**: プロトタイプでは `Alt+O`（3D/PC切替）、`Esc`（ポップオーバー・実演閉じる）を仮割当しています。本番のキーコンフィグ管理は Codex 側の入力システムへ委譲してください。
