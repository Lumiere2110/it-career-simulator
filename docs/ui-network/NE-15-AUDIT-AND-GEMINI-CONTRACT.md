# NE-01〜NE-15 技術監査・Gemini教材統合契約・Claude Code引き継ぎメモ

## 1. Gemini 教材（NE-01〜NE-15 / NPC会話）の存在確認

2027-01-03 時点で本リポジトリ（`origin/main` `b6edb34` および全リモートブランチ）を精査した結果、Gemini が作成した NE-01〜NE-15 の正式教材ファイルおよび NPC 会話データファイルはまだリポジトリへ登録されていません。

そのため、本ブランチでは以下を実施しました。

1. 既存の NE-01〜NE-15（`src/network/jobs/pilot-jobs.mjs` / `advanced-jobs.mjs`）とシミュレーター（`src/network/simulator.mjs`）の全項目（業務ID・トポロジ・IP・機器設定・初期障害・評価条件・別解・ヒント・実機差異明示）を突合監査。
2. 発見した技術的不整合（NE-14 / NE-15 の外部ゲートウェイ設定）を修正し回帰テストを追加。
3. Gemini 教材到着後に評価器や業務IDを壊さず差し替えられるバリデーター・オーバーレイ契約（`validateGeminiNetworkCurriculum` / `applyGeminiNetworkCurriculum`、`validateNpcDialogueCatalog` / `loadNpcDialogueCatalog`）を整備。

## 2. NE-01〜NE-15 技術監査結果と修正した不整合

| 業務ID | テーマ | 監査結果 | 技術的根拠・対応内容 |
| --- | --- | --- | --- |
| NE-01 | サブネット設計 (VLSM) | 正常 | 親 `192.168.10.0/24` 内の重複なし・必要ホスト数充足・別順/最終ホストGWの複数正解を許容。 |
| NE-02 | 基本疎通障害 (GW誤り) | 正常 | 初期障害は `PC-OPS` GW誤り単一原因。同一セグメント疎通・修正後ICMP/TCP80復旧を検証。 |
| NE-03 | DHCP | 正常（暫定） | 固定IP回避を拒否し、DHCPクライアント＋サーバー有効化＋GW配布整合を検証。 |
| NE-04 | VLAN / トランク | 正常（暫定） | SW間トランク許可VLAN・アクセスVLAN・異VLAN L2分離を検証。 |
| NE-05 | VLAN間ルーティング | 正常（暫定） | Router-on-a-Stick (`gi0/0.10`, `gi0/0.20`) 経由のL3転送とL2分離維持を検証。 |
| NE-06 | NAT / NAPT | 正常（暫定） | 社内プライベートIP維持＋往路SNAT/NAPT＋復路逆変換を検証。 |
| NE-07 | DNS障害 | 正常（暫定） | クライアントDNS設定＋UDP/53到達＋権威Aレコード＋解決先HTTP到達を検証。 |
| NE-08 | 静的ルーティング | 正常（暫定） | 本社・支社双方のStatic経路利用と往路/復路疎通を検証。 |
| NE-09 | FW・ACL | 正常 | ステートフルFW＋ステートレスルーター復路＋DNS(UDP/53)＋DB/SSH遮断＋過剰許可防止を検証。 |
| NE-10 | OSPF | 正常（暫定） | エリア一致・隣接確立・OSPF経路利用を検証（教育用Dijkstraモデル明記）。 |
| NE-11 | VRRP | 正常（暫定） | VIP一致・優先度MASTER/BACKUP・非破壊クローンによる主系障害時フェイルオーバーを検証。 |
| NE-12 | IPsec VPN | 正常（暫定） | PSK維持・ピア/鏡像セレクタ一致を検証（実暗号なしを明記）。 |
| NE-13 | STP | 正常（暫定） | 全SW STP有効・`SW-CORE` ルートブリッジ選出・物理UPのままエッジ間ループ遮断を検証。 |
| **NE-14** | **DMZ公開・内部保護** | **不整合を修正** | `EXT-PC` の `gateway` が存在しない `203.0.113.1` だったため、外部→内部DB(`172.16.30.10:5432`)がDMZ-FW到達前にARP失敗していた。`203.0.113.10`（`DMZ-FW eth0`）へ修正し、DMZ-FWのACLが確実に評価されるよう是正（回帰テスト追加）。 |
| **NE-15** | **複合障害対応** | **不整合を修正** | `EXT-CLIENT` / `EXT-DNS` の `gateway` を同じく `203.0.113.10` へ修正し、内部DB遮断ACLが実質的に機能するよう是正（回帰テスト追加）。 |

## 3. 継続ネットワーク業務15分野（Task 9）と Claude Code 共通生成契約

`src/network/generator.mjs` を 15 分野へ拡張し、Claude Code の `src/virtual/jobs/continuous.mjs`（`createContinuousWork` / `verifyJob`）と同等のインターフェースを追加しました。

- **エクスポート**:
  - `NETWORK_WORK_CATEGORIES`（全15分野：`new_endpoint`, `subnet_redesign`, `vlan_add`, `inter_vlan`, `dhcp`, `dns`, `static_route`, `nat_napt`, `acl_change`, `vpn`, `ospf`, `stp`, `vrrp`, `latency_monitor`, `compound`）
  - `verifyNetworkJob(job)` → `{ solvable, problems }`（初期失敗・正規解合格・別解合格・不正誤答拒否を検証）
  - `createContinuousNetworkWork({ seed, categories, difficulty })` → `{ at(number), categories }`（ラウンドロビン重複なし・決定的シード再現・解決可能性保証）
- **PJ-01〜PJ-03 ネットワーク担当データと評価器**:
  - `src/network/jobs/project-network.mjs`（`PROJECT_NETWORK_SPECS`）にて `PJ-01-NET` / `PJ-02-NET` / `PJ-03-NET` の構成データ・評価器・`codexDeliverable` 成果物契約を提供済み（`src/core/network-career.mjs` 経由で統合済み）。

## 4. Claude Code 向け `serve.mjs` 統合差分案（任意・非破壊）

既存の `serve.mjs` を変更しなくても本番起動・405件のユニットテスト・E2E すべて 0 エラーで動作します。
新規追加した 3 件のネットワーク視覚教材と外部 NPC 会話 JSON を本番 `serve.mjs` からも配信する場合は、以下の差分を `serve.mjs` へ適用してください。

```diff
--- a/serve.mjs
+++ b/serve.mjs
@@ -16,9 +16,13 @@ const routes = new Map([
 routes.set('/assets/ui/desktop-ui.css', ['assets/ui/desktop-ui.css', 'text/css; charset=utf-8']);
 routes.set('/assets/ui/career-office.css', ['assets/ui/career-office.css', 'text/css; charset=utf-8']);
+routes.set('/assets/ui/npc-dialogues.json', ['assets/ui/npc-dialogues.json', 'application/json; charset=utf-8']);
 
 routes.set('/assets/ui/visual-learning.css', ['assets/ui/visual-learning.css', 'text/css; charset=utf-8']);
-for (const name of ['index', 'prog-variables-ref', 'algo-binary-search', 'git-branch-merge', 'os-process-memory', 'net-arp-routing', 'db-index-join']) {
+for (const name of [
+  'index', 'prog-variables-ref', 'algo-binary-search', 'git-branch-merge', 'os-process-memory',
+  'net-arp-routing', 'net-vlan-trunk', 'net-acl-return', 'net-nat-dns-dhcp', 'db-index-join',
+]) {
   const path = 'assets/ui/visual-lessons/' + name + '.json';
   routes.set('/' + path, [path, 'application/json; charset=utf-8']);
 }
```
