// Task 21: 職種間連携プロジェクト（PJ-01 / PJ-02 / PJ-03）のネットワーク担当部分
// ※ プログラマーおよびデータベースエンジニアの実装は含めず、Codexの pack.projects 成果物契約に準拠する。

export const PROJECT_NETWORK_SPECS = [
  {
    projectId: 'PJ-01',
    id: 'PJ-01-NET',
    role: 'network-engineer',
    phase: 'work',
    provisional: true,
    formalStatus: 'provisional_pending_gemini',
    title: 'PJ-01（ネットワーク担当）：商品販売管理システム 公開・内部疎通基盤',
    objectiveLocation: 'server_room',
    techTags: ['PJ-01', 'DNS', 'DMZ', 'ACL', '職種間連携'],
    summary:
      '商品販売管理システムのWeb API (`sales-api.pj01.local`, TCP/443) を公開しつつ、App→DB (TCP/5432) のみ内部許可し外部/クライアントからDB直結を遮断します。',
    simplificationDisclosure: 'プログラマーのAPI実装およびDBスキーマは他職種成果物として扱い、本業務ではネットワーク構成・DNS・ACLのみを検証します。',
    defaultProbe: { srcDeviceId: 'PJ01-CLIENT', dstIp: '10.201.20.10', protocol: 'TCP', dstPort: 443 },
    codexDeliverable: {
      id: 'pj01-network-topology',
      taskId: 'PJ-01-NET',
      role: 'network-engineer',
      title: '商品販売管理システム ネットワーク構成・ACL仕様',
      data: JSON.stringify({
        projectId: 'PJ-01',
        dns: { 'sales-api.pj01.local': '10.201.20.10' },
        allowedFlows: ['client->web:443', 'web->db:5432'],
        blockedFlows: ['client->db:5432'],
      }),
    },
    initialTopology: {
      id: 'topo-pj01', name: 'PJ-01 商品販売管理システム ネットワーク',
      devices: {
        'PJ01-CLIENT': { id: 'PJ01-CLIENT', name: '店舗端末', type: 'pc', x: 90, y: 175, gateway: '10.201.10.1', dnsServer: '10.201.10.53', interfaces: [{ name: 'eth0', ip: '10.201.10.10', cidr: 24 }] },
        'PJ01-SW': { id: 'PJ01-SW', name: '店舗SW', type: 'l2-switch', x: 235, y: 175, interfaces: [{ name: 'fa0/1', accessVlan: 1 }, { name: 'fa0/2', accessVlan: 1 }, { name: 'fa0/3', accessVlan: 1 }] },
        'PJ01-DNS': { id: 'PJ01-DNS', name: 'PJ01 DNS', type: 'server', x: 235, y: 55, gateway: '10.201.10.1', listeningPorts: [{ protocol: 'UDP', port: 53 }], dnsRecords: {}, interfaces: [{ name: 'eth0', ip: '10.201.10.53', cidr: 24 }] },
        'PJ01-FW': {
          id: 'PJ01-FW', name: 'PJ01 境界FW', type: 'firewall', x: 430, y: 175,
          acl: {
            mode: 'stateful', defaultAction: 'deny',
            rules: [
              { id: 'PJ01-DENY-CLIENT-DB', direction: 'in', action: 'deny', protocol: 'TCP', srcCidr: '10.201.10.0/24', dstCidr: '10.201.30.10/32', dstPort: 5432, enabled: true },
              { id: 'PJ01-ALLOW-API', direction: 'in', action: 'permit', protocol: 'TCP', srcCidr: '10.201.10.0/24', dstCidr: '10.201.20.10/32', dstPort: 443, enabled: false },
              { id: 'PJ01-ALLOW-WEB-DB', direction: 'in', action: 'permit', protocol: 'TCP', srcCidr: '10.201.20.10/32', dstCidr: '10.201.30.10/32', dstPort: 5432, enabled: true },
            ],
          },
          interfaces: [{ name: 'eth0', ip: '10.201.10.1', cidr: 24 }, { name: 'eth1', ip: '10.201.20.1', cidr: 24 }, { name: 'eth2', ip: '10.201.30.1', cidr: 24 }],
        },
        'PJ01-WEB': { id: 'PJ01-WEB', name: '販売APIサーバー', type: 'server', x: 660, y: 95, gateway: '10.201.20.1', listeningPorts: [{ protocol: 'TCP', port: 443 }], interfaces: [{ name: 'eth0', ip: '10.201.20.10', cidr: 24 }] },
        'PJ01-DB': { id: 'PJ01-DB', name: '販売DBサーバー', type: 'server', x: 660, y: 255, gateway: '10.201.30.1', listeningPorts: [{ protocol: 'TCP', port: 5432 }], interfaces: [{ name: 'eth0', ip: '10.201.30.10', cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PJ01-CLIENT', ifName: 'eth0' }, b: { deviceId: 'PJ01-SW', ifName: 'fa0/1' } },
        { id: 'l2', a: { deviceId: 'PJ01-SW', ifName: 'fa0/2' }, b: { deviceId: 'PJ01-DNS', ifName: 'eth0' } },
        { id: 'l3', a: { deviceId: 'PJ01-SW', ifName: 'fa0/3' }, b: { deviceId: 'PJ01-FW', ifName: 'eth0' } },
        { id: 'l4', a: { deviceId: 'PJ01-FW', ifName: 'eth1' }, b: { deviceId: 'PJ01-WEB', ifName: 'eth0' } },
        { id: 'l5', a: { deviceId: 'PJ01-FW', ifName: 'eth2' }, b: { deviceId: 'PJ01-DB', ifName: 'eth0' } },
      ],
    },
    evaluate(sim) {
      const dns = sim.resolveHostname('PJ01-CLIENT', 'sales-api.pj01.local');
      const api = dns.ok ? sim.tracePacket({ srcDeviceId: 'PJ01-CLIENT', dstIp: dns.ip, protocol: 'TCP', dstPort: 443 }) : { delivered: false, stoppedReason: dns.error };
      const webDb = sim.tracePacket({ srcDeviceId: 'PJ01-WEB', dstIp: '10.201.30.10', protocol: 'TCP', dstPort: 5432 });
      const clientDb = sim.tracePacket({ srcDeviceId: 'PJ01-CLIENT', dstIp: '10.201.30.10', protocol: 'TCP', dstPort: 5432 });
      const checks = [
        { id: 'dns', required: true, label: 'sales-api.pj01.local DNS解決', ok: dns.ok && dns.ip === '10.201.20.10', detail: dns.ok ? dns.ip : dns.error },
        { id: 'api', required: true, label: '店舗端末 → 販売API (TCP/443)', ok: api.delivered, detail: api.delivered ? 'OK' : api.stoppedReason },
        { id: 'web-db', required: true, label: '販売API → 販売DB (TCP/5432)', ok: webDb.delivered, detail: webDb.delivered ? 'OK' : webDb.stoppedReason },
        { id: 'client-db', required: true, label: '店舗端末 → 販売DB 直結遮断', ok: !clientDb.delivered, detail: !clientDb.delivered ? '遮断OK' : '遮断漏れ' },
      ];
      return { passed: checks.every(c => c.ok), checks, reviewComments: checks.every(c => c.ok) ? [{ severity: 'good', required: false, message: 'PJ-01 ネットワーク基盤の引き渡し条件を満たしました。' }] : checks.filter(c => !c.ok).map(c => ({ severity: 'must_fix', required: true, message: c.detail })) };
    },
  },

  {
    projectId: 'PJ-02',
    id: 'PJ-02-NET',
    role: 'network-engineer',
    phase: 'work',
    provisional: true,
    formalStatus: 'provisional_pending_gemini',
    title: 'PJ-02（ネットワーク担当）：社内業務管理システム 部門VLAN・ACL連携',
    objectiveLocation: 'lab_room',
    techTags: ['PJ-02', 'VLAN', 'ACL', '社内DNS'],
    summary: '社内業務管理システム (`ops.pj02.internal`, TCP/8080) への社内業務VLAN10からの疎通とゲストVLAN99の遮断を実現します。',
    simplificationDisclosure: '業務ロジックは他職種担当とし、VLAN/DNS/ACLのみ評価します。',
    defaultProbe: { srcDeviceId: 'PJ02-STAFF', dstIp: '10.202.20.10', protocol: 'TCP', dstPort: 8080 },
    codexDeliverable: {
      id: 'pj02-network-policy',
      taskId: 'PJ-02-NET',
      role: 'network-engineer',
      title: '社内業務管理システム ネットワーク接続要件',
      data: JSON.stringify({ projectId: 'PJ-02', dns: { 'ops.pj02.internal': '10.202.20.10' }, allowedVlans: [10], blockedVlans: [99] }),
    },
    initialTopology: {
      id: 'topo-pj02', name: 'PJ-02 社内業務管理システム ネットワーク',
      devices: {
        'PJ02-STAFF': { id: 'PJ02-STAFF', name: '社員PC(VLAN10)', type: 'pc', x: 90, y: 100, gateway: '10.202.10.1', dnsServer: '10.202.20.53', interfaces: [{ name: 'eth0', ip: '10.202.10.10', cidr: 24 }] },
        'PJ02-GUEST': { id: 'PJ02-GUEST', name: 'ゲストPC(VLAN99)', type: 'pc', x: 90, y: 250, gateway: '10.202.99.1', interfaces: [{ name: 'eth0', ip: '10.202.99.10', cidr: 24 }] },
        'PJ02-FW': {
          id: 'PJ02-FW', name: '社内FW', type: 'firewall', x: 380, y: 175,
          acl: {
            mode: 'stateful', defaultAction: 'deny',
            rules: [
              { id: 'DENY-GUEST', direction: 'in', action: 'deny', protocol: 'any', srcCidr: '10.202.99.0/24', dstCidr: '10.202.20.0/24', enabled: true },
              { id: 'ALLOW-STAFF-OPS', direction: 'in', action: 'permit', protocol: 'TCP', srcCidr: '10.202.10.0/24', dstCidr: '10.202.20.10/32', dstPort: 8080, enabled: false },
              { id: 'ALLOW-STAFF-DNS', direction: 'in', action: 'permit', protocol: 'UDP', srcCidr: '10.202.10.0/24', dstCidr: '10.202.20.53/32', dstPort: 53, enabled: true },
            ],
          },
          interfaces: [{ name: 'eth0', ip: '10.202.10.1', cidr: 24 }, { name: 'eth1', ip: '10.202.99.1', cidr: 24 }, { name: 'eth2', ip: '10.202.20.1', cidr: 24 }],
        },
        'PJ02-SW': { id: 'PJ02-SW', name: 'SRV SW', type: 'l2-switch', x: 525, y: 175, interfaces: [{ name: 'fa0/1', accessVlan: 1 }, { name: 'fa0/2', accessVlan: 1 }, { name: 'fa0/3', accessVlan: 1 }] },
        'PJ02-OPS': { id: 'PJ02-OPS', name: '業務管理SRV', type: 'server', x: 670, y: 105, gateway: '10.202.20.1', listeningPorts: [{ protocol: 'TCP', port: 8080 }], interfaces: [{ name: 'eth0', ip: '10.202.20.10', cidr: 24 }] },
        'PJ02-DNS': { id: 'PJ02-DNS', name: '社内DNS', type: 'server', x: 670, y: 245, gateway: '10.202.20.1', listeningPorts: [{ protocol: 'UDP', port: 53 }], dnsRecords: { 'ops.pj02.internal': '10.202.20.10' }, interfaces: [{ name: 'eth0', ip: '10.202.20.53', cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PJ02-STAFF', ifName: 'eth0' }, b: { deviceId: 'PJ02-FW', ifName: 'eth0' } },
        { id: 'l2', a: { deviceId: 'PJ02-GUEST', ifName: 'eth0' }, b: { deviceId: 'PJ02-FW', ifName: 'eth1' } },
        { id: 'l3', a: { deviceId: 'PJ02-FW', ifName: 'eth2' }, b: { deviceId: 'PJ02-SW', ifName: 'fa0/1' } },
        { id: 'l4', a: { deviceId: 'PJ02-SW', ifName: 'fa0/2' }, b: { deviceId: 'PJ02-OPS', ifName: 'eth0' } },
        { id: 'l5', a: { deviceId: 'PJ02-SW', ifName: 'fa0/3' }, b: { deviceId: 'PJ02-DNS', ifName: 'eth0' } },
      ],
    },
    evaluate(sim) {
      const dns = sim.resolveHostname('PJ02-STAFF', 'ops.pj02.internal');
      const staff = dns.ok ? sim.tracePacket({ srcDeviceId: 'PJ02-STAFF', dstIp: dns.ip, protocol: 'TCP', dstPort: 8080 }) : { delivered: false, stoppedReason: dns.error };
      const guest = sim.tracePacket({ srcDeviceId: 'PJ02-GUEST', dstIp: '10.202.20.10', protocol: 'TCP', dstPort: 8080 });
      const checks = [
        { id: 'staff', required: true, label: '社員PC → ops.pj02.internal (TCP/8080)', ok: staff.delivered, detail: staff.delivered ? 'OK' : staff.stoppedReason },
        { id: 'guest', required: true, label: 'ゲストPC → 業務管理SRV 遮断', ok: !guest.delivered, detail: !guest.delivered ? '遮断OK' : '遮断漏れ' },
      ];
      return { passed: checks.every(c => c.ok), checks, reviewComments: checks.every(c => c.ok) ? [{ severity: 'good', required: false, message: 'PJ-02 ネットワーク接続要件を満たしました。' }] : checks.filter(c => !c.ok).map(c => ({ severity: 'must_fix', required: true, message: c.detail })) };
    },
  },

  {
    projectId: 'PJ-03',
    id: 'PJ-03-NET',
    role: 'network-engineer',
    phase: 'work',
    provisional: true,
    formalStatus: 'provisional_pending_gemini',
    title: 'PJ-03（ネットワーク担当）：顧客管理システム 拠点間VPN＋最小権限DB接続',
    objectiveLocation: 'server_room',
    techTags: ['PJ-03', 'IPsec VPN', 'CRM', 'ACL'],
    summary: '支社から顧客管理システム (CRM App TCP/443) へのIPsec VPN接続を復旧し、顧客DBへの直接アクセス遮断を維持します。',
    simplificationDisclosure: 'CRMアプリ・顧客DB自体は他職種担当とし、拠点間VPNとポート制御のみ評価します。',
    defaultProbe: { srcDeviceId: 'PJ03-BR-PC', dstIp: '10.203.20.10', protocol: 'TCP', dstPort: 443 },
    codexDeliverable: {
      id: 'pj03-vpn-security',
      taskId: 'PJ-03-NET',
      role: 'network-engineer',
      title: '顧客管理システム 拠点間VPN・ACL成果物',
      data: JSON.stringify({ projectId: 'PJ-03', vpn: 'ipsec-site-to-site', crmPort: 443, directDbBlocked: true }),
    },
    initialTopology: {
      id: 'topo-pj03', name: 'PJ-03 顧客管理システム VPNネットワーク',
      devices: {
        'PJ03-BR-PC': { id: 'PJ03-BR-PC', name: '支社営業PC', type: 'pc', x: 85, y: 175, gateway: '10.203.10.1', interfaces: [{ name: 'eth0', ip: '10.203.10.10', cidr: 24 }] },
        'PJ03-FW-BR': { id: 'PJ03-FW-BR', name: '支社FW', type: 'firewall', x: 265, y: 175, ipsec: { tunnels: [{ id: 'crm-vpn', enabled: true, peerIp: '198.51.100.10', psk: 'WrongCRMKey', localCidr: '10.203.10.0/24', remoteCidr: '10.203.20.0/24' }] }, interfaces: [{ name: 'eth0', ip: '10.203.10.1', cidr: 24 }, { name: 'eth1', ip: '198.51.100.11', cidr: 30 }] },
        'PJ03-FW-HQ': {
          id: 'PJ03-FW-HQ', name: '本社CRM FW', type: 'firewall', x: 475, y: 175,
          ipsec: { tunnels: [{ id: 'crm-vpn', enabled: true, peerIp: '198.51.100.11', psk: 'CrmSecret2027!', localCidr: '10.203.20.0/24', remoteCidr: '10.203.10.0/24' }] },
          acl: {
            mode: 'stateful', defaultAction: 'deny',
            rules: [
              { id: 'ALLOW-CRM-443', direction: 'in', action: 'permit', protocol: 'TCP', srcCidr: '10.203.10.0/24', dstCidr: '10.203.20.10/32', dstPort: 443, enabled: true },
              { id: 'DENY-CRM-DB', direction: 'in', action: 'deny', protocol: 'TCP', srcCidr: '10.203.10.0/24', dstCidr: '10.203.20.10/32', dstPort: 5432, enabled: true },
            ],
          },
          interfaces: [{ name: 'eth0', ip: '198.51.100.10', cidr: 30 }, { name: 'eth1', ip: '10.203.20.1', cidr: 24 }],
        },
        'PJ03-CRM': { id: 'PJ03-CRM', name: 'CRMサーバー', type: 'server', x: 675, y: 175, gateway: '10.203.20.1', listeningPorts: [{ protocol: 'TCP', port: 443 }, { protocol: 'TCP', port: 5432 }], interfaces: [{ name: 'eth0', ip: '10.203.20.10', cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PJ03-BR-PC', ifName: 'eth0' }, b: { deviceId: 'PJ03-FW-BR', ifName: 'eth0' } },
        { id: 'l2', a: { deviceId: 'PJ03-FW-BR', ifName: 'eth1' }, b: { deviceId: 'PJ03-FW-HQ', ifName: 'eth0' } },
        { id: 'l3', a: { deviceId: 'PJ03-FW-HQ', ifName: 'eth1' }, b: { deviceId: 'PJ03-CRM', ifName: 'eth0' } },
      ],
    },
    evaluate(sim) {
      const crm = sim.tracePacket({ srcDeviceId: 'PJ03-BR-PC', dstIp: '10.203.20.10', protocol: 'TCP', dstPort: 443 });
      const db = sim.tracePacket({ srcDeviceId: 'PJ03-BR-PC', dstIp: '10.203.20.10', protocol: 'TCP', dstPort: 5432 });
      const checks = [
        { id: 'crm-vpn', required: true, label: 'VPN経由でのCRM (TCP/443) 疎通', ok: Boolean(crm.vpnUsed && crm.delivered), detail: crm.delivered ? 'VPN+HTTPS OK' : crm.stoppedReason },
        { id: 'crm-db', required: true, label: '顧客DB直結 (TCP/5432) 遮断維持', ok: !db.delivered, detail: !db.delivered ? '遮断OK' : '遮断漏れ' },
      ];
      return { passed: checks.every(c => c.ok), checks, reviewComments: checks.every(c => c.ok) ? [{ severity: 'good', required: false, message: 'PJ-03 拠点間VPNおよびDB保護要件を満たしました。' }] : checks.filter(c => !c.ok).map(c => ({ severity: 'must_fix', required: true, message: c.detail })) };
    },
  },
];
