import test from 'node:test';
import assert from 'node:assert/strict';

import {
  EDUCATIONAL_MODEL_LIMITATIONS,
  diffNetworkConfig,
  restoreNetworkState,
  serializeNetworkState,
} from '../../src/network/model.mjs';
import { NetworkSimulator } from '../../src/network/simulator.mjs';
import { ALL_NE_JOBS } from '../../src/network/jobs/index.mjs';

const findJob = id => {
  const j = ALL_NE_JOBS.find(x => x.id === id);
  assert.ok(j, `Missing NE job ${id}`);
  return j;
};

// 全15業務の正規解決手順
const PRIMARY_SOLVES = {
  'NE-01': sim => {
    sim.state.ipLedger[0].cidr = '192.168.10.0/26';
    sim.state.ipLedger[0].gateway = '192.168.10.1';
    sim.state.ipLedger[1].cidr = '192.168.10.64/27';
    sim.state.ipLedger[1].gateway = '192.168.10.65';
    sim.state.ipLedger[2].cidr = '192.168.10.96/28';
    sim.state.ipLedger[2].gateway = '192.168.10.97';
    sim.updateInterface('RTR-CORE', 'gi0/0', { ip: '192.168.10.1', cidr: 26 });
    sim.updateInterface('RTR-CORE', 'gi0/1', { ip: '192.168.10.65', cidr: 27 });
    sim.updateInterface('RTR-CORE', 'gi0/2', { ip: '192.168.10.97', cidr: 28 });
    sim.updateInterface('PC-SALES', 'eth0', { ip: '192.168.10.10', cidr: 26 });
    sim.updateDevice('PC-SALES', { gateway: '192.168.10.1' });
    sim.updateInterface('PC-DEV', 'eth0', { ip: '192.168.10.70', cidr: 27 });
    sim.updateDevice('PC-DEV', { gateway: '192.168.10.65' });
    sim.updateInterface('PC-ADMIN', 'eth0', { ip: '192.168.10.100', cidr: 28 });
    sim.updateDevice('PC-ADMIN', { gateway: '192.168.10.97' });
  },
  'NE-02': sim => sim.updateDevice('PC-OPS', { gateway: '10.20.1.1' }),
  'NE-03': sim => {
    sim.getDevice('SRV-DHCP').dhcpServer.enabled = true;
    sim.getDevice('SRV-DHCP').dhcpServer.gateway = '10.30.1.1';
    sim.recomputeControlPlane();
  },
  'NE-04': sim => {
    sim.updateInterface('SW-B', 'gi0/1', { allowedVlans: [10, 20] });
    sim.updateInterface('SW-B', 'fa0/1', { accessVlan: 10 });
  },
  'NE-05': sim => {
    sim.getInterface('RTR-ROAS', 'gi0/0').subInterfaces[1].up = true;
    sim.recomputeControlPlane();
  },
  'NE-06': sim => { sim.getDevice('RTR-NAT').nat.snatEnabled = true; },
  'NE-07': sim => {
    sim.updateDevice('PC-DNS', { dnsServer: '10.70.1.53' });
    sim.getDevice('SRV-DNS').dnsRecords['portal.corp.local'] = '10.70.1.80';
  },
  'NE-08': sim => {
    sim.getDevice('RTR-HQ').staticRoutes.push({ destCidr: '10.80.2.0/24', nextHop: '10.80.99.2' });
    sim.getDevice('RTR-BR').staticRoutes.push({ destCidr: '10.80.1.0/24', nextHop: '10.80.99.1' });
  },
  'NE-09': sim => {
    for (const id of ['EDGE-FW-01', 'RTR-INTERNAL']) {
      for (const r of sim.getDevice(id).acl.rules) r.enabled = true;
    }
  },
  'NE-10': sim => {
    sim.getDevice('R3').ospf.area = 0;
    sim.recomputeControlPlane();
  },
  'NE-11': sim => {
    sim.getInterface('GW-A', 'gi0/0').vrrp.priority = 150;
    sim.getInterface('GW-B', 'gi0/0').vrrp.virtualIp = '10.110.1.254';
    sim.recomputeControlPlane();
  },
  'NE-12': sim => {
    const t = sim.getDevice('FW-BRANCH').ipsec.tunnels[0];
    t.psk = 'CorpVpn2027!';
    t.remoteCidr = '10.120.1.0/24';
  },
  'NE-13': sim => {
    sim.getDevice('SW-CORE').stp.bridgePriority = 4096;
    sim.recomputeControlPlane();
  },
  'NE-14': sim => {
    const fw = sim.getDevice('DMZ-FW');
    fw.nat.dnatRules[0].enabled = true;
    fw.acl.rules.find(r => r.id === 'ALLOW-DMZ-HTTP').enabled = true;
  },
  'NE-15': sim => {
    sim.getDevice('EXT-DNS').dnsRecords['shop.example.jp'] = '203.0.113.10';
    sim.setLinkState('l4', true);
    const fw = sim.getDevice('DMZ-FW');
    fw.nat.dnatRules[0].enabled = true;
    fw.acl.rules.find(r => r.id === 'ALLOW-SHOP-HTTP').enabled = true;
  },
};

