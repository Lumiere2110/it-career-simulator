// Task 20: 共通研修（CT-05 ネットワーク基礎 / CT-07 セキュリティ基礎）
export const COMMON_NETWORK_TRAININGS = [
  {
    id: 'CT-05',
    role: null,
    phase: 'common',
    priority: true,
    provisional: true,
    formalStatus: 'provisional_pending_gemini',
    title: 'CT-05：ネットワーク基礎（IP・MAC・スイッチ・ルーター・DNS・障害切り分け）',
    objectiveLocation: 'training_room',
    techTags: ['IPv4', 'サブネット', 'MACアドレス', 'スイッチ', 'ルーター', 'DNS'],
    summary:
      '研修PCから `portal.train.local` へ接続できない障害を、MAC学習・ARP・ゲートウェイ・DNSの各段階を観察しながら解決します。',
    simplificationDisclosure: 'Ethernetフレーム・ARP・LPMルーティング・DNSを教育用論理モデルで可視化しています。',
    defaultProbe: { srcDeviceId: 'PC-TRAIN', dstIp: '192.168.2.10', protocol: 'TCP', dstPort: 80 },
    demoSteps: [
      { title: 'パケット経路の観察', caption: '研修PCから192.168.2.10へテスト送信し、ゲートウェイ未設定による停止を確認します。', appId: 'network', subTab: 'topology', selector: '[data-net-trace-btn]' },
      { title: 'ゲートウェイとDNSの確認', caption: 'PC-TRAIN のゲートウェイを 192.168.1.1、DNSを 192.168.1.53 に設定します。', appId: 'network', subTab: 'config', selector: '[data-net-tab="config"]' },
    ],
    guidedSteps: [
      { id: 'g1', text: 'PC-TRAIN のデフォルトゲートウェイを 192.168.1.1 に設定する。' },
      { id: 'g2', text: 'PC-TRAIN の DNSサーバーを 192.168.1.53 に設定し、`portal.train.local` への解決とHTTP疎通を確認する。' },
    ],
    hints: [
      'ルーター RTR-TR の研修LAN側IPは 192.168.1.1、DNSサーバーは 192.168.1.53 です。',
      'PC-TRAIN のゲートウェイとDNSサーバーを設定して適用してください。',
    ],
    initialTopology: {
      id: 'topo-ct05',
      name: 'CT-05 ネットワーク基礎研修',
      devices: {
        'PC-TRAIN': { id: 'PC-TRAIN', name: '研修PC', type: 'pc', x: 95, y: 175, gateway: '', dnsServer: '', interfaces: [{ name: 'eth0', ip: '192.168.1.10', cidr: 24 }] },
        'SW-TR': { id: 'SW-TR', name: '研修L2スイッチ', type: 'l2-switch', x: 265, y: 175, interfaces: [{ name: 'fa0/1', accessVlan: 1 }, { name: 'fa0/2', accessVlan: 1 }, { name: 'fa0/3', accessVlan: 1 }] },
        'DNS-TR': { id: 'DNS-TR', name: '研修DNS (192.168.1.53)', type: 'server', x: 265, y: 55, gateway: '192.168.1.1', listeningPorts: [{ protocol: 'UDP', port: 53 }], dnsRecords: { 'portal.train.local': '192.168.2.10' }, interfaces: [{ name: 'eth0', ip: '192.168.1.53', cidr: 24 }] },
        'RTR-TR': { id: 'RTR-TR', name: '研修ルーター', type: 'router', x: 465, y: 175, interfaces: [{ name: 'gi0/0', ip: '192.168.1.1', cidr: 24 }, { name: 'gi0/1', ip: '192.168.2.1', cidr: 24 }] },
        'WEB-TR': { id: 'WEB-TR', name: '研修Web (192.168.2.10)', type: 'server', x: 660, y: 175, gateway: '192.168.2.1', listeningPorts: [{ protocol: 'TCP', port: 80 }], webTitle: '研修ポータル', webBody: 'CT-05 ネットワーク基礎：DNS解決とルーター越えHTTP疎通に成功しました。', interfaces: [{ name: 'eth0', ip: '192.168.2.10', cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC-TRAIN', ifName: 'eth0' }, b: { deviceId: 'SW-TR', ifName: 'fa0/1' } },
        { id: 'l2', a: { deviceId: 'SW-TR', ifName: 'fa0/2' }, b: { deviceId: 'DNS-TR', ifName: 'eth0' } },
        { id: 'l3', a: { deviceId: 'SW-TR', ifName: 'fa0/3' }, b: { deviceId: 'RTR-TR', ifName: 'gi0/0' } },
        { id: 'l4', a: { deviceId: 'RTR-TR', ifName: 'gi0/1' }, b: { deviceId: 'WEB-TR', ifName: 'eth0' } },
      ],
    },
    evaluate(sim) {
      const dns = sim.resolveHostname('PC-TRAIN', 'portal.train.local');
      const http = dns.ok ? sim.tracePacket({ srcDeviceId: 'PC-TRAIN', dstIp: dns.ip, protocol: 'TCP', dstPort: 80 }) : { delivered: false, stoppedReason: dns.error };
      const macLearned = (sim.getDevice('SW-TR')?.macTable?.length || 0) >= 2;
      const checks = [
        { id: 'dns', required: true, label: 'portal.train.local のDNS解決 (192.168.2.10)', ok: dns.ok && dns.ip === '192.168.2.10', detail: dns.ok ? dns.ip : dns.error },
        { id: 'http', required: true, label: 'ルーター経由でのHTTP(TCP/80)疎通', ok: http.delivered, detail: http.delivered ? 'OK' : http.stoppedReason },
        { id: 'mac', required: true, label: 'スイッチでのMAC学習確認', ok: macLearned, detail: macLearned ? '学習済' : '未学習' },
      ];
      return { passed: checks.every(c => c.ok), checks, reviewComments: checks.every(c => c.ok) ? [{ severity: 'good', required: false, message: 'IP・MAC・ルーター・DNSの基本動作を実操作で確認できました。' }] : checks.filter(c => !c.ok).map(c => ({ severity: 'must_fix', required: true, message: c.detail })) };
    },
  },

  {
    id: 'CT-07',
    role: null,
    phase: 'common',
    priority: true,
    provisional: true,
    formalStatus: 'provisional_pending_gemini',
    title: 'CT-07：セキュリティ基礎（不要ポート遮断と最小権限ACL）',
    objectiveLocation: 'training_room',
    techTags: ['セキュリティ', 'FW', '最小権限', '不要ポート遮断'],
    summary:
      '暗号化されないTelnet(TCP/23)とDB直接接続(TCP/5432)が許可されてしまっているファイアウォール設定を是正し、HTTPS(TCP/443)のみ安全に許可します。',
    simplificationDisclosure: 'ステートフルFWのルール順序・最小権限チェックを論理評価します。',
    defaultProbe: { srcDeviceId: 'PC-SEC', dstIp: '10.77.2.10', protocol: 'TCP', dstPort: 443 },
    demoSteps: [{ title: '危険ルールの確認', caption: 'SEC-FW で危険な Telnet(23) と DB(5432) の許可ルールを無効化し、HTTPS(443)のみ残します。', appId: 'network', subTab: 'config', selector: '[data-net-tab="config"]' }],
    guidedSteps: [{ id: 'g1', text: 'SEC-FW の ALLOW-TELNET-23 と ALLOW-DB-5432 を無効化し、HTTPS(443)のみ許可されることを確認する。' }],
    hints: ['SEC-FW で Telnet(23) と DB(5432) の許可ルールを無効化してください。'],
    initialTopology: {
      id: 'topo-ct07',
      name: 'CT-07 セキュリティ基礎研修',
      devices: {
        'PC-SEC': { id: 'PC-SEC', name: '研修PC', type: 'pc', x: 100, y: 175, gateway: '10.77.1.1', interfaces: [{ name: 'eth0', ip: '10.77.1.10', cidr: 24 }] },
        'SEC-FW': {
          id: 'SEC-FW', name: '研修FW (SEC-FW)', type: 'firewall', x: 380, y: 175,
          acl: {
            mode: 'stateful', defaultAction: 'deny',
            rules: [
              { id: 'ALLOW-HTTPS-443', direction: 'in', action: 'permit', protocol: 'TCP', srcCidr: '10.77.1.0/24', dstCidr: '10.77.2.10/32', dstPort: 443, enabled: true, description: '暗号化Web (HTTPS)' },
              { id: 'ALLOW-TELNET-23', direction: 'in', action: 'permit', protocol: 'TCP', srcCidr: '10.77.1.0/24', dstCidr: '10.77.2.10/32', dstPort: 23, enabled: true, description: '危険: 平文Telnet' },
              { id: 'ALLOW-DB-5432', direction: 'in', action: 'permit', protocol: 'TCP', srcCidr: '10.77.1.0/24', dstCidr: '10.77.2.10/32', dstPort: 5432, enabled: true, description: '危険: DB直接公開' },
            ],
          },
          interfaces: [{ name: 'eth0', ip: '10.77.1.1', cidr: 24 }, { name: 'eth1', ip: '10.77.2.1', cidr: 24 }],
        },
        'APP-SEC': {
          id: 'APP-SEC', name: '業務サーバー', type: 'server', x: 660, y: 175, gateway: '10.77.2.1',
          listeningPorts: [{ protocol: 'TCP', port: 443 }, { protocol: 'TCP', port: 23 }, { protocol: 'TCP', port: 5432 }],
          interfaces: [{ name: 'eth0', ip: '10.77.2.10', cidr: 24 }],
        },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC-SEC', ifName: 'eth0' }, b: { deviceId: 'SEC-FW', ifName: 'eth0' } },
        { id: 'l2', a: { deviceId: 'SEC-FW', ifName: 'eth1' }, b: { deviceId: 'APP-SEC', ifName: 'eth0' } },
      ],
    },
    evaluate(sim) {
      const https = sim.tracePacket({ srcDeviceId: 'PC-SEC', dstIp: '10.77.2.10', protocol: 'TCP', dstPort: 443 });
      const telnet = sim.tracePacket({ srcDeviceId: 'PC-SEC', dstIp: '10.77.2.10', protocol: 'TCP', dstPort: 23 });
      const db = sim.tracePacket({ srcDeviceId: 'PC-SEC', dstIp: '10.77.2.10', protocol: 'TCP', dstPort: 5432 });
      const checks = [
        { id: 'https', required: true, label: 'HTTPS (TCP/443) 許可維持', ok: https.delivered, detail: https.delivered ? 'OK' : https.stoppedReason },
        { id: 'telnet', required: true, label: '平文 Telnet (TCP/23) 遮断', ok: !telnet.delivered, detail: !telnet.delivered ? '遮断OK' : 'Telnetが開放されたままです' },
        { id: 'db', required: true, label: 'DB直結 (TCP/5432) 遮断', ok: !db.delivered, detail: !db.delivered ? '遮断OK' : 'DBポートが開放されたままです' },
      ];
      return { passed: checks.every(c => c.ok), checks, reviewComments: checks.every(c => c.ok) ? [{ severity: 'good', required: false, message: '不要ポートを遮断し最小権限ルールへ是正できました。' }] : checks.filter(c => !c.ok).map(c => ({ severity: 'must_fix', required: true, message: c.detail })) };
    },
  },
];
