import test from 'node:test';
import assert from 'node:assert/strict';

import { NetworkSimulator } from '../../src/network/simulator.mjs';
import {
  ALL_NE_JOBS,
  ALL_NETWORK_CATALOG,
  COMMON_NETWORK_TRAININGS,
  PILOT_NETWORK_JOBS,
  PROJECT_NETWORK_SPECS,
} from '../../src/network/jobs/index.mjs';
import { GENERATOR_FAULT_TYPES, generateNetworkJob } from '../../src/network/generator.mjs';

const findJob = id => {
  const j = ALL_NETWORK_CATALOG.find(item => item.id === id);
  assert.ok(j, `Missing job: ${id}`);
  return j;
};

test('NE-01〜NE-15・CT-05/07・PJ-01〜03 がすべて登録され初期状態で未完了（要対応）である', () => {
  assert.equal(ALL_NE_JOBS.length, 15);
  assert.equal(PILOT_NETWORK_JOBS.length, 3);
  assert.equal(COMMON_NETWORK_TRAININGS.length, 2);
  assert.equal(PROJECT_NETWORK_SPECS.length, 3);

  for (const job of ALL_NETWORK_CATALOG) {
    const sim = new NetworkSimulator(job.initialTopology);
    const res = job.evaluate(sim);
    assert.equal(res.passed, false, `Job ${job.id} must fail in initial state`);
  }
});

test('NE-01：複数の正しいVLSM設計（別順・最終ホストGW含む）を許容し、重複誤答を拒否する', () => {
  const job = findJob('NE-01');

  // 別解1: 後ろのブロックから割当 & 最終ホストGW
  const simAlt = new NetworkSimulator(job.initialTopology);
  simAlt.state.ipLedger[0].cidr = '192.168.10.128/26';
  simAlt.state.ipLedger[0].gateway = '192.168.10.190';
  simAlt.state.ipLedger[1].cidr = '192.168.10.0/27';
  simAlt.state.ipLedger[1].gateway = '192.168.10.30';
  simAlt.state.ipLedger[2].cidr = '192.168.10.64/28';
  simAlt.state.ipLedger[2].gateway = '192.168.10.78';
  simAlt.updateInterface('RTR-CORE', 'gi0/0', { ip: '192.168.10.190', cidr: 26 });
  simAlt.updateInterface('RTR-CORE', 'gi0/1', { ip: '192.168.10.30', cidr: 27 });
  simAlt.updateInterface('RTR-CORE', 'gi0/2', { ip: '192.168.10.78', cidr: 28 });
  simAlt.updateInterface('PC-SALES', 'eth0', { ip: '192.168.10.135', cidr: 26 });
  simAlt.updateDevice('PC-SALES', { gateway: '192.168.10.190' });
  simAlt.updateInterface('PC-DEV', 'eth0', { ip: '192.168.10.10', cidr: 27 });
  simAlt.updateDevice('PC-DEV', { gateway: '192.168.10.30' });
  simAlt.updateInterface('PC-ADMIN', 'eth0', { ip: '192.168.10.70', cidr: 28 });
  simAlt.updateDevice('PC-ADMIN', { gateway: '192.168.10.78' });
  assert.equal(job.evaluate(simAlt).passed, true);

  // 誤答: 重複したサブネット割当
  const simBad = new NetworkSimulator(job.initialTopology);
  simBad.state.ipLedger[0].cidr = '192.168.10.0/25';
  simBad.state.ipLedger[1].cidr = '192.168.10.64/26';
  simBad.state.ipLedger[2].cidr = '192.168.10.128/28';
  assert.equal(job.evaluate(simBad).passed, false);
});

test('NE-02：意図しない追加障害がなく、ゲートウェイ修正のみで完全復旧する', () => {
  const job = findJob('NE-02');
  const sim = new NetworkSimulator(job.initialTopology);
  assert.equal(sim.state.links.every(l => l.up !== false), true);
  assert.equal(sim.tracePacket({ srcDeviceId: 'PC-OPS', dstIp: '10.20.1.1', protocol: 'ICMP' }).delivered, true);
  assert.equal(sim.tracePacket({ srcDeviceId: 'PC-OPS', dstIp: '10.20.2.10', protocol: 'ICMP' }).delivered, false);
  sim.updateDevice('PC-OPS', { gateway: '10.20.1.1' });
  const res = job.evaluate(sim, 'PC-OPSのGW誤り(10.20.1.254)を10.20.1.1へ修正しpingとHTTP復旧を確認');
  assert.equal(res.passed, true);
});