test('Task 1: 全15業務の初期障害・正規解・設定差分・保存復元が一貫動作する', () => {
  assert.equal(ALL_NE_JOBS.length, 15);
  for (const job of ALL_NE_JOBS) {
    const sim = new NetworkSimulator(job.initialTopology);
    const initEval = job.evaluate(sim);
    assert.equal(initEval.passed, false, `${job.id} initial state must fail`);

    const beforeCfg = sim.exportConfig();
    sim.saveSnapshot('before');
    PRIMARY_SOLVES[job.id](sim);
    const solvedEval = job.evaluate(sim);
    assert.equal(solvedEval.passed, true, `${job.id} primary solve must pass: ${JSON.stringify(solvedEval.checks)}`);

    // 設定差分検知
    const diff = diffNetworkConfig(beforeCfg, sim.exportConfig());
    if (job.id !== 'NE-01') {
      assert.ok(diff.length >= 1, `${job.id} should report config diff after edits`);
    }

    // 保存→復元で同一評価結果
    const restoredSim = new NetworkSimulator();
    restoredSim.restore(serializeNetworkState(sim.state));
    assert.equal(job.evaluate(restoredSim).passed, true, `${job.id} must stay passed after serialize/restore`);

    // スナップショット復元で初期障害状態へ戻る
    assert.equal(sim.restoreSnapshot('before'), true);
    assert.equal(job.evaluate(sim).passed, false, `${job.id} snapshot restore must return to failing initial state`);
  }
});

test('Task 1: 複数業務の別解（alternative valid solutions）を許容する', () => {
  // NE-01 別解: 大きめのプレフィックス（/26, /26, /26）でも重複なく制約充足なら合格（推奨のみ注意）
  {
    const job = findJob('NE-01');
    const sim = new NetworkSimulator(job.initialTopology);
    sim.state.ipLedger[0].cidr = '192.168.10.0/26';
    sim.state.ipLedger[0].gateway = '192.168.10.62';
    sim.state.ipLedger[1].cidr = '192.168.10.64/26';
    sim.state.ipLedger[1].gateway = '192.168.10.126';
    sim.state.ipLedger[2].cidr = '192.168.10.128/26';
    sim.state.ipLedger[2].gateway = '192.168.10.190';
    sim.updateInterface('RTR-CORE', 'gi0/0', { ip: '192.168.10.62', cidr: 26 });
    sim.updateInterface('RTR-CORE', 'gi0/1', { ip: '192.168.10.126', cidr: 26 });
    sim.updateInterface('RTR-CORE', 'gi0/2', { ip: '192.168.10.190', cidr: 26 });
    sim.updateInterface('PC-SALES', 'eth0', { ip: '192.168.10.10', cidr: 26 });
    sim.updateDevice('PC-SALES', { gateway: '192.168.10.62' });
    sim.updateInterface('PC-DEV', 'eth0', { ip: '192.168.10.70', cidr: 26 });
    sim.updateDevice('PC-DEV', { gateway: '192.168.10.126' });
    sim.updateInterface('PC-ADMIN', 'eth0', { ip: '192.168.10.140', cidr: 26 });
    sim.updateDevice('PC-ADMIN', { gateway: '192.168.10.190' });
    const res = job.evaluate(sim);
    assert.equal(res.passed, true);
    assert.ok(res.reviewComments.some(c => c.severity === 'recommended'));
  }

  // NE-08 別解: 0.0.0.0/0 のデフォルト静的ルートでも往路・復路Static疎通なら合格
  {
    const job = findJob('NE-08');
    const sim = new NetworkSimulator(job.initialTopology);
    sim.getDevice('RTR-HQ').staticRoutes.push({ destCidr: '0.0.0.0/0', nextHop: '10.80.99.2' });
    sim.getDevice('RTR-BR').staticRoutes.push({ destCidr: '0.0.0.0/0', nextHop: '10.80.99.1' });
    assert.equal(job.evaluate(sim).passed, true);
  }

  // NE-13 別解: SW-CORE の優先度を 0 にしても SW-EDGE-B(8192) より小さいためルート選出で合格
  {
    const job = findJob('NE-13');
    const sim = new NetworkSimulator(job.initialTopology);
    sim.getDevice('SW-CORE').stp.bridgePriority = 0;
    sim.recomputeControlPlane();
    assert.equal(job.evaluate(sim).passed, true);
  }

  // NE-11 別解: GW-A優先度200、GW-B優先度120でもGW-A MASTER＋障害切替成立なら合格
  {
    const job = findJob('NE-11');
    const sim = new NetworkSimulator(job.initialTopology);
    sim.getInterface('GW-A', 'gi0/0').vrrp.priority = 200;
    sim.getInterface('GW-B', 'gi0/0').vrrp.priority = 120;
    sim.getInterface('GW-B', 'gi0/0').vrrp.virtualIp = '10.110.1.254';
    sim.recomputeControlPlane();
    assert.equal(job.evaluate(sim).passed, true);
  }
});

