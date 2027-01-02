// Task 18: 技術検証版 優先3業務（NE-01 サブネット設計 / NE-02 基本疎通障害 / NE-09 ACL）
// 模範解答の文字列一致ではなく、通信結果・VLSM数学制約・到達性マトリクスで評価する。
import * as IPv4 from '../ipv4.mjs';

export const PILOT_NETWORK_JOBS = [
  // =========================================================================
  // NE-01: サブネット設計（複数の正しい設計・GW配置を許容）
  // =========================================================================
  {
    id: 'NE-01',
    role: 'network-engineer',
    phase: 'work',
    priority: true,
    provisional: false,
    formalStatus: 'pilot_ready',
    title: 'NE-01：サブネット設計（CIDR・VLSM）',
    objectiveLocation: 'player_desk',
    techTags: ['IPv4', 'CIDR', 'VLSM', 'サブネット設計', 'ゲートウェイ'],
    summary:
      '親ネットワーク 192.168.10.0/24 から営業部(50台)・開発部(25台)・管理部(10台)へ重複なくサブネット設計し、ルーターIFと各部門PCのIP/マスク/GWを整合させて全セグメント間疎通を確立します。割り当て順やGW位置(.1 / 最終ホスト等)は制約を満たせば複数の設計が正解になります。',
    simplificationDisclosure: 'IPv4/CIDR/VLSM計算はRFC準拠のビット演算で厳密に評価します。',
    vlsmBaseCidr: '192.168.10.0/24',
    defaultProbe: { srcDeviceId: 'PC-SALES', dstIp: '192.168.10.70', protocol: 'ICMP', dstPort: null },
    demoSteps: [
      { title: '要件確認（必要ホスト数）', caption: '営業50台(/26以上)・開発25台(/27以上)・管理10台(/28以上)を親 192.168.10.0/24 内で重複なく分割します。', appId: 'network', subTab: 'ipam', selector: '[data-net-tab="ipam"]' },
      { title: 'VLSM検証', caption: 'IP管理台帳にCIDRを入力し「VLSM設計を検証」で重複・容量・GW妥当性を確かめます。', appId: 'network', subTab: 'ipam', selector: '[data-ipam-validate-btn]' },
      { title: '機器への反映と疎通確認', caption: '設計値をルーターと各PCへ反映し、到達性マトリクスで全部門間のICMP疎通を確認します。', appId: 'network', subTab: 'matrix', selector: '[data-net-tab="matrix"]' },
    ],
    guidedSteps: [
      { id: 'g1', text: 'IP管理台帳で営業(50台)・開発(25台)・管理(10台)に重複しないCIDRを入力し検証する。' },
      { id: 'g2', text: 'RTR-COREの3IFと各部門PCのIP・CIDR・デフォルトゲートウェイを設計と一致させる。' },
      { id: 'g3', text: '営業⇔開発⇔管理の3部門すべてでICMP疎通することを確認して提出する。' },
    ],
    hints: [
      '必要ホスト数: 50台 → /26(62台), 25台 → /27(30台), 10台 → /28(14台) が最小サイズです。',
      '設計例1: 192.168.10.0/26, 192.168.10.64/27, 192.168.10.96/28（別順や別ブロックでも重複しなければ正解です）。',
      '各セグメントのゲートウェイ（例: .1, .65, .97）をRTR-COREと各PCの両方に一致させてください。',
    ],
    initialTopology: {
      id: 'topo-ne01',
      name: 'NE-01 3部門VLSMサブネット設計',
      devices: {
        'PC-SALES': { id: 'PC-SALES', name: '営業部PC', type: 'pc', x: 110, y: 75, gateway: '192.168.10.1', interfaces: [{ name: 'eth0', ip: '192.168.10.10', cidr: 24 }] },
        'PC-DEV': { id: 'PC-DEV', name: '開発部PC', type: 'pc', x: 110, y: 175, gateway: '192.168.10.1', interfaces: [{ name: 'eth0', ip: '192.168.10.70', cidr: 24 }] },
        'PC-ADMIN': { id: 'PC-ADMIN', name: '管理部PC', type: 'pc', x: 110, y: 275, gateway: '192.168.10.1', interfaces: [{ name: 'eth0', ip: '192.168.10.100', cidr: 24 }] },
        'RTR-CORE': {
          id: 'RTR-CORE', name: 'コアルーター (RTR-CORE)', type: 'router', x: 500, y: 175,
          interfaces: [
            { name: 'gi0/0', ip: '192.168.10.1', cidr: 24, label: '営業部' },
            { name: 'gi0/1', ip: '', cidr: 27, label: '開発部' },
            { name: 'gi0/2', ip: '', cidr: 28, label: '管理部' },
          ],
        },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC-SALES', ifName: 'eth0' }, b: { deviceId: 'RTR-CORE', ifName: 'gi0/0' } },
        { id: 'l2', a: { deviceId: 'PC-DEV', ifName: 'eth0' }, b: { deviceId: 'RTR-CORE', ifName: 'gi0/1' } },
        { id: 'l3', a: { deviceId: 'PC-ADMIN', ifName: 'eth0' }, b: { deviceId: 'RTR-CORE', ifName: 'gi0/2' } },
      ],
      ipLedger: [
        { id: 'sales', name: '営業部', requiredHosts: 50, cidr: '192.168.10.0/24', gateway: '192.168.10.1', targetRouterIf: 'gi0/0', targetHostId: 'PC-SALES' },
        { id: 'dev', name: '開発部', requiredHosts: 25, cidr: '', gateway: '', targetRouterIf: 'gi0/1', targetHostId: 'PC-DEV' },
        { id: 'admin', name: '管理部', requiredHosts: 10, cidr: '', gateway: '', targetRouterIf: 'gi0/2', targetHostId: 'PC-ADMIN' },
      ],
    },
    evaluate(sim) {
      const ledger = sim.state.ipLedger || [];
      const vlsm = IPv4.validateVlsmPlan('192.168.10.0/24', ledger);

      const rtr = sim.getDevice('RTR-CORE');
      const rIfs = (rtr?.interfaces || []).filter(i => i.ip && i.cidr);
      const deptSpecs = [
        { pcId: 'PC-SALES', rtrIf: 'gi0/0', requiredHosts: 50, label: '営業部' },
        { pcId: 'PC-DEV', rtrIf: 'gi0/1', requiredHosts: 25, label: '開発部' },
        { pcId: 'PC-ADMIN', rtrIf: 'gi0/2', requiredHosts: 10, label: '管理部' },
      ];
      let rtrValid = rIfs.length === 3;
      let hostSubnetValid = true;
      let hostSubnetDetail = '各PC・ルーターIF整合OK';
      if (rtrValid) {
        const cidrs = [];
        for (const spec of deptSpecs) {
          const rif = sim.getInterface('RTR-CORE', spec.rtrIf);
          const pc = sim.getDevice(spec.pcId);
          const pcIf = sim.getInterface(spec.pcId, 'eth0');
          if (!rif?.ip || !rif?.cidr || !pcIf?.ip || !pcIf?.cidr) {
            rtrValid = false;
            hostSubnetValid = false;
            hostSubnetDetail = `${spec.label}のIP/CIDRが未設定です`;
            break;
          }
          const rInfo = IPv4.parseCidr(`${rif.ip}/${rif.cidr}`);
          cidrs.push(rInfo.canonical);
          if (!IPv4.isSubnetWithin(rInfo.canonical, '192.168.10.0/24')) {
            rtrValid = false;
            hostSubnetDetail = `${spec.label} (${rInfo.canonical}) が親ネットワーク範囲外です`;
          } else if (rInfo.usableHosts < spec.requiredHosts) {
            rtrValid = false;
            hostSubnetDetail = `${spec.label} の実機CIDR /${rif.cidr} は必要ホスト数 ${spec.requiredHosts} を満たしていません`;
          } else if (!IPv4.isValidUsableHostInCidr(rif.ip, rInfo.canonical) || !IPv4.isValidUsableHostInCidr(pcIf.ip, rInfo.canonical)) {
            hostSubnetValid = false;
            hostSubnetDetail = `${spec.label} にネットワーク/ブロードキャストアドレスが設定されています`;
          } else if (!IPv4.isSameSubnet(rif.ip, rif.cidr, pcIf.ip, pcIf.cidr) || rif.ip === pcIf.ip || pc?.gateway !== rif.ip) {
            hostSubnetValid = false;
            hostSubnetDetail = `${spec.label} PC (${pcIf.ip}/${pcIf.cidr}, GW:${pc?.gateway}) と RTR ${spec.rtrIf} (${rif.ip}/${rif.cidr}) が不整合です`;
          }
        }
        if (cidrs.length === 3) {
          const overlap =
            IPv4.subnetsOverlap(cidrs[0], cidrs[1]) ||
            IPv4.subnetsOverlap(cidrs[0], cidrs[2]) ||
            IPv4.subnetsOverlap(cidrs[1], cidrs[2]);
          if (overlap) {
            rtrValid = false;
            hostSubnetDetail = 'RTR-CORE の複数IFでサブネット範囲が重複しています';
          }
        }
      }

      const ipDev = sim.getInterface('PC-DEV', 'eth0')?.ip || '';
      const ipAdm = sim.getInterface('PC-ADMIN', 'eth0')?.ip || '';
      const t1 = ipDev ? sim.tracePacket({ srcDeviceId: 'PC-SALES', dstIp: ipDev, protocol: 'ICMP' }) : { delivered: false, stoppedReason: '開発部PC IP未設定' };
      const t2 = ipAdm ? sim.tracePacket({ srcDeviceId: 'PC-SALES', dstIp: ipAdm, protocol: 'ICMP' }) : { delivered: false, stoppedReason: '管理部PC IP未設定' };
      const t3 = ipAdm ? sim.tracePacket({ srcDeviceId: 'PC-DEV', dstIp: ipAdm, protocol: 'ICMP' }) : { delivered: false, stoppedReason: '管理部PC IP未設定' };

      const requiredChecks = [
        { id: 'vlsm', required: true, label: 'VLSM設計（192.168.10.0/24内・必要ホスト数充足・重複なし）', ok: vlsm.valid, detail: vlsm.valid ? '設計妥当' : vlsm.errors[0] },
        { id: 'rtr-if', required: true, label: 'RTR-CORE・各部門PCの実機設定が容量・重複・GW制約と整合', ok: rtrValid && hostSubnetValid, detail: rtrValid && hostSubnetValid ? '整合OK' : hostSubnetDetail },
        { id: 'reach-1', required: true, label: '営業部PC ⇔ 開発部PC のICMP疎通', ok: t1.delivered, detail: t1.delivered ? '到達OK' : t1.stoppedReason },
        { id: 'reach-2', required: true, label: '営業部PC ⇔ 管理部PC ＆ 開発部PC ⇔ 管理部PC のICMP疎通', ok: t2.delivered && t3.delivered, detail: t2.delivered && t3.delivered ? '到達OK' : (t2.stoppedReason || t3.stoppedReason) },
      ];
      const recommendedChecks = [
        {
          id: 'efficient-mask',
          required: false,
          label: '推奨：将来拡張のため各部門を最小サブネット（/26, /27, /28）に収める',
          ok: vlsm.valid && vlsm.details.every(d => d.info.usableHosts <= d.requiredHosts * 2),
          detail: '無駄なIP消費を抑えた設計です',
        },
      ];
      const passed = requiredChecks.every(c => c.ok);
      return {
        passed,
        checks: [...requiredChecks, ...recommendedChecks],
        reviewComments: passed
          ? [
              { severity: 'good', required: false, message: '複数の正解パターンの制約を満たす矛盾のないVLSM設計と疎通を確認しました。' },
              ...(!recommendedChecks[0].ok ? [{ severity: 'recommended', required: false, message: '動作要件は合格ですが、より細かいプレフィックスを使うと将来のセグメント追加余地が広がります。' }] : []),
            ]
          : requiredChecks.filter(c => !c.ok).map(c => ({ severity: 'must_fix', required: true, targetDeviceId: 'RTR-CORE', message: `${c.label}: ${c.detail}` })),
      };
    },
  },

  // =========================================================================
  // NE-02: 基本疎通障害の切り分け（単一原因：誤ったデフォルトゲートウェイのみ。意図しない追加障害なし！）
  // =========================================================================
  {
    id: 'NE-02',
    role: 'network-engineer',
    phase: 'work',
    priority: true,
    provisional: false,
    formalStatus: 'pilot_ready',
    title: 'NE-02：基本疎通障害の切り分け（デフォルトゲートウェイ誤り）',
    objectiveLocation: 'server_room',
    techTags: ['ping', 'ip addr', 'ip route', 'デフォルトゲートウェイ', '障害切り分け'],
    summary:
      '業務PC (PC-OPS) から社内サーバー (10.20.2.10) へ通信できない障害が発生しています。ping と IP/経路設定確認で原因（誤ったデフォルトゲートウェイ）を特定し、設定を修正して復旧確認および業務報告を行ってください。',
    simplificationDisclosure: '初期環境にはゲートウェイ設定誤り以外の意図しない追加障害は含まれていません。同一サブネットの 10.20.1.1 には誤ったデフォルトゲートウェイを経由せずに到達できます。',
    defaultProbe: { srcDeviceId: 'PC-OPS', dstIp: '10.20.2.10', protocol: 'ICMP', dstPort: null },
    demoSteps: [
      { title: 'pingで疎通不可を確認', caption: 'ターミナルで `ping 10.20.2.10` または構成図トレースを実行し、通信がどこで止まるか見ます。', appId: 'terminal', selector: '[data-term-input]' },
      { title: 'IPとデフォルトGWの確認', caption: '`ip addr` / `ip route` でPC-OPSのゲートウェイ(10.20.1.254)とルーターIF(10.20.1.1)の食い違いを見つけます。', appId: 'network', subTab: 'config', selector: '[data-net-tab="config"]' },
      { title: '修正と復旧確認', caption: 'PC-OPSのゲートウェイを 10.20.1.1 へ修正し、pingとTCP/80の復旧を確認して報告します。', appId: 'network', subTab: 'topology', selector: '[data-net-trace-btn]' },
    ],
    guidedSteps: [
      { id: 'g1', text: 'ターミナルまたは構成図トレースで PC-OPS → 10.20.2.10 の疎通失敗を確認する。' },
      { id: 'g2', text: 'PC-OPS の設定と RTR-EDGE (gi0/0: 10.20.1.1/24) を比較し、ゲートウェイの誤りを特定する。' },
      { id: 'g3', text: 'PC-OPS のデフォルトゲートウェイを 10.20.1.1 に修正し、ICMP・HTTP疎通復旧を確認して提出する。' },
    ],
    hints: [
      'リンク・IP・サブネットマスク(/24)はすべて正常です。別セグメント宛ての出口（デフォルトゲートウェイ）を確認しましょう。',
      'RTR-EDGE の業務LAN側インターフェース gi0/0 は `10.20.1.1` ですが、PC-OPS のゲートウェイは `10.20.1.254` になっています。',
      'PC-OPS のデフォルトゲートウェイを `10.20.1.1` に修正して適用し、疎通を再確認してください。',
    ],
    initialTopology: {
      id: 'topo-ne02',
      name: 'NE-02 基本疎通障害切り分け',
      devices: {
        'PC-OPS': { id: 'PC-OPS', name: '業務PC (PC-OPS)', type: 'pc', x: 100, y: 170, gateway: '10.20.1.254', interfaces: [{ name: 'eth0', ip: '10.20.1.20', cidr: 24, up: true }] },
        'SW-FL1': { id: 'SW-FL1', name: 'フロアSW (SW-FL1)', type: 'l2-switch', x: 270, y: 170, interfaces: [{ name: 'fa0/1', vlanMode: 'access', accessVlan: 1, up: true }, { name: 'fa0/2', vlanMode: 'access', accessVlan: 1, up: true }] },
        'RTR-EDGE': {
          id: 'RTR-EDGE', name: 'エッジルーター (RTR-EDGE)', type: 'router', x: 460, y: 170,
          interfaces: [
            { name: 'gi0/0', ip: '10.20.1.1', cidr: 24, up: true },
            { name: 'gi0/1', ip: '10.20.2.1', cidr: 24, up: true },
          ],
        },
        'APP-SRV': {
          id: 'APP-SRV', name: '業務アプリ (APP-SRV)', type: 'server', x: 660, y: 170, gateway: '10.20.2.1',
          listeningPorts: [{ protocol: 'TCP', port: 80 }],
          webTitle: '社内業務システム (APP-SRV)',
          webBody: 'NE-02: デフォルトゲートウェイ修正により正常復旧しました。',
          interfaces: [{ name: 'eth0', ip: '10.20.2.10', cidr: 24, up: true }],
        },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC-OPS', ifName: 'eth0' }, b: { deviceId: 'SW-FL1', ifName: 'fa0/1' }, up: true },
        { id: 'l2', a: { deviceId: 'SW-FL1', ifName: 'fa0/2' }, b: { deviceId: 'RTR-EDGE', ifName: 'gi0/0' }, up: true },
        { id: 'l3', a: { deviceId: 'RTR-EDGE', ifName: 'gi0/1' }, b: { deviceId: 'APP-SRV', ifName: 'eth0' }, up: true },
      ],
      ipLedger: [
        { id: 'ops', name: '業務LAN', requiredHosts: 50, cidr: '10.20.1.0/24', gateway: '10.20.1.1' },
        { id: 'srv', name: 'サーバーLAN', requiredHosts: 20, cidr: '10.20.2.0/24', gateway: '10.20.2.1' },
      ],
    },
    evaluate(sim, reportText = '') {
      const icmp = sim.tracePacket({ srcDeviceId: 'PC-OPS', dstIp: '10.20.2.10', protocol: 'ICMP' });
      const http = sim.tracePacket({ srcDeviceId: 'PC-OPS', dstIp: '10.20.2.10', protocol: 'TCP', dstPort: 80 });
      const gwOk = sim.getDevice('PC-OPS')?.gateway === '10.20.1.1';
      const local = sim.tracePacket({ srcDeviceId: 'PC-OPS', dstIp: '10.20.1.1', protocol: 'ICMP' });
      const infraIntact =
        sim.getInterface('RTR-EDGE', 'gi0/0')?.ip === '10.20.1.1' &&
        sim.getInterface('APP-SRV', 'eth0')?.ip === '10.20.2.10';
      const requiredChecks = [
        { id: 'local', required: true, label: '同一サブネット内の疎通を維持', ok: local.delivered, detail: local.delivered ? '到達OK' : local.stoppedReason },
        { id: 'gw', required: true, label: 'PC-OPS のデフォルトゲートウェイが RTR-EDGE (10.20.1.1) を向いている', ok: gwOk && infraIntact, detail: gwOk && infraIntact ? '10.20.1.1（ルーター・サーバー変更なし）' : !infraIntact ? 'RTR-EDGE/APP-SRVのIPは変更せずPC-OPSのGWを修正してください' : `現在: ${sim.getDevice('PC-OPS')?.gateway || '未設定'}` },
        { id: 'icmp', required: true, label: 'PC-OPS → APP-SRV (10.20.2.10) のICMP疎通復旧', ok: icmp.delivered, detail: icmp.delivered ? '到達OK' : icmp.stoppedReason },
        { id: 'http', required: true, label: 'PC-OPS → APP-SRV のTCP/80疎通復旧', ok: http.delivered, detail: http.delivered ? '到達OK' : http.stoppedReason },
      ];
      const recommendedChecks = [
        { id: 'report', required: false, label: '推奨：業務報告メモに原因（ゲートウェイ誤り）と確認結果を記載', ok: String(reportText).trim().length >= 8, detail: String(reportText).trim().length >= 8 ? '記載あり' : '報告メモ任意記載' },
      ];
      const passed = requiredChecks.every(c => c.ok);
      return {
        passed,
        checks: [...requiredChecks, ...recommendedChecks],
        reviewComments: passed
          ? [{ severity: 'good', required: false, message: 'ゲートウェイ設定の不一致を的確に切り分け、余計な設定変更なく復旧できています。' }]
          : requiredChecks.filter(c => !c.ok).map(c => ({ severity: 'must_fix', required: true, targetDeviceId: 'PC-OPS', message: `${c.label}: ${c.detail}` })),
      };
    },
  },

  // =========================================================================
  // NE-09: ACL（許可/拒否・往路復路・DNS UDP/53・暗黙拒否・ルール順序・過剰許可防止・疎通マトリクス評価）
  // =========================================================================
  {
    id: 'NE-09',
    role: 'network-engineer',
    phase: 'work',
    priority: true,
    provisional: false,
    formalStatus: 'pilot_ready',
    title: 'NE-09：FW・ACL変更（往路/復路・DNS・暗黙拒否・最小権限）',
    objectiveLocation: 'server_room',
    techTags: ['ACL', 'ステートフルFW', 'ステートレスACL', '戻り通信', 'DNS (UDP/53)', '暗黙拒否'],
    summary:
      '社内PCからDMZ Web (TCP/80, 443) とDNS (UDP/53) の通信を往路・復路とも成立させつつ、機密DB (TCP/5432) およびDMZ管理SSH (TCP/22) への通信は拒否を維持してください。DMZ Web から DB への TCP/5432 とその復路も維持します。`permit any any` 等の不要な全許可はセキュリティ違反として不合格になります。',
    simplificationDisclosure: 'EDGE-FW-01 はステートフル（往路許可で戻り自動許可）、RTR-INTERNAL はステートレス（往路・復路の両方を明示許可＋末尾暗黙拒否）として評価します。',
    defaultProbe: { srcDeviceId: 'PC-USER', dstIp: '10.0.20.10', protocol: 'TCP', dstPort: 80 },
    demoSteps: [
      { title: '現状ACLと遮断確認', caption: '構成図でPC-USER→DMZ-WEB (TCP/80) をテストし、EDGE-FW-01とRTR-INTERNALのどちらで落ちるか確認します。', appId: 'network', subTab: 'topology', selector: '[data-net-trace-btn]' },
      { title: 'ステートフルFWの最小権限許可', caption: 'EDGE-FW-01 で HTTP(80)・HTTPS(443)・DNS(UDP/53) のみ許可し、DB(5432)とSSH(22)は拒否を維持します。', appId: 'network', subTab: 'config', selector: '[data-net-tab="config"]' },
      { title: 'ステートレスACLの戻り通信と順序', caption: 'RTR-INTERNAL はステートレスのため、DMZ/DNSからの戻り通信ルールを有効化し、到達性マトリクスで確認します。', appId: 'network', subTab: 'matrix', selector: '[data-net-tab="matrix"]' },
    ],
    guidedSteps: [
      { id: 'g1', text: 'EDGE-FW-01 で HTTP(TCP/80)・HTTPS(TCP/443)・DNS(UDP/53) の許可ルールを有効/設定し、DB(5432)・SSH(22)は遮断維持する。' },
      { id: 'g2', text: 'RTR-INTERNAL（ステートレスACL）で DMZ-WEB (srcPort 80, 443) および DNS (srcPort 53) からの戻り通信許可を有効化する。' },
      { id: 'g3', text: '到達性マトリクスで許可3種OK・拒否2種NG（過剰許可なし）を確認して提出する。' },
    ],
    hints: [
      '必要な許可通信は 3 つ: PC-USER → DMZ-WEB (TCP/80, TCP/443) と PC-USER → DMZ-DNS (UDP/53)。',
      'RTR-INTERNAL はステートレスACLです。往路許可だけでは復路が暗黙拒否されるため、RET-WEB-80 / RET-WEB-443 / RET-DNS-53 を有効にする必要があります。',
      'EDGE-FW-01 の FW-ALLOW-HTTP / FW-ALLOW-HTTPS / FW-ALLOW-DNS を有効化し、permit any any のような過剰許可は作らないでください。',
    ],
    initialTopology: {
      id: 'topo-ne09',
      name: 'NE-09 ACL（ステートフルFW + ステートレス戻り通信 + DNS）',
      devices: {
        'PC-USER': { id: 'PC-USER', name: '社内PC (PC-USER)', type: 'pc', x: 85, y: 170, gateway: '10.0.10.1', dnsServer: '10.0.20.53', interfaces: [{ name: 'eth0', ip: '10.0.10.10', cidr: 24 }] },
        'RTR-INTERNAL': {
          id: 'RTR-INTERNAL', name: '内部ルーター (ステートレスACL)', type: 'router', x: 265, y: 170,
          acl: {
            mode: 'stateless',
            defaultAction: 'deny',
            rules: [
              { id: 'OUT-WEB-80', direction: 'in', action: 'permit', protocol: 'TCP', srcCidr: '10.0.10.0/24', dstCidr: '10.0.20.10/32', dstPort: 80, enabled: true, description: '往路: HTTP' },
              { id: 'OUT-WEB-443', direction: 'in', action: 'permit', protocol: 'TCP', srcCidr: '10.0.10.0/24', dstCidr: '10.0.20.10/32', dstPort: 443, enabled: true, description: '往路: HTTPS' },
              { id: 'OUT-DNS-53', direction: 'in', action: 'permit', protocol: 'UDP', srcCidr: '10.0.10.0/24', dstCidr: '10.0.20.53/32', dstPort: 53, enabled: true, description: '往路: DNS' },
              { id: 'OUT-AUDIT-PASS', direction: 'in', action: 'permit', protocol: 'TCP', srcCidr: '10.0.10.0/24', dstCidr: '10.0.0.0/16', dstPort: 'any', enabled: true, description: 'FWで評価するための往路通過' },
              { id: 'RET-WEB-80', direction: 'in', action: 'permit', protocol: 'TCP', srcCidr: '10.0.20.10/32', dstCidr: '10.0.10.0/24', srcPort: 80, dstPort: 'any', enabled: false, description: '復路: HTTP応答（無効中）' },
              { id: 'RET-WEB-443', direction: 'in', action: 'permit', protocol: 'TCP', srcCidr: '10.0.20.10/32', dstCidr: '10.0.10.0/24', srcPort: 443, dstPort: 'any', enabled: false, description: '復路: HTTPS応答（無効中）' },
              { id: 'RET-DNS-53', direction: 'in', action: 'permit', protocol: 'UDP', srcCidr: '10.0.20.53/32', dstCidr: '10.0.10.0/24', srcPort: 53, dstPort: 'any', enabled: false, description: '復路: DNS応答（無効中）' },
            ],
          },
          staticRoutes: [
            { destCidr: '10.0.20.0/24', nextHop: '10.0.99.2' },
            { destCidr: '10.0.30.0/24', nextHop: '10.0.99.2' },
          ],
          interfaces: [
            { name: 'gi0/0', ip: '10.0.10.1', cidr: 24 },
            { name: 'gi0/1', ip: '10.0.99.1', cidr: 30 },
          ],
        },
        'EDGE-FW-01': {
          id: 'EDGE-FW-01', name: '境界FW (ステートフル)', type: 'firewall', x: 465, y: 170,
          acl: {
            mode: 'stateful',
            defaultAction: 'deny',
            rules: [
              { id: 'FW-ALLOW-WEB-DB', direction: 'in', action: 'permit', protocol: 'TCP', srcCidr: '10.0.20.10/32', dstCidr: '10.0.30.10/32', dstPort: 5432, enabled: true, description: 'DMZ Web から DB への接続' },
              { id: 'FW-DENY-DB', direction: 'in', action: 'deny', protocol: 'TCP', srcCidr: '10.0.10.0/24', dstCidr: '10.0.30.10/32', dstPort: 5432, enabled: true, description: '社内→DB直接接続は遮断' },
              { id: 'FW-DENY-SSH', direction: 'in', action: 'deny', protocol: 'TCP', srcCidr: '10.0.10.0/24', dstCidr: '10.0.20.10/32', dstPort: 22, enabled: true, description: '社内一般PC→DMZ SSH遮断' },
              { id: 'FW-ALLOW-HTTP', direction: 'in', action: 'permit', protocol: 'TCP', srcCidr: '10.0.10.0/24', dstCidr: '10.0.20.10/32', dstPort: 80, enabled: false, description: '許可依頼: DMZ HTTP' },
              { id: 'FW-ALLOW-HTTPS', direction: 'in', action: 'permit', protocol: 'TCP', srcCidr: '10.0.10.0/24', dstCidr: '10.0.20.10/32', dstPort: 443, enabled: false, description: '許可依頼: DMZ HTTPS' },
              { id: 'FW-ALLOW-DNS', direction: 'in', action: 'permit', protocol: 'UDP', srcCidr: '10.0.10.0/24', dstCidr: '10.0.20.53/32', dstPort: 53, enabled: false, description: '許可依頼: DMZ DNS' },
            ],
          },
          staticRoutes: [{ destCidr: '10.0.10.0/24', nextHop: '10.0.99.1' }],
          interfaces: [
            { name: 'eth0', ip: '10.0.99.2', cidr: 30 },
            { name: 'eth1', ip: '10.0.20.1', cidr: 24 },
            { name: 'eth2', ip: '10.0.30.1', cidr: 24 },
          ],
        },
        'DMZ-SW': {
          id: 'DMZ-SW', name: 'DMZ SW', type: 'l2-switch', x: 575, y: 105,
          interfaces: [{ name: 'fa0/1', accessVlan: 1 }, { name: 'fa0/2', accessVlan: 1 }, { name: 'fa0/3', accessVlan: 1 }],
        },
        'DMZ-WEB': {
          id: 'DMZ-WEB', name: 'DMZ Web (10.0.20.10)', type: 'server', x: 695, y: 60, gateway: '10.0.20.1',
          listeningPorts: [{ protocol: 'TCP', port: 80 }, { protocol: 'TCP', port: 443 }, { protocol: 'TCP', port: 22 }, { protocol: 'TCP', port: 8080 }],
          webTitle: 'DMZ 業務ポータル',
          webBody: '最小権限ACLおよびステートレス戻り通信を通過し正常表示されました。',
          interfaces: [{ name: 'eth0', ip: '10.0.20.10', cidr: 24 }],
        },
        'DMZ-DNS': {
          id: 'DMZ-DNS', name: 'DMZ DNS (10.0.20.53)', type: 'server', x: 695, y: 155, gateway: '10.0.20.1',
          listeningPorts: [{ protocol: 'UDP', port: 53 }],
          dnsRecords: { 'portal.dmz.local': '10.0.20.10' },
          interfaces: [{ name: 'eth0', ip: '10.0.20.53', cidr: 24 }],
        },
        'DB-SRV': {
          id: 'DB-SRV', name: '機密DB (10.0.30.10)', type: 'server', x: 695, y: 265, gateway: '10.0.30.1',
          listeningPorts: [{ protocol: 'TCP', port: 5432 }],
          interfaces: [{ name: 'eth0', ip: '10.0.30.10', cidr: 24 }],
        },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC-USER', ifName: 'eth0' }, b: { deviceId: 'RTR-INTERNAL', ifName: 'gi0/0' } },
        { id: 'l2', a: { deviceId: 'RTR-INTERNAL', ifName: 'gi0/1' }, b: { deviceId: 'EDGE-FW-01', ifName: 'eth0' } },
        { id: 'l3', a: { deviceId: 'EDGE-FW-01', ifName: 'eth1' }, b: { deviceId: 'DMZ-SW', ifName: 'fa0/1' } },
        { id: 'l4', a: { deviceId: 'DMZ-SW', ifName: 'fa0/2' }, b: { deviceId: 'DMZ-WEB', ifName: 'eth0' } },
        { id: 'l5', a: { deviceId: 'DMZ-SW', ifName: 'fa0/3' }, b: { deviceId: 'DMZ-DNS', ifName: 'eth0' } },
        { id: 'l6', a: { deviceId: 'EDGE-FW-01', ifName: 'eth2' }, b: { deviceId: 'DB-SRV', ifName: 'eth0' } },
      ],
      ipLedger: [
        { id: 'lan', name: '社内LAN', requiredHosts: 50, cidr: '10.0.10.0/24' },
        { id: 'dmz', name: 'DMZ', requiredHosts: 20, cidr: '10.0.20.0/24' },
        { id: 'db', name: '機密DB', requiredHosts: 5, cidr: '10.0.30.0/24' },
      ],
    },
    evaluate(sim) {
      // 疎通マトリクス方式の評価（文字列一致ではなく通信結果と最小権限違反で判定）
      const allowHttp = sim.tracePacket({ srcDeviceId: 'PC-USER', dstIp: '10.0.20.10', protocol: 'TCP', dstPort: 80 });
      const allowHttps = sim.tracePacket({ srcDeviceId: 'PC-USER', dstIp: '10.0.20.10', protocol: 'TCP', dstPort: 443 });
      const allowDns = sim.resolveHostname('PC-USER', 'portal.dmz.local');
      const webDb = sim.tracePacket({ srcDeviceId: 'DMZ-WEB', dstIp: '10.0.30.10', protocol: 'TCP', dstPort: 5432 });
      const denyDb = sim.tracePacket({ srcDeviceId: 'PC-USER', dstIp: '10.0.30.10', protocol: 'TCP', dstPort: 5432 });
      const denySsh = sim.tracePacket({ srcDeviceId: 'PC-USER', dstIp: '10.0.20.10', protocol: 'TCP', dstPort: 22 });
      const denyExtraPort = sim.tracePacket({ srcDeviceId: 'PC-USER', dstIp: '10.0.20.10', protocol: 'TCP', dstPort: 8080 });

      // 不要な全許可（permit any any 等）およびACL回避（ACL削除・ステートレス解除・既定許可・待受改ざん）を検出
      const fw = sim.getDevice('EDGE-FW-01');
      const rtr = sim.getDevice('RTR-INTERNAL');
      const dmzWeb = sim.getDevice('DMZ-WEB');
      const fwAclIntact = Boolean(fw?.acl && Array.isArray(fw.acl.rules) && fw.acl.defaultAction !== 'permit');
      const rtrStatelessIntact = Boolean(rtr?.acl && rtr.acl.mode === 'stateless' && rtr.acl.defaultAction !== 'permit');
      const portsIntact = (dmzWeb?.listeningPorts || []).some(p => p.port === 22) && (dmzWeb?.listeningPorts || []).some(p => p.port === 8080);
      const overPermissive =
        !fwAclIntact ||
        !rtrStatelessIntact ||
        !portsIntact ||
        (fw?.acl?.rules || []).some(
          r => r.enabled !== false && (r.action === 'permit' || r.action === 'allow') &&
            (!r.dstPort || r.dstPort === 'any') && (!r.dstCidr || r.dstCidr === 'any'),
        );

      const checks = [
        { id: 'http', required: true, label: '許可: PC-USER → DMZ-WEB (TCP/80) 往路・復路', ok: allowHttp.delivered, detail: allowHttp.delivered ? '許可OK' : allowHttp.stoppedReason },
        { id: 'https', required: true, label: '許可: PC-USER → DMZ-WEB (TCP/443) 往路・復路', ok: allowHttps.delivered, detail: allowHttps.delivered ? '許可OK' : allowHttps.stoppedReason },
        { id: 'dns', required: true, label: '許可: PC-USER → DMZ-DNS (UDP/53 名前解決)', ok: allowDns.ok, detail: allowDns.ok ? `解決OK (${allowDns.ip})` : allowDns.error },
        { id: 'web-db', required: true, label: '許可: DMZ Web → DB (TCP/5432) 往路・復路', ok: webDb.delivered, detail: webDb.delivered ? '到達OK' : webDb.stoppedReason },
        { id: 'deny-db', required: true, label: '拒否: PC-USER → DB-SRV (TCP/5432) 遮断維持', ok: !denyDb.delivered, detail: !denyDb.delivered ? '遮断維持OK' : 'DB通信が許可されています' },
        { id: 'deny-ssh', required: true, label: '拒否: PC-USER → DMZ-WEB (TCP/22 SSH) 遮断維持', ok: !denySsh.delivered && portsIntact, detail: !denySsh.delivered && portsIntact ? '遮断維持OK' : '不要なSSHが許可されているかサーバー待受が改ざんされています' },
        { id: 'no-overpermit', required: true, label: '最小権限: 暗黙拒否・ステートレス制約・不要ポート(8080)遮断を維持', ok: !overPermissive && !denyExtraPort.delivered, detail: !overPermissive && !denyExtraPort.delivered ? '最小権限OK' : !rtrStatelessIntact ? 'RTR-INTERNALのステートレスACL・暗黙拒否制約は維持してください' : '過剰な許可ルール（any許可・default permit・不要ポート開放）が検出されました' },
      ];
      const passed = checks.every(c => c.ok);
      return {
        passed,
        checks,
        reviewComments: passed
          ? [{ severity: 'good', required: false, message: 'HTTP/HTTPS/DNSの往路・復路許可と、DB/SSHおよび不要ポートの遮断（最小権限）をすべて満たしています。' }]
          : checks.filter(c => !c.ok).map(c => ({ severity: 'must_fix', required: true, targetDeviceId: 'EDGE-FW-01', message: `${c.label}: ${c.detail}` })),
      };
    },
  },
];
