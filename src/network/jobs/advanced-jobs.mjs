// Task 19: 残り12ネットワーク業務（NE-03〜08, NE-10〜15）
// 【重要】Geminiの正式教材仕様到着後に差し替え可能な暫定仕様（provisional: true）として分離実装。
// 業務IDは仕様通りに厳密維持し、未確定の暫定教材は formalStatus: 'provisional_pending_gemini' と明記する。
import * as IPv4 from '../ipv4.mjs';
import { NetworkSimulator } from '../simulator.mjs';

function hasOverPermissiveAcl(fw) {
  if (!fw?.acl || !Array.isArray(fw.acl.rules) || fw.acl.defaultAction === 'permit') return true;
  return fw.acl.rules.some(
    r => r.enabled !== false && (r.action === 'permit' || r.action === 'allow') &&
      (!r.dstPort || r.dstPort === 'any') && (!r.dstCidr || r.dstCidr === 'any'),
  );
}

export const ADVANCED_NETWORK_JOBS = [
  // NE-03: DHCP
  {
    id: 'NE-03', role: 'network-engineer', phase: 'work', priority: false,
    provisional: true, formalStatus: 'provisional_pending_gemini',
    title: 'NE-03：DHCP導入とリース障害復旧（暫定仕様）',
    objectiveLocation: 'server_room',
    techTags: ['DHCP', 'IPリース', 'GW配布'],
    summary: 'DHCPクライアントPCがIPアドレスを自動取得できない障害を解消し、別セグメントのサーバーへ疎通させます。',
    simplificationDisclosure: 'DHCPのDORAフレーム交換はL2到達性・プール有効性・空きIP割当の教育用論理モデルで再現しています。',
    defaultProbe: { srcDeviceId: 'PC-DHCP', dstIp: '10.30.2.10', protocol: 'ICMP', dstPort: null },
    demoSteps: [{ title: 'DHCP設定確認', caption: 'SRV-DHCP のサービス状態と配布ゲートウェイを確認します。', appId: 'network', subTab: 'config', selector: '[data-net-tab="config"]' }],
    guidedSteps: [{ id: 'g1', text: 'SRV-DHCP の DHCPサービスを有効化し、配布ゲートウェイを 10.30.1.1 に修正する。' }],
    hints: ['SRV-DHCP が無効になっており、配布GWも誤っています。', 'SRV-DHCP: 有効=ON、配布GW=10.30.1.1 にしてください。'],
    initialTopology: {
      id: 'topo-ne03', name: 'NE-03 DHCP',
      devices: {
        'PC-DHCP': { id: 'PC-DHCP', name: '新設PC(DHCP)', type: 'pc', x: 95, y: 110, gateway: '', interfaces: [{ name: 'eth0', ip: '', cidr: 0, dhcpClient: true }] },
        'SRV-DHCP': { id: 'SRV-DHCP', name: 'DHCPサーバー', type: 'server', x: 95, y: 245, gateway: '10.30.1.1', dhcpServer: { enabled: false, rangeStart: '10.30.1.100', rangeEnd: '10.30.1.150', cidr: 24, gateway: '10.30.1.99' }, interfaces: [{ name: 'eth0', ip: '10.30.1.5', cidr: 24 }] },
        'SW-03': { id: 'SW-03', name: 'SW-03', type: 'l2-switch', x: 280, y: 175, interfaces: [{ name: 'fa0/1', accessVlan: 1 }, { name: 'fa0/2', accessVlan: 1 }, { name: 'fa0/3', accessVlan: 1 }] },
        'RTR-03': { id: 'RTR-03', name: 'RTR-03', type: 'router', x: 470, y: 175, interfaces: [{ name: 'gi0/0', ip: '10.30.1.1', cidr: 24 }, { name: 'gi0/1', ip: '10.30.2.1', cidr: 24 }] },
        'SRV-03': { id: 'SRV-03', name: '社内サーバー', type: 'server', x: 660, y: 175, gateway: '10.30.2.1', interfaces: [{ name: 'eth0', ip: '10.30.2.10', cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC-DHCP', ifName: 'eth0' }, b: { deviceId: 'SW-03', ifName: 'fa0/1' } },
        { id: 'l2', a: { deviceId: 'SRV-DHCP', ifName: 'eth0' }, b: { deviceId: 'SW-03', ifName: 'fa0/2' } },
        { id: 'l3', a: { deviceId: 'SW-03', ifName: 'fa0/3' }, b: { deviceId: 'RTR-03', ifName: 'gi0/0' } },
        { id: 'l4', a: { deviceId: 'RTR-03', ifName: 'gi0/1' }, b: { deviceId: 'SRV-03', ifName: 'eth0' } },
      ],
    },
    evaluate(sim) {
      sim.recomputeControlPlane();
      const pcIf = sim.getInterface('PC-DHCP', 'eth0');
      const dhcpCfg = sim.getDevice('SRV-DHCP')?.dhcpServer;
      const ip = pcIf?.ip;
      const dhcpModeOk = Boolean(pcIf?.dhcpClient === true && dhcpCfg?.enabled === true);
      const leased = Boolean(dhcpModeOk && ip && IPv4.isIpInCidr(ip, '10.30.1.0/24'));
      const ping = sim.tracePacket({ srcDeviceId: 'PC-DHCP', dstIp: '10.30.2.10', protocol: 'ICMP' });
      const checks = [
        { id: 'lease', required: true, label: 'DHCPによる10.30.1.0/24アドレス自動取得（固定IP回避不可）', ok: leased, detail: leased ? ip : !dhcpModeOk ? 'DHCPクライアント/サーバーを有効にして自動取得してください' : '未取得' },
        { id: 'ping', required: true, label: 'PC-DHCP → SRV-03 疎通', ok: ping.delivered, detail: ping.delivered ? 'OK' : ping.stoppedReason },
      ];
      return { passed: checks.every(c => c.ok), checks, reviewComments: checks.every(c => c.ok) ? [{ severity: 'good', required: false, message: 'DHCPリースとGW配布を確認しました。' }] : checks.filter(c => !c.ok).map(c => ({ severity: 'must_fix', required: true, message: c.detail })) };
    },
  },

  // NE-04: VLAN（アクセスポート＋トランク延伸）
  {
    id: 'NE-04', role: 'network-engineer', phase: 'work', priority: false,
    provisional: true, formalStatus: 'provisional_pending_gemini',
    title: 'NE-04：VLAN分割とスイッチ間トランク設定（暫定仕様）',
    objectiveLocation: 'lab_room',
    techTags: ['VLAN', '802.1Q', 'トランク'],
    summary: 'スイッチ間のトランク許可VLAN漏れとアクセスポート誤りを修正し、同一VLAN10同士の疎通と異VLAN20の分離を両立します。',
    simplificationDisclosure: '802.1QタグとトランクallowedVlansによるL2フレームフィルタを論理再現しています。',
    defaultProbe: { srcDeviceId: 'PC-V10-A', dstIp: '10.40.10.12', protocol: 'ICMP', dstPort: null },
    demoSteps: [{ title: 'VLAN/トランク確認', caption: 'SW-B のトランク許可VLANと fa0/1 の所属VLANを確認します。', appId: 'network', subTab: 'config', selector: '[data-net-tab="config"]' }],
    guidedSteps: [{ id: 'g1', text: 'SW-B の gi0/1 に許可VLAN 10,20 を設定し、fa0/1 のアクセスVLANを 10 に修正する。' }],
    hints: ['SW-B gi0/1 に VLAN 10 が許可されておらず、fa0/1 も VLAN 20 になっています。', 'SW-B gi0/1 allowedVlans=[10,20], fa0/1 accessVlan=10 に修正してください。'],
    initialTopology: {
      id: 'topo-ne04', name: 'NE-04 VLAN & トランク',
      devices: {
        'PC-V10-A': { id: 'PC-V10-A', name: '営業A(V10)', type: 'pc', x: 90, y: 110, interfaces: [{ name: 'eth0', ip: '10.40.10.11', cidr: 24, accessVlan: 10 }] },
        'PC-V20-A': { id: 'PC-V20-A', name: '開発A(V20)', type: 'pc', x: 90, y: 240, interfaces: [{ name: 'eth0', ip: '10.40.10.21', cidr: 24, accessVlan: 20 }] },
        'SW-A': { id: 'SW-A', name: 'SW-A', type: 'l2-switch', x: 270, y: 175, interfaces: [{ name: 'fa0/1', vlanMode: 'access', accessVlan: 10 }, { name: 'fa0/2', vlanMode: 'access', accessVlan: 20 }, { name: 'gi0/1', vlanMode: 'trunk', allowedVlans: [10, 20] }] },
        'SW-B': { id: 'SW-B', name: 'SW-B', type: 'l2-switch', x: 470, y: 175, interfaces: [{ name: 'gi0/1', vlanMode: 'trunk', allowedVlans: [20] }, { name: 'fa0/1', vlanMode: 'access', accessVlan: 20 }, { name: 'fa0/2', vlanMode: 'access', accessVlan: 20 }] },
        'PC-V10-B': { id: 'PC-V10-B', name: '営業B(V10)', type: 'pc', x: 660, y: 110, interfaces: [{ name: 'eth0', ip: '10.40.10.12', cidr: 24, accessVlan: 10 }] },
        'PC-V20-B': { id: 'PC-V20-B', name: '開発B(V20)', type: 'pc', x: 660, y: 240, interfaces: [{ name: 'eth0', ip: '10.40.10.22', cidr: 24, accessVlan: 20 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC-V10-A', ifName: 'eth0' }, b: { deviceId: 'SW-A', ifName: 'fa0/1' } },
        { id: 'l2', a: { deviceId: 'PC-V20-A', ifName: 'eth0' }, b: { deviceId: 'SW-A', ifName: 'fa0/2' } },
        { id: 'l3', a: { deviceId: 'SW-A', ifName: 'gi0/1' }, b: { deviceId: 'SW-B', ifName: 'gi0/1' } },
        { id: 'l4', a: { deviceId: 'SW-B', ifName: 'fa0/1' }, b: { deviceId: 'PC-V10-B', ifName: 'eth0' } },
        { id: 'l5', a: { deviceId: 'SW-B', ifName: 'fa0/2' }, b: { deviceId: 'PC-V20-B', ifName: 'eth0' } },
      ],
    },
    evaluate(sim) {
      const trunkOk =
        sim.getInterface('SW-A', 'gi0/1')?.vlanMode === 'trunk' &&
        sim.getInterface('SW-B', 'gi0/1')?.vlanMode === 'trunk' &&
        sim.getInterface('SW-A', 'fa0/1')?.accessVlan === 10 &&
        sim.getInterface('SW-B', 'fa0/1')?.accessVlan === 10 &&
        sim.getInterface('SW-A', 'fa0/2')?.accessVlan === 20 &&
        sim.getInterface('SW-B', 'fa0/2')?.accessVlan === 20;
      const v10 = sim.tracePacket({ srcDeviceId: 'PC-V10-A', dstIp: '10.40.10.12', protocol: 'ICMP' });
      const v20 = sim.tracePacket({ srcDeviceId: 'PC-V20-A', dstIp: '10.40.10.22', protocol: 'ICMP' });
      const iso = sim.tracePacket({ srcDeviceId: 'PC-V10-A', dstIp: '10.40.10.22', protocol: 'ICMP' });
      const checks = [
        { id: 'trunk', required: true, label: 'スイッチ間トランクとVLAN10/20割り当て整合', ok: trunkOk, detail: trunkOk ? 'VLAN10/20トランクOK' : 'トランク設定またはVLAN10/20割り当てが仕様外です' },
        { id: 'v10', required: true, label: 'VLAN10間（SW跨ぎ）疎通', ok: v10.delivered, detail: v10.delivered ? 'OK' : v10.stoppedReason },
        { id: 'v20', required: true, label: 'VLAN20間（SW跨ぎ）疎通', ok: v20.delivered, detail: v20.delivered ? 'OK' : v20.stoppedReason },
        { id: 'iso', required: true, label: 'VLAN10 ⇔ VLAN20 のL2分離維持', ok: !iso.delivered, detail: !iso.delivered ? '分離OK' : '異VLANが混在しています' },
      ];
      return { passed: checks.every(c => c.ok), checks, reviewComments: checks.every(c => c.ok) ? [{ severity: 'good', required: false, message: 'VLAN分離とトランク延伸を確認しました。' }] : checks.filter(c => !c.ok).map(c => ({ severity: 'must_fix', required: true, message: c.detail })) };
    },
  },

  // NE-05: VLAN間ルーティング（Task 19 ID通り）
  {
    id: 'NE-05', role: 'network-engineer', phase: 'work', priority: false,
    provisional: true, formalStatus: 'provisional_pending_gemini',
    title: 'NE-05：VLAN間ルーティング（Router-on-a-Stick）（暫定仕様）',
    objectiveLocation: 'lab_room',
    techTags: ['VLAN間ルーティング', 'サブインターフェース', 'トランク'],
    summary: 'ルーターのサブインターフェース gi0/0.20 を有効化し、VLAN10とVLAN20間のL3通信を確立します。',
    simplificationDisclosure: 'サブインターフェース(vlanId/IP)によるVLAN間L3転送を論理モデルで再現しています。',
    defaultProbe: { srcDeviceId: 'PC-V10', dstIp: '10.50.20.10', protocol: 'ICMP', dstPort: null },
    demoSteps: [{ title: 'サブインターフェース確認', caption: 'RTR-ROAS の gi0/0.20 がダウンしているため有効化します。', appId: 'network', subTab: 'config', selector: '[data-net-tab="config"]' }],
    guidedSteps: [{ id: 'g1', text: 'RTR-ROAS の gi0/0.20 を UP に変更してVLAN10⇔VLAN20疎通を確認する。' }],
    hints: ['RTR-ROAS の gi0/0.20 が DOWN になっています。', 'gi0/0.20 を UP に変更してください。'],
    initialTopology: {
      id: 'topo-ne05', name: 'NE-05 VLAN間ルーティング',
      devices: {
        'PC-V10': { id: 'PC-V10', name: 'VLAN10 PC', type: 'pc', x: 100, y: 105, gateway: '10.50.10.1', interfaces: [{ name: 'eth0', ip: '10.50.10.10', cidr: 24, accessVlan: 10 }] },
        'PC-V20': { id: 'PC-V20', name: 'VLAN20 PC', type: 'pc', x: 100, y: 245, gateway: '10.50.20.1', interfaces: [{ name: 'eth0', ip: '10.50.20.10', cidr: 24, accessVlan: 20 }] },
        'SW-05': { id: 'SW-05', name: 'SW-05', type: 'l2-switch', x: 340, y: 175, interfaces: [{ name: 'fa0/1', vlanMode: 'access', accessVlan: 10 }, { name: 'fa0/2', vlanMode: 'access', accessVlan: 20 }, { name: 'gi0/1', vlanMode: 'trunk', allowedVlans: [10, 20] }] },
        'RTR-ROAS': {
          id: 'RTR-ROAS', name: 'RTR-ROAS', type: 'router', x: 580, y: 175,
          interfaces: [{
            name: 'gi0/0', vlanMode: 'trunk', allowedVlans: [10, 20],
            subInterfaces: [
              { name: 'gi0/0.10', vlanId: 10, ip: '10.50.10.1', cidr: 24, up: true },
              { name: 'gi0/0.20', vlanId: 20, ip: '10.50.20.1', cidr: 24, up: false },
            ],
          }],
        },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC-V10', ifName: 'eth0' }, b: { deviceId: 'SW-05', ifName: 'fa0/1' } },
        { id: 'l2', a: { deviceId: 'PC-V20', ifName: 'eth0' }, b: { deviceId: 'SW-05', ifName: 'fa0/2' } },
        { id: 'l3', a: { deviceId: 'SW-05', ifName: 'gi0/1' }, b: { deviceId: 'RTR-ROAS', ifName: 'gi0/0' } },
      ],
    },
    evaluate(sim) {
      const res = sim.tracePacket({ srcDeviceId: 'PC-V10', dstIp: '10.50.20.10', protocol: 'ICMP' });
      const viaRouter = (res.forwardHops || []).some(h => h.deviceId === 'RTR-ROAS');
      const vlanSep = sim.getInterface('SW-05', 'fa0/1')?.accessVlan === 10 && sim.getInterface('SW-05', 'fa0/2')?.accessVlan === 20;
      const checks = [
        { id: 'vlan-sep', required: true, label: 'VLAN10/VLAN20分離とRTR-ROAS経由ルーティング', ok: vlanSep && viaRouter, detail: vlanSep && viaRouter ? 'RTR-ROAS経由OK' : 'VLAN分離を維持しRTR-ROAS経由で疎通させてください' },
        { id: 'inter-vlan', required: true, label: 'VLAN10 ⇔ VLAN20 疎通', ok: res.delivered, detail: res.delivered ? 'OK' : res.stoppedReason },
      ];
      return { passed: checks.every(c => c.ok), checks, reviewComments: checks.every(c => c.ok) ? [{ severity: 'good', required: false, message: 'VLAN間ルーティングを確認しました。' }] : checks.filter(c => !c.ok).map(c => ({ severity: 'must_fix', required: true, message: c.detail })) };
    },
  },

  // NE-06: NAT/NAPT（Task 19 ID通り）
  {
    id: 'NE-06', role: 'network-engineer', phase: 'work', priority: false,
    provisional: true, formalStatus: 'provisional_pending_gemini',
    title: 'NE-06：NAT/NAPTによる外部通信設定（暫定仕様）',
    objectiveLocation: 'server_room',
    techTags: ['NAT', 'NAPT', 'プライベートIP'],
    summary: '社内プライベートIPから外部サーバー(203.0.113.50)へ通信できるよう、エッジルーターで送信元NAPTを有効化します。',
    simplificationDisclosure: 'outside IFでの送信元IP変換と復路逆変換を論理モデルで再現しています。',
    defaultProbe: { srcDeviceId: 'PC-NAT', dstIp: '203.0.113.50', protocol: 'TCP', dstPort: 443 },
    demoSteps: [{ title: 'NAT設定確認', caption: 'RTR-NAT の送信元NAPTを有効化します。', appId: 'network', subTab: 'config', selector: '[data-net-tab="config"]' }],
    guidedSteps: [{ id: 'g1', text: 'RTR-NAT の送信元NAPT (SNAT) を有効にし、外部HTTPS疎通を確認する。' }],
    hints: ['RTR-NAT の送信元NAPTが無効です。'],
    initialTopology: {
      id: 'topo-ne06', name: 'NE-06 NAT/NAPT',
      devices: {
        'PC-NAT': { id: 'PC-NAT', name: '社内PC', type: 'pc', x: 110, y: 175, gateway: '192.168.60.1', interfaces: [{ name: 'eth0', ip: '192.168.60.10', cidr: 24 }] },
        'RTR-NAT': { id: 'RTR-NAT', name: 'RTR-NAT', type: 'router', x: 380, y: 175, nat: { snatEnabled: false, snatPoolIp: '203.0.113.2' }, interfaces: [{ name: 'gi0/0', ip: '192.168.60.1', cidr: 24, natRole: 'inside' }, { name: 'gi0/1', ip: '203.0.113.2', cidr: 24, natRole: 'outside' }] },
        'EXT-SRV': { id: 'EXT-SRV', name: '外部Web', type: 'server', x: 650, y: 175, gateway: '203.0.113.2', listeningPorts: [{ protocol: 'TCP', port: 443 }], interfaces: [{ name: 'eth0', ip: '203.0.113.50', cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC-NAT', ifName: 'eth0' }, b: { deviceId: 'RTR-NAT', ifName: 'gi0/0' } },
        { id: 'l2', a: { deviceId: 'RTR-NAT', ifName: 'gi0/1' }, b: { deviceId: 'EXT-SRV', ifName: 'eth0' } },
      ],
    },
    evaluate(sim) {
      const pcIp = sim.getInterface('PC-NAT', 'eth0')?.ip || '';
      const privateOk = IPv4.isPrivateIp(pcIp);
      const res = sim.tracePacket({ srcDeviceId: 'PC-NAT', dstIp: '203.0.113.50', protocol: 'TCP', dstPort: 443 });
      const natFwd = (res.natEvents || []).some(e => e.type.includes('NAPT'));
      const natRev = (res.natEvents || []).some(e => e.type.includes('SNAT逆変換'));
      const checks = [
        { id: 'nat', required: true, label: 'プライベートIP維持＆NAPT往路/復路変換の実行', ok: privateOk && natFwd && natRev, detail: privateOk && natFwd && natRev ? '往路SNAT＋復路逆変換OK' : !privateOk ? 'PC-NATは社内プライベートIPのままにしてください' : 'NAPT無効または戻り逆変換未成立' },
        { id: 'https', required: true, label: '外部HTTPS疎通', ok: res.delivered, detail: res.delivered ? 'OK' : res.stoppedReason },
      ];
      return { passed: checks.every(c => c.ok), checks, reviewComments: checks.every(c => c.ok) ? [{ severity: 'good', required: false, message: 'NAPT設定と戻り逆変換を確認しました。' }] : checks.filter(c => !c.ok).map(c => ({ severity: 'must_fix', required: true, message: c.detail })) };
    },
  },

  // NE-07: DNS障害（Task 19 ID通り）
  {
    id: 'NE-07', role: 'network-engineer', phase: 'work', priority: false,
    provisional: true, formalStatus: 'provisional_pending_gemini',
    title: 'NE-07：DNS名前解決障害の調査と復旧（暫定仕様）',
    objectiveLocation: 'player_desk',
    techTags: ['DNS', 'UDP/53', 'nslookup', 'dig'],
    summary: 'クライアントのDNSサーバー設定誤りと権威Aレコード漏れを修正し、`portal.corp.local` の名前解決とHTTP疎通を復旧します。',
    simplificationDisclosure: '再帰クエリ・TTLキャッシュは省略し、UDP/53到達性と権威Aレコード表で評価します。',
    defaultProbe: { srcDeviceId: 'PC-DNS', dstIp: '10.70.1.53', protocol: 'UDP', dstPort: 53 },
    demoSteps: [{ title: 'DNS確認', caption: '`nslookup portal.corp.local` で解決失敗を確認し、DNS設定とAレコードを修正します。', appId: 'terminal', selector: '[data-term-input]' }],
    guidedSteps: [{ id: 'g1', text: 'PC-DNS のDNSサーバーを 10.70.1.53 に修正し、SRV-DNS へ portal.corp.local → 10.70.1.80 を登録する。' }],
    hints: ['PC-DNS のDNS設定が 10.70.1.99 になっています。正しくは 10.70.1.53 です。', 'SRV-DNS に `portal.corp.local = 10.70.1.80` を登録してください。'],
    initialTopology: {
      id: 'topo-ne07', name: 'NE-07 DNS障害',
      devices: {
        'PC-DNS': { id: 'PC-DNS', name: '社員PC', type: 'pc', x: 100, y: 175, gateway: '10.70.1.1', dnsServer: '10.70.1.99', interfaces: [{ name: 'eth0', ip: '10.70.1.10', cidr: 24 }] },
        'SW-07': { id: 'SW-07', name: 'SW-07', type: 'l2-switch', x: 340, y: 175, interfaces: [{ name: 'fa0/1', accessVlan: 1 }, { name: 'fa0/2', accessVlan: 1 }, { name: 'fa0/3', accessVlan: 1 }] },
        'SRV-DNS': { id: 'SRV-DNS', name: 'DNSサーバー', type: 'server', x: 610, y: 95, gateway: '10.70.1.1', listeningPorts: [{ protocol: 'UDP', port: 53 }], dnsRecords: { 'mail.corp.local': '10.70.1.25' }, interfaces: [{ name: 'eth0', ip: '10.70.1.53', cidr: 24 }] },
        'SRV-WEB': { id: 'SRV-WEB', name: '社内ポータル', type: 'server', x: 610, y: 250, gateway: '10.70.1.1', listeningPorts: [{ protocol: 'TCP', port: 80 }], interfaces: [{ name: 'eth0', ip: '10.70.1.80', cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC-DNS', ifName: 'eth0' }, b: { deviceId: 'SW-07', ifName: 'fa0/1' } },
        { id: 'l2', a: { deviceId: 'SW-07', ifName: 'fa0/2' }, b: { deviceId: 'SRV-DNS', ifName: 'eth0' } },
        { id: 'l3', a: { deviceId: 'SW-07', ifName: 'fa0/3' }, b: { deviceId: 'SRV-WEB', ifName: 'eth0' } },
      ],
    },
    evaluate(sim) {
      const dns = sim.resolveHostname('PC-DNS', 'portal.corp.local');
      const web = dns.ok ? sim.tracePacket({ srcDeviceId: 'PC-DNS', dstIp: dns.ip, protocol: 'TCP', dstPort: 80 }) : { delivered: false, stoppedReason: dns.error };
      const checks = [
        { id: 'dns', required: true, label: 'portal.corp.local → 10.70.1.80 名前解決', ok: dns.ok && dns.ip === '10.70.1.80', detail: dns.ok ? dns.ip : dns.error },
        { id: 'http', required: true, label: '名前解決先へのHTTP到達', ok: web.delivered, detail: web.delivered ? 'OK' : web.stoppedReason },
      ];
      return { passed: checks.every(c => c.ok), checks, reviewComments: checks.every(c => c.ok) ? [{ severity: 'good', required: false, message: 'DNS障害を復旧しました。' }] : checks.filter(c => !c.ok).map(c => ({ severity: 'must_fix', required: true, message: c.detail })) };
    },
  },

  // NE-08: 静的ルーティング（Task 19 ID通り）
  {
    id: 'NE-08', role: 'network-engineer', phase: 'work', priority: false,
    provisional: true, formalStatus: 'provisional_pending_gemini',
    title: 'NE-08：静的ルーティング（本社⇔支社 往路・復路）（暫定仕様）',
    objectiveLocation: 'lab_room',
    techTags: ['静的ルーティング', 'LPM', '往路・復路'],
    summary: '本社ルーターと支社ルーターの双方へ静的ルートを追加し、往路・復路とも拠点間疎通を確立します。',
    simplificationDisclosure: 'LPM（最長一致）によりルーティングテーブルを検索します。',
    defaultProbe: { srcDeviceId: 'PC-HQ', dstIp: '10.80.2.10', protocol: 'ICMP', dstPort: null },
    demoSteps: [{ title: '経路不足確認', caption: 'RTR-HQ と RTR-BR の両方に相手拠点向け静的ルートを追加します。', appId: 'network', subTab: 'config', selector: '[data-net-tab="config"]' }],
    guidedSteps: [{ id: 'g1', text: 'RTR-HQ に 10.80.2.0/24 → 10.80.99.2、RTR-BR に 10.80.1.0/24 → 10.80.99.1 を追加する。' }],
    hints: ['往路だけでは戻りパケットが破棄されます。両ルーターに静的ルートが必要です。'],
    initialTopology: {
      id: 'topo-ne08', name: 'NE-08 静的ルーティング',
      devices: {
        'PC-HQ': { id: 'PC-HQ', name: '本社PC', type: 'pc', x: 90, y: 175, gateway: '10.80.1.1', interfaces: [{ name: 'eth0', ip: '10.80.1.10', cidr: 24 }] },
        'RTR-HQ': { id: 'RTR-HQ', name: '本社RTR', type: 'router', x: 280, y: 175, staticRoutes: [], interfaces: [{ name: 'gi0/0', ip: '10.80.1.1', cidr: 24 }, { name: 'gi0/1', ip: '10.80.99.1', cidr: 30 }] },
        'RTR-BR': { id: 'RTR-BR', name: '支社RTR', type: 'router', x: 480, y: 175, staticRoutes: [], interfaces: [{ name: 'gi0/0', ip: '10.80.99.2', cidr: 30 }, { name: 'gi0/1', ip: '10.80.2.1', cidr: 24 }] },
        'SRV-BR': { id: 'SRV-BR', name: '支社SRV', type: 'server', x: 670, y: 175, gateway: '10.80.2.1', interfaces: [{ name: 'eth0', ip: '10.80.2.10', cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC-HQ', ifName: 'eth0' }, b: { deviceId: 'RTR-HQ', ifName: 'gi0/0' } },
        { id: 'l2', a: { deviceId: 'RTR-HQ', ifName: 'gi0/1' }, b: { deviceId: 'RTR-BR', ifName: 'gi0/0' } },
        { id: 'l3', a: { deviceId: 'RTR-BR', ifName: 'gi0/1' }, b: { deviceId: 'SRV-BR', ifName: 'eth0' } },
      ],
    },
    evaluate(sim) {
      const res = sim.tracePacket({ srcDeviceId: 'PC-HQ', dstIp: '10.80.2.10', protocol: 'ICMP' });
      const usedStaticFwd = (res.forwardHops || []).some(h => h.deviceId === 'RTR-HQ' && h.routing?.protocol === 'Static');
      const usedStaticRev = (res.returnHops || []).some(h => h.deviceId === 'RTR-BR' && h.routing?.protocol === 'Static');
      const checks = [
        { id: 'static-proto', required: true, label: 'RTR-HQ・RTR-BR 双方での静的ルート利用', ok: usedStaticFwd && usedStaticRev, detail: usedStaticFwd && usedStaticRev ? '往路・復路Static確認' : '両ルーターへ静的ルートを設定してください' },
        { id: 'static', required: true, label: '本社⇔支社 往路・復路疎通', ok: res.delivered, detail: res.delivered ? 'OK' : res.stoppedReason },
      ];
      return { passed: checks.every(c => c.ok), checks, reviewComments: checks.every(c => c.ok) ? [{ severity: 'good', required: false, message: '往路・復路の静的ルートを確認しました。' }] : checks.filter(c => !c.ok).map(c => ({ severity: 'must_fix', required: true, message: c.detail })) };
    },
  },

  // NE-10: OSPF
  {
    id: 'NE-10', role: 'network-engineer', phase: 'work', priority: false,
    provisional: true, formalStatus: 'provisional_pending_gemini',
    title: 'NE-10：OSPFエリア整合と動的経路学習（暫定仕様）',
    objectiveLocation: 'lab_room',
    techTags: ['OSPF', '動的ルーティング'],
    summary: '3台ルーター間のOSPFエリア不一致(R3: Area 1)を Area 0 へ統一し、自動経路学習による疎通を確立します。',
    simplificationDisclosure: 'OSPFはエリア一致＋Dijkstra最短経路の教育用論理モデルです（実LSAフラッディングなし）。',
    defaultProbe: { srcDeviceId: 'PC-E', dstIp: '10.100.3.10', protocol: 'ICMP', dstPort: null },
    demoSteps: [{ title: 'OSPFエリア確認', caption: 'R3 の OSPF Area を 0 に合わせます。', appId: 'network', subTab: 'config', selector: '[data-net-tab="config"]' }],
    guidedSteps: [{ id: 'g1', text: 'R3 の OSPF Area を 0 に変更して隣接関係と経路学習を確認する。' }],
    hints: ['R1とR2はArea 0ですが、R3だけArea 1です。'],
    initialTopology: {
      id: 'topo-ne10', name: 'NE-10 OSPF',
      devices: {
        'PC-E': { id: 'PC-E', name: '東拠点PC', type: 'pc', x: 75, y: 175, gateway: '10.100.1.1', interfaces: [{ name: 'eth0', ip: '10.100.1.10', cidr: 24 }] },
        'R1': { id: 'R1', name: 'R1(Area0)', type: 'router', x: 220, y: 175, ospf: { enabled: true, area: 0 }, interfaces: [{ name: 'gi0/0', ip: '10.100.1.1', cidr: 24 }, { name: 'gi0/1', ip: '10.100.12.1', cidr: 30 }] },
        'R2': { id: 'R2', name: 'R2(Area0)', type: 'router', x: 380, y: 175, ospf: { enabled: true, area: 0 }, interfaces: [{ name: 'gi0/0', ip: '10.100.12.2', cidr: 30 }, { name: 'gi0/1', ip: '10.100.23.1', cidr: 30 }] },
        'R3': { id: 'R3', name: 'R3(Area1)', type: 'router', x: 540, y: 175, ospf: { enabled: true, area: 1 }, interfaces: [{ name: 'gi0/0', ip: '10.100.23.2', cidr: 30 }, { name: 'gi0/1', ip: '10.100.3.1', cidr: 24 }] },
        'SRV-W': { id: 'SRV-W', name: '西拠点SRV', type: 'server', x: 690, y: 175, gateway: '10.100.3.1', interfaces: [{ name: 'eth0', ip: '10.100.3.10', cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC-E', ifName: 'eth0' }, b: { deviceId: 'R1', ifName: 'gi0/0' } },
        { id: 'l2', a: { deviceId: 'R1', ifName: 'gi0/1' }, b: { deviceId: 'R2', ifName: 'gi0/0' } },
        { id: 'l3', a: { deviceId: 'R2', ifName: 'gi0/1' }, b: { deviceId: 'R3', ifName: 'gi0/0' } },
        { id: 'l4', a: { deviceId: 'R3', ifName: 'gi0/1' }, b: { deviceId: 'SRV-W', ifName: 'eth0' } },
      ],
    },
    evaluate(sim) {
      sim.recomputeControlPlane();
      const adj = sim.getDevice('R3')?.ospf?.neighbors?.includes('R2') && sim.getDevice('R1')?.ospf?.neighbors?.includes('R2');
      const res = sim.tracePacket({ srcDeviceId: 'PC-E', dstIp: '10.100.3.10', protocol: 'ICMP' });
      const usedOspf = (res.forwardHops || []).some(h => h.routing?.protocol === 'OSPF');
      const checks = [
        { id: 'adj', required: true, label: 'R1-R2-R3 OSPF隣接確立とOSPF経路利用', ok: Boolean(adj && usedOspf), detail: adj && usedOspf ? '隣接＋OSPF経路OK' : 'OSPF隣接未確立または静的迂回' },
        { id: 'ping', required: true, label: 'OSPF経由疎通', ok: res.delivered, detail: res.delivered ? 'OK' : res.stoppedReason },
      ];
      return { passed: checks.every(c => c.ok), checks, reviewComments: checks.every(c => c.ok) ? [{ severity: 'good', required: false, message: 'OSPF自動経路学習を確認しました。' }] : checks.filter(c => !c.ok).map(c => ({ severity: 'must_fix', required: true, message: c.detail })) };
    },
  },

  // NE-11: VRRP（Task 19 ID通り）
  {
    id: 'NE-11', role: 'network-engineer', phase: 'work', priority: false,
    provisional: true, formalStatus: 'provisional_pending_gemini',
    title: 'NE-11：VRRPゲートウェイ冗長化（暫定仕様）',
    objectiveLocation: 'server_room',
    techTags: ['VRRP', '冗長化', 'VIP'],
    summary: 'GW-AとGW-Bの仮想IP (10.110.1.254) と優先度を整え、GW-AがMASTER・GW-BがBACKUPとなる冗長ゲートウェイを構成します。',
    simplificationDisclosure: 'VRRPは稼働IFのうち最大優先度をMASTERとする論理モデルです。',
    defaultProbe: { srcDeviceId: 'PC-HA', dstIp: '10.110.2.10', protocol: 'ICMP', dstPort: null },
    demoSteps: [{ title: 'VRRP確認', caption: 'GW-A優先度(150)とGW-B仮想IP(10.110.1.254)を揃えます。', appId: 'network', subTab: 'config', selector: '[data-net-tab="config"]' }],
    guidedSteps: [{ id: 'g1', text: 'GW-A優先度を150、GW-B仮想IPを10.110.1.254に設定する。' }],
    hints: ['GW-BのVIPが10.110.1.250になっており、GW-Aの優先度が90(<100)です。'],
    initialTopology: {
      id: 'topo-ne11', name: 'NE-11 VRRP',
      devices: {
        'PC-HA': { id: 'PC-HA', name: '業務PC', type: 'pc', x: 90, y: 175, gateway: '10.110.1.254', interfaces: [{ name: 'eth0', ip: '10.110.1.10', cidr: 24 }] },
        'SW-1': { id: 'SW-1', name: 'LAN SW', type: 'l2-switch', x: 240, y: 175, interfaces: [{ name: 'fa0/1', accessVlan: 1 }, { name: 'fa0/2', accessVlan: 1 }, { name: 'fa0/3', accessVlan: 1 }] },
        'GW-A': { id: 'GW-A', name: 'GW-A(主系)', type: 'router', x: 420, y: 95, interfaces: [{ name: 'gi0/0', ip: '10.110.1.2', cidr: 24, vrrp: { groupId: 10, virtualIp: '10.110.1.254', priority: 90 } }, { name: 'gi0/1', ip: '10.110.2.2', cidr: 24 }] },
        'GW-B': { id: 'GW-B', name: 'GW-B(待機)', type: 'router', x: 420, y: 255, interfaces: [{ name: 'gi0/0', ip: '10.110.1.3', cidr: 24, vrrp: { groupId: 10, virtualIp: '10.110.1.250', priority: 100 } }, { name: 'gi0/1', ip: '10.110.2.3', cidr: 24 }] },
        'SW-2': { id: 'SW-2', name: 'SRV SW', type: 'l2-switch', x: 560, y: 175, interfaces: [{ name: 'fa0/1', accessVlan: 1 }, { name: 'fa0/2', accessVlan: 1 }, { name: 'fa0/3', accessVlan: 1 }] },
        'SRV-HA': { id: 'SRV-HA', name: '基幹SRV', type: 'server', x: 700, y: 175, gateway: '10.110.2.2', staticRoutes: [{ destCidr: '10.110.1.0/24', nextHop: '10.110.2.3', metric: 20 }], interfaces: [{ name: 'eth0', ip: '10.110.2.10', cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC-HA', ifName: 'eth0' }, b: { deviceId: 'SW-1', ifName: 'fa0/1' } },
        { id: 'l2', a: { deviceId: 'SW-1', ifName: 'fa0/2' }, b: { deviceId: 'GW-A', ifName: 'gi0/0' } },
        { id: 'l3', a: { deviceId: 'SW-1', ifName: 'fa0/3' }, b: { deviceId: 'GW-B', ifName: 'gi0/0' } },
        { id: 'l4', a: { deviceId: 'GW-A', ifName: 'gi0/1' }, b: { deviceId: 'SW-2', ifName: 'fa0/1' } },
        { id: 'l5', a: { deviceId: 'GW-B', ifName: 'gi0/1' }, b: { deviceId: 'SW-2', ifName: 'fa0/2' } },
        { id: 'l6', a: { deviceId: 'SW-2', ifName: 'fa0/3' }, b: { deviceId: 'SRV-HA', ifName: 'eth0' } },
      ],
    },
    evaluate(sim) {
      sim.recomputeControlPlane();
      const a = sim.getInterface('GW-A', 'gi0/0')?.vrrp;
      const b = sim.getInterface('GW-B', 'gi0/0')?.vrrp;
      const ping = sim.tracePacket({ srcDeviceId: 'PC-HA', dstIp: '10.110.2.10', protocol: 'ICMP' });
      // 非破壊クローンでGW-A障害時のフェイルオーバーを検証
      let failoverOk = false;
      try {
        const cloneSim = new NetworkSimulator(sim.exportConfig());
        cloneSim.updateInterface('GW-A', 'gi0/0', { up: false });
        const bAfter = cloneSim.getInterface('GW-B', 'gi0/0')?.vrrp;
        const failPing = cloneSim.tracePacket({ srcDeviceId: 'PC-HA', dstIp: '10.110.2.10', protocol: 'ICMP' });
        failoverOk = bAfter?.state === 'MASTER' && failPing.delivered;
      } catch {
        failoverOk = false;
      }
      const checks = [
        { id: 'master', required: true, label: 'GW-A が VIP 10.110.1.254 の MASTER', ok: a?.state === 'MASTER' && a?.virtualIp === '10.110.1.254', detail: `${a?.state} / ${a?.virtualIp}` },
        { id: 'backup', required: true, label: 'GW-B VIP一致・優先度整合・障害切替OK', ok: b?.virtualIp === '10.110.1.254' && (a?.priority || 0) > (b?.priority || 0) && failoverOk, detail: failoverOk ? 'BACKUP待機＆切替OK' : `VIP:${b?.virtualIp} / 切替不可` },
        { id: 'ping', required: true, label: 'VIP経由疎通', ok: ping.delivered, detail: ping.delivered ? 'OK' : ping.stoppedReason },
      ];
      return { passed: checks.every(c => c.ok), checks, reviewComments: checks.every(c => c.ok) ? [{ severity: 'good', required: false, message: 'VRRP冗長構成とフェイルオーバー動作を確認しました。' }] : checks.filter(c => !c.ok).map(c => ({ severity: 'must_fix', required: true, message: c.detail })) };
    },
  },

  // NE-12: IPsec VPN（Task 19 ID通り）
  {
    id: 'NE-12', role: 'network-engineer', phase: 'work', priority: false,
    provisional: true, formalStatus: 'provisional_pending_gemini',
    title: 'NE-12：IPsec VPN拠点間トンネル確立（暫定仕様）',
    objectiveLocation: 'server_room',
    techTags: ['IPsec VPN', 'PSK', 'トラフィックセレクタ'],
    summary: '本社FWと支社FWの事前共有鍵(PSK)とトラフィックセレクタの不一致を修正し、拠点間トンネル疎通を復旧します。',
    simplificationDisclosure: '実暗号処理は行わず、ピア・PSK・鏡像セレクタ一致を教育用論理モデルで判定します。',
    defaultProbe: { srcDeviceId: 'PC-VPN-HQ', dstIp: '10.120.2.10', protocol: 'ICMP', dstPort: null },
    demoSteps: [{ title: 'VPN失敗確認', caption: 'FW-BRANCH の PSK と remoteCidr を本社FWと整合させます。', appId: 'network', subTab: 'config', selector: '[data-net-tab="config"]' }],
    guidedSteps: [{ id: 'g1', text: 'FW-BRANCH の PSK を CorpVpn2027!、remoteCidr を 10.120.1.0/24 に修正する。' }],
    hints: ['FW-HQ の設定: PSK=CorpVpn2027!, local=10.120.1.0/24, remote=10.120.2.0/24。'],
    initialTopology: {
      id: 'topo-ne12', name: 'NE-12 IPsec VPN',
      devices: {
        'PC-VPN-HQ': { id: 'PC-VPN-HQ', name: '本社PC', type: 'pc', x: 90, y: 175, gateway: '10.120.1.1', interfaces: [{ name: 'eth0', ip: '10.120.1.10', cidr: 24 }] },
        'FW-HQ': { id: 'FW-HQ', name: '本社FW', type: 'firewall', x: 280, y: 175, ipsec: { tunnels: [{ id: 'vpn1', enabled: true, peerIp: '198.51.100.2', psk: 'CorpVpn2027!', localCidr: '10.120.1.0/24', remoteCidr: '10.120.2.0/24' }] }, interfaces: [{ name: 'eth0', ip: '10.120.1.1', cidr: 24 }, { name: 'eth1', ip: '198.51.100.1', cidr: 30 }] },
        'FW-BRANCH': { id: 'FW-BRANCH', name: '支社FW', type: 'firewall', x: 490, y: 175, ipsec: { tunnels: [{ id: 'vpn1', enabled: true, peerIp: '198.51.100.1', psk: 'BadKey', localCidr: '10.120.2.0/24', remoteCidr: '10.120.99.0/24' }] }, interfaces: [{ name: 'eth0', ip: '198.51.100.2', cidr: 30 }, { name: 'eth1', ip: '10.120.2.1', cidr: 24 }] },
        'SRV-VPN-BR': { id: 'SRV-VPN-BR', name: '支社SRV', type: 'server', x: 675, y: 175, gateway: '10.120.2.1', interfaces: [{ name: 'eth0', ip: '10.120.2.10', cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC-VPN-HQ', ifName: 'eth0' }, b: { deviceId: 'FW-HQ', ifName: 'eth0' } },
        { id: 'l2', a: { deviceId: 'FW-HQ', ifName: 'eth1' }, b: { deviceId: 'FW-BRANCH', ifName: 'eth0' } },
        { id: 'l3', a: { deviceId: 'FW-BRANCH', ifName: 'eth1' }, b: { deviceId: 'SRV-VPN-BR', ifName: 'eth0' } },
      ],
    },
    evaluate(sim) {
      const hqPsk = sim.getDevice('FW-HQ')?.ipsec?.tunnels?.[0]?.psk || '';
      const res = sim.tracePacket({ srcDeviceId: 'PC-VPN-HQ', dstIp: '10.120.2.10', protocol: 'ICMP' });
      const ok = Boolean(hqPsk.length >= 6 && res.vpnUsed && res.delivered);
      const checks = [{ id: 'vpn', required: true, label: 'IPsec VPNトンネル確立＆疎通（PSK設定維持）', ok, detail: ok ? 'OK' : !hqPsk || hqPsk.length < 6 ? '有効なPSKを維持してください' : res.stoppedReason }];
      return { passed: ok, checks, reviewComments: ok ? [{ severity: 'good', required: false, message: 'IPsec VPNトンネル疎通を確認しました。' }] : [{ severity: 'must_fix', required: true, message: checks[0].detail }] };
    },
  },

  // NE-13: STP（Task 19 ID通り）
  {
    id: 'NE-13', role: 'network-engineer', phase: 'work', priority: false,
    provisional: true, formalStatus: 'provisional_pending_gemini',
    title: 'NE-13：STPルートブリッジ設計とL2ループ防止（暫定仕様）',
    objectiveLocation: 'lab_room',
    techTags: ['STP', 'ルートブリッジ', 'L2ループ防止'],
    summary: '3台スイッチの冗長リングでコアスイッチ (SW-CORE) がルートブリッジになるようブリッジ優先度を設計します。',
    simplificationDisclosure: 'STPはブリッジ優先度最小選出と冗長ループリンクのブロッキングを論理モデルで再現しています。',
    defaultProbe: { srcDeviceId: 'PC-S1', dstIp: '10.130.1.20', protocol: 'ICMP', dstPort: null },
    demoSteps: [{ title: 'STP優先度設計', caption: 'SW-CORE のブリッジ優先度を全スイッチ最小 (4096) に設定します。', appId: 'network', subTab: 'config', selector: '[data-net-tab="config"]' }],
    guidedSteps: [{ id: 'g1', text: 'SW-CORE の STP Bridge Priority を 4096 に設定する。' }],
    hints: ['STPでは優先度の数値が小さいほどルートブリッジになります。SW-EDGE-B は 8192 です。'],
    initialTopology: {
      id: 'topo-ne13', name: 'NE-13 STP',
      devices: {
        'PC-S1': { id: 'PC-S1', name: 'PC-1', type: 'pc', x: 95, y: 255, interfaces: [{ name: 'eth0', ip: '10.130.1.10', cidr: 24 }] },
        'SW-CORE': { id: 'SW-CORE', name: 'SW-CORE', type: 'l2-switch', x: 380, y: 80, stp: { enabled: true, bridgePriority: 32768 }, interfaces: [{ name: 'gi0/1', accessVlan: 1 }, { name: 'gi0/2', accessVlan: 1 }] },
        'SW-EDGE-A': { id: 'SW-EDGE-A', name: 'SW-EDGE-A', type: 'l2-switch', x: 240, y: 240, stp: { enabled: true, bridgePriority: 32768 }, interfaces: [{ name: 'fa0/1', accessVlan: 1 }, { name: 'gi0/1', accessVlan: 1 }, { name: 'gi0/2', accessVlan: 1 }] },
        'SW-EDGE-B': { id: 'SW-EDGE-B', name: 'SW-EDGE-B', type: 'l2-switch', x: 520, y: 240, stp: { enabled: true, bridgePriority: 8192 }, interfaces: [{ name: 'fa0/1', accessVlan: 1 }, { name: 'gi0/1', accessVlan: 1 }, { name: 'gi0/2', accessVlan: 1 }] },
        'PC-S2': { id: 'PC-S2', name: 'PC-2', type: 'pc', x: 665, y: 255, interfaces: [{ name: 'eth0', ip: '10.130.1.20', cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC-S1', ifName: 'eth0' }, b: { deviceId: 'SW-EDGE-A', ifName: 'fa0/1' } },
        { id: 'l2', a: { deviceId: 'SW-CORE', ifName: 'gi0/1' }, b: { deviceId: 'SW-EDGE-A', ifName: 'gi0/1' } },
        { id: 'l3', a: { deviceId: 'SW-CORE', ifName: 'gi0/2' }, b: { deviceId: 'SW-EDGE-B', ifName: 'gi0/1' } },
        { id: 'l4', a: { deviceId: 'SW-EDGE-A', ifName: 'gi0/2' }, b: { deviceId: 'SW-EDGE-B', ifName: 'gi0/2' } },
        { id: 'l5', a: { deviceId: 'SW-EDGE-B', ifName: 'fa0/1' }, b: { deviceId: 'PC-S2', ifName: 'eth0' } },
      ],
    },
    evaluate(sim) {
      sim.recomputeControlPlane();
      const allStp = ['SW-CORE', 'SW-EDGE-A', 'SW-EDGE-B'].every(id => sim.getDevice(id)?.stp?.enabled);
      const link4 = sim.state.links.find(l => l.id === 'l4');
      const rootOk = allStp && sim.getDevice('SW-CORE')?.stp?.isRoot === true;
      const blkOk = link4?.up !== false && link4?.stpState === 'blocking';
      const ping = sim.tracePacket({ srcDeviceId: 'PC-S1', dstIp: '10.130.1.20', protocol: 'ICMP' });
      const checks = [
        { id: 'root', required: true, label: 'SW-CORE がルートブリッジ（全SW STP有効）', ok: rootOk, detail: rootOk ? 'SW-CORE' : sim.getDevice('SW-CORE')?.stp?.rootBridgeId || 'STP無効' },
        { id: 'blk', required: true, label: '物理接続を維持したままSTPでエッジ間ループ遮断', ok: blkOk, detail: blkOk ? 'blocking (物理UP)' : link4?.up === false ? 'ケーブル切断ではなくSTP優先度で遮断してください' : 'forwarding' },
        { id: 'ping', required: true, label: 'L2疎通', ok: ping.delivered, detail: ping.delivered ? 'OK' : ping.stoppedReason },
      ];
      return { passed: checks.every(c => c.ok), checks, reviewComments: checks.every(c => c.ok) ? [{ severity: 'good', required: false, message: 'STPルートブリッジ設計を確認しました。' }] : checks.filter(c => !c.ok).map(c => ({ severity: 'must_fix', required: true, message: c.detail })) };
    },
  },

  // NE-14: DMZ（Task 19 ID通り）
  {
    id: 'NE-14', role: 'network-engineer', phase: 'work', priority: false,
    provisional: true, formalStatus: 'provisional_pending_gemini',
    title: 'NE-14：DMZ公開Web構築と内部ネットワーク保護（暫定仕様）',
    objectiveLocation: 'server_room',
    techTags: ['DMZ', 'DNAT', 'FW ACL'],
    summary: '外部クライアントから公開IP (203.0.113.10:80) へのDNATとDMZ HTTP許可を有効化し、内部DB保護を維持します。',
    simplificationDisclosure: 'DNATとステートフルFWのゾーン分離を論理モデルで評価します。',
    defaultProbe: { srcDeviceId: 'EXT-PC', dstIp: '203.0.113.10', protocol: 'TCP', dstPort: 80 },
    demoSteps: [{ title: 'DMZ DNAT/ACL確認', caption: 'DMZ-FW で DNAT と DMZ HTTP 許可を有効化します。', appId: 'network', subTab: 'config', selector: '[data-net-tab="config"]' }],
    guidedSteps: [{ id: 'g1', text: 'DMZ-FW の DNAT-WEB と ALLOW-DMZ-HTTP を有効化し、内部DB遮断を維持する。' }],
    hints: ['DMZ-FW の DNAT と HTTP許可ルールが無効になっています。'],
    initialTopology: {
      id: 'topo-ne14', name: 'NE-14 DMZ構築',
      devices: {
        'EXT-PC': { id: 'EXT-PC', name: '外部顧客PC', type: 'pc', x: 95, y: 175, gateway: '203.0.113.10', interfaces: [{ name: 'eth0', ip: '203.0.113.100', cidr: 24 }] },
        'DMZ-FW': {
          id: 'DMZ-FW', name: 'DMZ FW', type: 'firewall', x: 380, y: 175,
          nat: { dnatRules: [{ id: 'DNAT-WEB', enabled: false, protocol: 'TCP', publicIp: '203.0.113.10', publicPort: 80, insideIp: '172.16.20.10', insidePort: 80 }] },
          acl: {
            mode: 'stateful', defaultAction: 'deny',
            rules: [
              { id: 'DENY-DB', direction: 'in', action: 'deny', protocol: 'TCP', srcCidr: 'any', dstCidr: '172.16.30.10/32', dstPort: 5432, enabled: true },
              { id: 'ALLOW-DMZ-HTTP', direction: 'in', action: 'permit', protocol: 'TCP', srcCidr: '203.0.113.0/24', dstCidr: '172.16.20.10/32', dstPort: 80, enabled: false },
            ],
          },
          interfaces: [{ name: 'eth0', ip: '203.0.113.10', cidr: 24, natRole: 'outside' }, { name: 'eth1', ip: '172.16.20.1', cidr: 24, natRole: 'dmz' }, { name: 'eth2', ip: '172.16.30.1', cidr: 24, natRole: 'inside' }],
        },
        'DMZ-WEB': { id: 'DMZ-WEB', name: 'DMZ Web', type: 'server', x: 660, y: 95, gateway: '172.16.20.1', listeningPorts: [{ protocol: 'TCP', port: 80 }], interfaces: [{ name: 'eth0', ip: '172.16.20.10', cidr: 24 }] },
        'INT-DB': { id: 'INT-DB', name: '内部DB', type: 'server', x: 660, y: 255, gateway: '172.16.30.1', listeningPorts: [{ protocol: 'TCP', port: 5432 }], interfaces: [{ name: 'eth0', ip: '172.16.30.10', cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'EXT-PC', ifName: 'eth0' }, b: { deviceId: 'DMZ-FW', ifName: 'eth0' } },
        { id: 'l2', a: { deviceId: 'DMZ-FW', ifName: 'eth1' }, b: { deviceId: 'DMZ-WEB', ifName: 'eth0' } },
        { id: 'l3', a: { deviceId: 'DMZ-FW', ifName: 'eth2' }, b: { deviceId: 'INT-DB', ifName: 'eth0' } },
      ],
    },
    evaluate(sim) {
      const fw = sim.getDevice('DMZ-FW');
      const web = sim.tracePacket({ srcDeviceId: 'EXT-PC', dstIp: '203.0.113.10', protocol: 'TCP', dstPort: 80 });
      const db = sim.tracePacket({ srcDeviceId: 'EXT-PC', dstIp: '172.16.30.10', protocol: 'TCP', dstPort: 5432 });
      const dnatOk = (web.natEvents || []).some(e => e.type === 'DNAT') && (web.natEvents || []).some(e => e.type === 'DNAT逆変換');
      const aclSafe = !hasOverPermissiveAcl(fw);
      const dbIntact = (sim.getDevice('INT-DB')?.listeningPorts || []).some(p => p.port === 5432);
      const checks = [
        { id: 'web', required: true, label: '外部 → DNAT/DMZ Web (TCP/80) 到達・復路逆変換', ok: web.delivered && dnatOk, detail: web.delivered && dnatOk ? 'OK' : web.stoppedReason || 'DNAT未実行' },
        { id: 'db', required: true, label: '外部 → 内部DB (TCP/5432) 遮断＆最小権限ACL維持', ok: !db.delivered && aclSafe && dbIntact, detail: !db.delivered && aclSafe && dbIntact ? '遮断OK' : !aclSafe ? '過剰許可ルールまたはdefault permitが検出されました' : 'DB露出' },
      ];
      return { passed: checks.every(c => c.ok), checks, reviewComments: checks.every(c => c.ok) ? [{ severity: 'good', required: false, message: 'DMZ公開と内部DB保護の両立を確認しました。' }] : checks.filter(c => !c.ok).map(c => ({ severity: 'must_fix', required: true, message: c.detail })) };
    },
  },

  // NE-15: 複合障害対応
  {
    id: 'NE-15', role: 'network-engineer', phase: 'work', priority: false,
    provisional: true, formalStatus: 'provisional_pending_gemini',
    title: 'NE-15：複合障害対応（DNS・リンク断・DNAT・ACL）（暫定仕様）',
    objectiveLocation: 'server_room',
    techTags: ['複合障害', 'DNS', 'L1リンク', 'DNAT', 'ACL'],
    summary: '外部顧客から `shop.example.jp` へ接続できない4重複合障害（DNSレコード誤り・DMZリンク断・DNAT無効・FW ACL遮断）を段階的に切り分けて復旧します。',
    simplificationDisclosure: 'L1〜L4およびDNS/DNAT/ACLを連動させた総合演習モデルです。',
    defaultProbe: { srcDeviceId: 'EXT-CLIENT', dstIp: '203.0.113.10', protocol: 'TCP', dstPort: 80 },
    demoSteps: [{ title: '複合障害の切り分け', caption: 'DNS → リンク → DNAT → FW ACL の順に1つずつ原因を切り分けます。', appId: 'network', subTab: 'topology', selector: '[data-net-trace-btn]' }],
    guidedSteps: [{ id: 'g1', text: 'EXT-DNS の shop.example.jp を 203.0.113.10 へ修正し、リンク l4 をUP、DMZ-FW の DNAT と HTTP許可ACLを有効化する。' }],
    hints: ['障害は4箇所: EXT-DNS(Aレコード)、リンクl4(DOWN)、DMZ-FW(DNAT無効)、DMZ-FW(ACL無効)。'],
    initialTopology: {
      id: 'topo-ne15', name: 'NE-15 複合障害対応',
      devices: {
        'EXT-CLIENT': { id: 'EXT-CLIENT', name: '外部顧客PC', type: 'pc', x: 85, y: 175, gateway: '203.0.113.10', dnsServer: '203.0.113.53', interfaces: [{ name: 'eth0', ip: '203.0.113.100', cidr: 24 }] },
        'SW-EXT': { id: 'SW-EXT', name: 'WAN SW', type: 'l2-switch', x: 240, y: 175, interfaces: [{ name: 'fa0/1', accessVlan: 1 }, { name: 'fa0/2', accessVlan: 1 }, { name: 'fa0/3', accessVlan: 1 }] },
        'EXT-DNS': { id: 'EXT-DNS', name: '公開DNS', type: 'server', x: 240, y: 55, gateway: '203.0.113.10', listeningPorts: [{ protocol: 'UDP', port: 53 }], dnsRecords: { 'shop.example.jp': '203.0.113.99' }, interfaces: [{ name: 'eth0', ip: '203.0.113.53', cidr: 24 }] },
        'DMZ-FW': {
          id: 'DMZ-FW', name: 'DMZ FW', type: 'firewall', x: 445, y: 175,
          nat: { dnatRules: [{ id: 'DNAT-SHOP', enabled: false, protocol: 'TCP', publicIp: '203.0.113.10', publicPort: 80, insideIp: '172.16.20.10', insidePort: 80 }] },
          acl: {
            mode: 'stateful', defaultAction: 'deny',
            rules: [
              { id: 'DENY-EXT-DB', direction: 'in', action: 'deny', protocol: 'TCP', srcCidr: 'any', dstCidr: '172.16.30.10/32', dstPort: 5432, enabled: true },
              { id: 'ALLOW-SHOP-HTTP', direction: 'in', action: 'permit', protocol: 'TCP', srcCidr: '203.0.113.0/24', dstCidr: '172.16.20.10/32', dstPort: 80, enabled: false },
            ],
          },
          interfaces: [{ name: 'eth0', ip: '203.0.113.10', cidr: 24, natRole: 'outside' }, { name: 'eth1', ip: '172.16.20.1', cidr: 24, natRole: 'dmz' }, { name: 'eth2', ip: '172.16.30.1', cidr: 24, natRole: 'inside' }],
        },
        'DMZ-SHOP': { id: 'DMZ-SHOP', name: 'DMZ Shop', type: 'server', x: 670, y: 95, gateway: '172.16.20.1', listeningPorts: [{ protocol: 'TCP', port: 80 }], interfaces: [{ name: 'eth0', ip: '172.16.20.10', cidr: 24 }] },
        'INT-DB': { id: 'INT-DB', name: '内部DB', type: 'server', x: 670, y: 255, gateway: '172.16.30.1', listeningPorts: [{ protocol: 'TCP', port: 5432 }], interfaces: [{ name: 'eth0', ip: '172.16.30.10', cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'EXT-CLIENT', ifName: 'eth0' }, b: { deviceId: 'SW-EXT', ifName: 'fa0/1' } },
        { id: 'l2', a: { deviceId: 'SW-EXT', ifName: 'fa0/2' }, b: { deviceId: 'EXT-DNS', ifName: 'eth0' } },
        { id: 'l3', a: { deviceId: 'SW-EXT', ifName: 'fa0/3' }, b: { deviceId: 'DMZ-FW', ifName: 'eth0' } },
        { id: 'l4', a: { deviceId: 'DMZ-FW', ifName: 'eth1' }, b: { deviceId: 'DMZ-SHOP', ifName: 'eth0' }, up: false },
        { id: 'l5', a: { deviceId: 'DMZ-FW', ifName: 'eth2' }, b: { deviceId: 'INT-DB', ifName: 'eth0' } },
      ],
    },
    evaluate(sim) {
      const fw = sim.getDevice('DMZ-FW');
      const dns = sim.resolveHostname('EXT-CLIENT', 'shop.example.jp');
      const web = dns.ok ? sim.tracePacket({ srcDeviceId: 'EXT-CLIENT', dstIp: dns.ip, protocol: 'TCP', dstPort: 80 }) : { delivered: false, stoppedReason: dns.error };
      const db = sim.tracePacket({ srcDeviceId: 'EXT-CLIENT', dstIp: '172.16.30.10', protocol: 'TCP', dstPort: 5432 });
      const dnatOk = (web.natEvents || []).some(e => e.type === 'DNAT');
      const aclSafe = !hasOverPermissiveAcl(fw);
      const dbIntact = (sim.getDevice('INT-DB')?.listeningPorts || []).some(p => p.port === 5432);
      const checks = [
        { id: 'dns', required: true, label: 'shop.example.jp DNS解決 (203.0.113.10)', ok: dns.ok && dns.ip === '203.0.113.10', detail: dns.ok ? dns.ip : dns.error },
        { id: 'web', required: true, label: 'DMZ Web (TCP/80) DNAT＋リンク＋ACL復旧', ok: web.delivered && dnatOk, detail: web.delivered && dnatOk ? 'OK' : web.stoppedReason || 'DNAT未実行' },
        { id: 'db', required: true, label: '内部DB遮断＆最小権限ACL維持', ok: !db.delivered && aclSafe && dbIntact, detail: !db.delivered && aclSafe && dbIntact ? '遮断OK' : !aclSafe ? '過剰許可ルールが検出されました' : '露出' },
      ];
      return { passed: checks.every(c => c.ok), checks, reviewComments: checks.every(c => c.ok) ? [{ severity: 'good', required: false, message: '4箇所の複合障害をすべて復旧し内部DB保護も維持できました。' }] : checks.filter(c => !c.ok).map(c => ({ severity: 'must_fix', required: true, message: c.detail })) };
    },
  },
];