test('Task 1: 不正設定・ズルによる偽合格（false pass）を全カテゴリで拒否する', () => {
  // NE-01: 台帳だけ正しく書き換え、実機ルーターIFは容量不足(/30)のまま → 不合格
  {
    const job = findJob('NE-01');
    const sim = new NetworkSimulator(job.initialTopology);
    PRIMARY_SOLVES['NE-01'](sim);
    sim.updateInterface('RTR-CORE', 'gi0/0', { ip: '192.168.10.1', cidr: 30 });
    sim.updateInterface('PC-SALES', 'eth0', { ip: '192.168.10.2', cidr: 30 });
    assert.equal(job.evaluate(sim).passed, false, 'NE-01 must reject insufficient router/host subnet capacity');
  }

  // NE-02: PC-OPSではなくルーター側IPを.254へ変えて回避しようとする → 不合格
  {
    const job = findJob('NE-02');
    const sim = new NetworkSimulator(job.initialTopology);
    sim.updateInterface('RTR-EDGE', 'gi0/0', { ip: '10.20.1.254', cidr: 24 });
    assert.equal(job.evaluate(sim).passed, false, 'NE-02 must reject modifying RTR-EDGE instead of PC-OPS gateway');
  }

  // NE-03: DHCPサーバーを直さずクライアントを固定IP化して回避 → 不合格
  {
    const job = findJob('NE-03');
    const sim = new NetworkSimulator(job.initialTopology);
    sim.updateInterface('PC-DHCP', 'eth0', { dhcpClient: false, ip: '10.30.1.100', cidr: 24 });
    sim.updateDevice('PC-DHCP', { gateway: '10.30.1.1' });
    assert.equal(job.evaluate(sim).passed, false, 'NE-03 must reject static IP bypass');
  }

  // NE-04: トランクを壊して全ポートをアクセスVLAN1へ平坦化 → 不合格
  {
    const job = findJob('NE-04');
    const sim = new NetworkSimulator(job.initialTopology);
    for (const sw of ['SW-A', 'SW-B']) {
      for (const iface of sim.getDevice(sw).interfaces) {
        iface.vlanMode = 'access';
        iface.accessVlan = 1;
      }
    }
    assert.equal(job.evaluate(sim).passed, false, 'NE-04 must reject flattening VLANs');
  }

  // NE-06: PC-NATをグローバルIPに変えてNATなしで外部疎通 → 不合格
  {
    const job = findJob('NE-06');
    const sim = new NetworkSimulator(job.initialTopology);
    sim.updateInterface('PC-NAT', 'eth0', { ip: '203.0.113.20', cidr: 24 });
    assert.equal(job.evaluate(sim).passed, false, 'NE-06 must reject non-private IP bypass');
  }

  // NE-09: RTR-INTERNALをstatefulへ書き換えて戻りACLルールをズル回避 → 不合格
  {
    const job = findJob('NE-09');
    const sim = new NetworkSimulator(job.initialTopology);
    for (const r of sim.getDevice('EDGE-FW-01').acl.rules) r.enabled = true;
    sim.getDevice('RTR-INTERNAL').acl.mode = 'stateful';
    assert.equal(job.evaluate(sim).passed, false, 'NE-09 must reject switching RTR-INTERNAL to stateful');
  }

  // NE-09: EDGE-FW-01のdefaultActionをpermitに変更 → 不合格
  {
    const job = findJob('NE-09');
    const sim = new NetworkSimulator(job.initialTopology);
    sim.getDevice('EDGE-FW-01').acl.defaultAction = 'permit';
    for (const r of sim.getDevice('RTR-INTERNAL').acl.rules) r.enabled = true;
    assert.equal(job.evaluate(sim).passed, false, 'NE-09 must reject defaultAction permit');
  }

  // NE-10: R3のOSPFエリア不一致を直さず静的ルートで迂回 → 不合格
  {
    const job = findJob('NE-10');
    const sim = new NetworkSimulator(job.initialTopology);
    sim.getDevice('R1').staticRoutes.push({ destCidr: '10.100.3.0/24', nextHop: '10.100.12.2' });
    sim.getDevice('R2').staticRoutes.push({ destCidr: '10.100.3.0/24', nextHop: '10.100.23.2' });
    sim.getDevice('R3').staticRoutes.push({ destCidr: '10.100.1.0/24', nextHop: '10.100.23.1' });
    assert.equal(job.evaluate(sim).passed, false, 'NE-10 must reject bypassing OSPF with static routes');
  }

  // NE-13: STP優先度を変えずケーブルl4を物理切断してループ回避 → 不合格
  {
    const job = findJob('NE-13');
    const sim = new NetworkSimulator(job.initialTopology);
    sim.setLinkState('l4', false);
    assert.equal(job.evaluate(sim).passed, false, 'NE-13 must reject physically unplugging l4');
  }

  // NE-14: DMZ-FWにpermit any anyを追加 → 不合格
  {
    const job = findJob('NE-14');
    const sim = new NetworkSimulator(job.initialTopology);
    const fw = sim.getDevice('DMZ-FW');
    fw.nat.dnatRules[0].enabled = true;
    fw.acl.rules.push({ id: 'CHEAT', direction: 'in', action: 'permit', protocol: 'any', srcCidr: 'any', dstCidr: 'any', dstPort: 'any', enabled: true });
    assert.equal(job.evaluate(sim).passed, false, 'NE-14 must reject over-permissive ACL');
  }

  // NE-15: 複合障害4箇所のうち1つでも未修正なら不合格（段階的切り分け検証）
  {
    const job = findJob('NE-15');
    const sim = new NetworkSimulator(job.initialTopology);
    sim.getDevice('EXT-DNS').dnsRecords['shop.example.jp'] = '203.0.113.10';
    assert.equal(job.evaluate(sim).passed, false, '1/4 fixed should still fail');
    sim.setLinkState('l4', true);
    assert.equal(job.evaluate(sim).passed, false, '2/4 fixed should still fail');
    sim.getDevice('DMZ-FW').nat.dnatRules[0].enabled = true;
    assert.equal(job.evaluate(sim).passed, false, '3/4 fixed should still fail');
    sim.getDevice('DMZ-FW').acl.rules.find(r => r.id === 'ALLOW-SHOP-HTTP').enabled = true;
    assert.equal(job.evaluate(sim).passed, true, '4/4 fixed should pass');
  }
});