test('NE-09：往路/復路・DNS・最小権限評価を行い、permit any any の過剰許可を拒否する', () => {
  const job = findJob('NE-09');

  // 誤答: permit any any を追加して強引に通そうとする → 最小権限違反で不合格！
  const simOver = new NetworkSimulator(job.initialTopology);
  simOver.getDevice('EDGE-FW-01').acl.rules.unshift({
    id: 'BAD-ANY', direction: 'in', action: 'permit', protocol: 'any', srcCidr: 'any', dstCidr: 'any', dstPort: 'any', enabled: true,
  });
  for (const r of simOver.getDevice('RTR-INTERNAL').acl.rules) r.enabled = true;
  assert.equal(job.evaluate(simOver).passed, false);

  // 正解（カスタム新規ルールによる別解でも通信結果と制約を満たせば合格）
  const simOk = new NetworkSimulator(job.initialTopology);
  const fw = simOk.getDevice('EDGE-FW-01');
  fw.acl.rules.push(
    { id: 'CUST-80', direction: 'in', action: 'permit', protocol: 'TCP', srcCidr: '10.0.10.0/24', dstCidr: '10.0.20.10/32', dstPort: 80, enabled: true },
    { id: 'CUST-443', direction: 'in', action: 'permit', protocol: 'TCP', srcCidr: '10.0.10.0/24', dstCidr: '10.0.20.10/32', dstPort: 443, enabled: true },
    { id: 'CUST-53', direction: 'in', action: 'permit', protocol: 'UDP', srcCidr: '10.0.10.0/24', dstCidr: '10.0.20.53/32', dstPort: 53, enabled: true },
  );
  // 復路ルール無効の間はまだ不合格（ステートレス復路チェック）
  assert.equal(job.evaluate(simOk).passed, false);

  // ステートレス復路ルールを有効化 → 合格
  for (const r of simOk.getDevice('RTR-INTERNAL').acl.rules) r.enabled = true;
  assert.equal(job.evaluate(simOk).passed, true);
  simOk.getDevice('EDGE-FW-01').acl.rules.find(rule => rule.id === 'FW-ALLOW-WEB-DB').enabled = false;
  assert.equal(job.evaluate(simOk).checks.find(check => check.id === 'web-db').ok, false);
});

test('残り12業務（NE-03〜08, NE-10〜15）がすべて暫定明記かつ解決可能である', () => {
  const solves = {
    'NE-03': sim => { sim.getDevice('SRV-DHCP').dhcpServer.enabled = true; sim.getDevice('SRV-DHCP').dhcpServer.gateway = '10.30.1.1'; sim.recomputeControlPlane(); },
    'NE-04': sim => { sim.updateInterface('SW-B', 'gi0/1', { allowedVlans: [10, 20] }); sim.updateInterface('SW-B', 'fa0/1', { accessVlan: 10 }); },
    'NE-05': sim => { sim.getInterface('RTR-ROAS', 'gi0/0').subInterfaces[1].up = true; sim.recomputeControlPlane(); },
    'NE-06': sim => { sim.getDevice('RTR-NAT').nat.snatEnabled = true; },
    'NE-07': sim => { sim.updateDevice('PC-DNS', { dnsServer: '10.70.1.53' }); sim.getDevice('SRV-DNS').dnsRecords['portal.corp.local'] = '10.70.1.80'; },
    'NE-08': sim => { sim.getDevice('RTR-HQ').staticRoutes.push({ destCidr: '10.80.2.0/24', nextHop: '10.80.99.2' }); sim.getDevice('RTR-BR').staticRoutes.push({ destCidr: '10.80.1.0/24', nextHop: '10.80.99.1' }); },
    'NE-10': sim => { sim.getDevice('R3').ospf.area = 0; sim.recomputeControlPlane(); },
    'NE-11': sim => { sim.getInterface('GW-A', 'gi0/0').vrrp.priority = 150; sim.getInterface('GW-B', 'gi0/0').vrrp.virtualIp = '10.110.1.254'; sim.recomputeControlPlane(); },
    'NE-12': sim => { const t = sim.getDevice('FW-BRANCH').ipsec.tunnels[0]; t.psk = 'CorpVpn2027!'; t.remoteCidr = '10.120.1.0/24'; },
    'NE-13': sim => { sim.getDevice('SW-CORE').stp.bridgePriority = 4096; sim.recomputeControlPlane(); },
    'NE-14': sim => { const fw = sim.getDevice('DMZ-FW'); fw.nat.dnatRules[0].enabled = true; fw.acl.rules.find(r => r.id === 'ALLOW-DMZ-HTTP').enabled = true; },
    'NE-15': sim => { sim.getDevice('EXT-DNS').dnsRecords['shop.example.jp'] = '203.0.113.10'; sim.setLinkState('l4', true); const fw = sim.getDevice('DMZ-FW'); fw.nat.dnatRules[0].enabled = true; fw.acl.rules.find(r => r.id === 'ALLOW-SHOP-HTTP').enabled = true; },
  };

  for (const [id, solve] of Object.entries(solves)) {
    const job = findJob(id);
    assert.equal(job.provisional, true, `${id} must be explicitly marked provisional`);
    const sim = new NetworkSimulator(job.initialTopology);
    solve(sim);
    assert.equal(job.evaluate(sim).passed, true, `Solved ${id} must pass`);
  }
});