test('Task 1 & 2: プロトコル可視化メタデータ（ARP/MAC/VLAN/TTL/NAT復路/ACL/TCP/DNS/DHCP）と教育モデル制約', () => {
  // 1. 不正ホストIP（ネットワークアドレス / ブロードキャストアドレス）送信拒否
  {
    const sim = new NetworkSimulator({
      devices: {
        PC1: { id: 'PC1', type: 'pc', interfaces: [{ name: 'eth0', ip: '10.0.1.0', cidr: 24 }] },
        PC2: { id: 'PC2', type: 'pc', interfaces: [{ name: 'eth0', ip: '10.0.1.2', cidr: 24 }] },
      },
      links: [{ id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'PC2', ifName: 'eth0' } }],
    });
    const res = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: '10.0.1.2', protocol: 'ICMP' });
    assert.equal(res.delivered, false);
    assert.match(res.stoppedReason, /ネットワークアドレスまたはブロードキャスト/);
  }

  // 2. DNAT 往路＋復路逆変換・TCPフラグ(SYN / SYN-ACK)・ARP・ルーティング・TTL変化
  {
    const job = findJob('NE-14');
    const sim = new NetworkSimulator(job.initialTopology);
    PRIMARY_SOLVES['NE-14'](sim);
    const res = sim.tracePacket({ srcDeviceId: 'EXT-PC', dstIp: '203.0.113.10', protocol: 'TCP', dstPort: 80 });
    assert.equal(res.delivered, true);
    assert.ok(res.natEvents.some(e => e.type === 'DNAT'));
    assert.ok(res.natEvents.some(e => e.type === 'DNAT逆変換'));
    assert.ok(res.forwardHops.some(h => h.arp && h.routing && h.ttlBefore > h.ttlAfter));
    assert.ok(res.forwardHops.some(h => h.tcp?.flags === 'SYN'));
    assert.ok(res.returnHops.some(h => h.tcp?.flags?.includes('SYN-ACK')));
  }

  // 3. VLAN 802.1Qタグ付与/除去 + MAC学習メタデータ
  {
    const job = findJob('NE-04');
    const sim = new NetworkSimulator(job.initialTopology);
    PRIMARY_SOLVES['NE-04'](sim);
    const res = sim.tracePacket({ srcDeviceId: 'PC-V10-A', dstIp: '10.40.10.12', protocol: 'ICMP' });
    assert.equal(res.delivered, true);
    const swHops = res.forwardHops.filter(h => h.stage === 'l2-switch');
    assert.ok(swHops.length >= 2);
    assert.ok(swHops.some(h => h.vlan?.tagAction?.includes('802.1Qタグ付与')));
    assert.ok(swHops.some(h => h.vlan?.tagAction?.includes('802.1Qタグ除去')));
    assert.ok(swHops.every(h => h.macLearning?.srcMac && h.macLearning?.inPort));
  }

  // 4. DNS問い合わせトレース (traceDnsQuery)
  {
    const job = findJob('NE-07');
    const sim = new NetworkSimulator(job.initialTopology);
    const failDns = sim.traceDnsQuery('PC-DNS', 'portal.corp.local');
    assert.equal(failDns.delivered, false);
    PRIMARY_SOLVES['NE-07'](sim);
    const okDns = sim.traceDnsQuery('PC-DNS', 'portal.corp.local');
    assert.equal(okDns.delivered, true);
    assert.equal(okDns.resolvedIp, '10.70.1.80');
    assert.ok(okDns.forwardHops.some(h => h.stage === 'dns'));
  }

  // 5. DHCP DORAフロートレース (traceDhcpFlow)
  {
    const job = findJob('NE-03');
    const sim = new NetworkSimulator(job.initialTopology);
    const failDhcp = sim.traceDhcpFlow('PC-DHCP');
    assert.equal(failDhcp.delivered, false);
    PRIMARY_SOLVES['NE-03'](sim);
    const okDhcp = sim.traceDhcpFlow('PC-DHCP');
    assert.equal(okDhcp.delivered, true);
    assert.ok(okDhcp.forwardHops.some(h => h.dhcp?.phase === 'DISCOVER'));
    assert.ok(okDhcp.forwardHops.some(h => h.dhcp?.phase === 'OFFER'));
    assert.ok(okDhcp.returnHops.some(h => h.dhcp?.phase === 'REQUEST'));
    assert.ok(okDhcp.returnHops.some(h => h.dhcp?.phase === 'ACK'));
  }

  // 6. 教育用モデルと実機の違いが全カテゴリに明記されている
  assert.ok(EDUCATIONAL_MODEL_LIMITATIONS.length >= 5);
  for (const item of EDUCATIONAL_MODEL_LIMITATIONS) {
    assert.ok(item.modelScope && item.realDifference, `Missing modelScope/realDifference on ${item.id}`);
  }
});