test('共通研修 CT-05・CT-07 および職種間連携 PJ-01〜03 が解決・成果物契約を満たす', () => {
  // CT-05
  {
    const j = findJob('CT-05');
    const sim = new NetworkSimulator(j.initialTopology);
    sim.updateDevice('PC-TRAIN', { gateway: '192.168.1.1', dnsServer: '192.168.1.53' });
    assert.equal(j.evaluate(sim).passed, true);
  }
  // CT-07
  {
    const j = findJob('CT-07');
    const sim = new NetworkSimulator(j.initialTopology);
    sim.getDevice('SEC-FW').acl.rules.find(r => r.id === 'ALLOW-TELNET-23').enabled = false;
    sim.getDevice('SEC-FW').acl.rules.find(r => r.id === 'ALLOW-DB-5432').enabled = false;
    assert.equal(j.evaluate(sim).passed, true);
  }
  // PJ-01
  {
    const j = findJob('PJ-01-NET');
    assert.equal(j.codexDeliverable.role, 'network-engineer');
    const sim = new NetworkSimulator(j.initialTopology);
    sim.getDevice('PJ01-DNS').dnsRecords['sales-api.pj01.local'] = '10.201.20.10';
    sim.getDevice('PJ01-FW').acl.rules.find(r => r.id === 'PJ01-ALLOW-API').enabled = true;
    assert.equal(j.evaluate(sim).passed, true);
  }
  // PJ-02
  {
    const j = findJob('PJ-02-NET');
    const sim = new NetworkSimulator(j.initialTopology);
    sim.getDevice('PJ02-FW').acl.rules.find(r => r.id === 'ALLOW-STAFF-OPS').enabled = true;
    assert.equal(j.evaluate(sim).passed, true);
  }
  // PJ-03
  {
    const j = findJob('PJ-03-NET');
    const sim = new NetworkSimulator(j.initialTopology);
    sim.getDevice('PJ03-FW-BR').ipsec.tunnels[0].psk = 'CrmSecret2027!';
    assert.equal(j.evaluate(sim).passed, true);
  }
});

test('Task 22：ネットワーク業務生成がシード再現性と全10種障害の解決可能性を保証する', () => {
  const g1 = generateNetworkJob({ seed: 2027, faultType: 'gateway_wrong' });
  const g2 = generateNetworkJob({ seed: 2027, faultType: 'gateway_wrong' });
  assert.deepEqual(g1.initialTopology, g2.initialTopology);

  for (let i = 0; i < GENERATOR_FAULT_TYPES.length; i++) {
    const faultType = GENERATOR_FAULT_TYPES[i];
    const generated = generateNetworkJob({ seed: 5000 + i * 17, faultType });
    const status = generated.verifySolvable();
    assert.equal(status.initialFailed, true, `Generated ${faultType} should fail initially`);
    assert.equal(status.solvable, true, `Generated ${faultType} must be solvable`);
  }
});
