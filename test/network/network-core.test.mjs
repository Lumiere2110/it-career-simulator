import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as IPv4 from '../../src/network/ipv4.mjs';
import { diffNetworkConfig, restoreNetworkState, serializeNetworkState } from '../../src/network/model.mjs';
import { NetworkSimulator } from '../../src/network/simulator.mjs';
import { createNetworkCliProvider } from '../../src/network/cli-adapter.mjs';
import { createRuntime } from '../../src/virtual/runtime.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const networkSrcDir = path.resolve(__dirname, '../../src/network');

test('IPv4・CIDR・VLSM計算と複数の正しい設計の許容および重複検知', () => {
  const info = IPv4.parseCidr('192.168.10.0/26');
  assert.equal(info.mask, '255.255.255.192');
  assert.equal(info.broadcast, '192.168.10.63');
  assert.equal(info.firstHost, '192.168.10.1');
  assert.equal(info.lastHost, '192.168.10.62');
  assert.equal(info.usableHosts, 62);
  assert.equal(IPv4.maskToCidr('255.255.255.240'), 28);

  // 別解1: 昇順割当 + firstHost GW
  const planA = IPv4.validateVlsmPlan('192.168.10.0/24', [
    { id: 'a', name: '営業', requiredHosts: 50, cidr: '192.168.10.0/26', gateway: '192.168.10.1' },
    { id: 'b', name: '開発', requiredHosts: 25, cidr: '192.168.10.64/27', gateway: '192.168.10.65' },
    { id: 'c', name: '管理', requiredHosts: 10, cidr: '192.168.10.96/28', gateway: '192.168.10.97' },
  ]);
  assert.equal(planA.valid, true);

  // 別解2: 後ろのブロックから割当 + lastHost GW
  const planB = IPv4.validateVlsmPlan('192.168.10.0/24', [
    { id: 'a', name: '営業', requiredHosts: 50, cidr: '192.168.10.128/26', gateway: '192.168.10.190' },
    { id: 'b', name: '開発', requiredHosts: 25, cidr: '192.168.10.0/27', gateway: '192.168.10.30' },
    { id: 'c', name: '管理', requiredHosts: 10, cidr: '192.168.10.64/28', gateway: '192.168.10.78' },
  ]);
  assert.equal(planB.valid, true);

  // 誤答: 重複あり・ブロードキャストをGW指定
  const bad = IPv4.validateVlsmPlan('192.168.10.0/24', [
    { id: 'a', name: '営業', requiredHosts: 50, cidr: '192.168.10.0/25', gateway: '192.168.10.127' },
    { id: 'b', name: '開発', requiredHosts: 25, cidr: '192.168.10.64/26', gateway: '192.168.10.65' },
  ]);
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.length >= 2);
});

test('Ethernet MAC学習・ARP解決・L3スイッチSVI・構成編集・設定差分・保存復元', () => {
  const sim = new NetworkSimulator({
    devices: {
      PC1: { id: 'PC1', name: 'PC1', type: 'pc', gateway: '10.1.10.1', interfaces: [{ name: 'eth0', ip: '10.1.10.10', cidr: 24, accessVlan: 10 }] },
      SW1: { id: 'SW1', name: 'L2-SW1', type: 'l2-switch', interfaces: [{ name: 'fa0/1', vlanMode: 'access', accessVlan: 10 }, { name: 'gi0/1', vlanMode: 'trunk', allowedVlans: [10, 20] }] },
      L3SW: {
        id: 'L3SW', name: 'L3-CORE', type: 'l3-switch',
        interfaces: [
          { name: 'gi0/1', vlanMode: 'trunk', allowedVlans: [10, 20] },
          { name: 'fa0/2', vlanMode: 'access', accessVlan: 20 },
          { name: 'vlan10', sviVlanId: 10, ip: '10.1.10.1', cidr: 24 },
          { name: 'vlan20', sviVlanId: 20, ip: '10.1.20.1', cidr: 24 },
        ],
      },
      SRV1: { id: 'SRV1', name: 'SRV1', type: 'server', gateway: '10.1.20.1', listeningPorts: [{ protocol: 'TCP', port: 443 }], interfaces: [{ name: 'eth0', ip: '10.1.20.10', cidr: 24, accessVlan: 20 }] },
    },
    links: [
      { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'SW1', ifName: 'fa0/1' } },
      { id: 'l2', a: { deviceId: 'SW1', ifName: 'gi0/1' }, b: { deviceId: 'L3SW', ifName: 'gi0/1' } },
      { id: 'l3', a: { deviceId: 'L3SW', ifName: 'fa0/2' }, b: { deviceId: 'SRV1', ifName: 'eth0' } },
    ],
  });

  const before = sim.exportConfig();
  const res = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: '10.1.20.10', protocol: 'TCP', dstPort: 443 });
  assert.equal(res.delivered, true);
  assert.ok(sim.getDevice('SW1').macTable.length >= 1, 'L2 switch should learn MAC addresses');
  assert.ok(sim.getDevice('PC1').arpTable.some(a => a.ip === '10.1.10.1'), 'PC1 should learn GW ARP');
  assert.ok(res.forwardHops[0].frame?.srcMac && res.forwardHops[0].frame?.dstMac);

  // 構成編集 + 差分 + 保存復元
  sim.renameDevice('PC1', '営業PC-01');
  sim.addDevice({ id: 'PC2', name: 'PC2', type: 'pc', interfaces: [{ name: 'eth0', ip: '10.1.10.11', cidr: 24 }] });
  const diff = diffNetworkConfig(before, sim.exportConfig());
  assert.ok(diff.some(d => d.kind === 'added' && d.id === 'PC2'));
  assert.ok(diff.some(d => d.kind === 'modified' && d.id === 'PC1'));

  const json = serializeNetworkState(sim.state);
  const restored = restoreNetworkState(json);
  assert.equal(restored.devices.PC1.name, '営業PC-01');
  assert.ok(restored.devices.PC2);
});

test('TTLによるルーティングループ防止が動作する', () => {
  const sim = new NetworkSimulator({
    devices: {
      PC1: { id: 'PC1', type: 'pc', gateway: '10.0.1.1', interfaces: [{ name: 'eth0', ip: '10.0.1.10', cidr: 24 }] },
      R1: {
        id: 'R1', type: 'router',
        staticRoutes: [{ destCidr: '172.16.0.0/24', nextHop: '10.0.99.2' }],
        interfaces: [{ name: 'gi0/0', ip: '10.0.1.1', cidr: 24 }, { name: 'gi0/1', ip: '10.0.99.1', cidr: 30 }],
      },
      R2: {
        id: 'R2', type: 'router',
        staticRoutes: [{ destCidr: '172.16.0.0/24', nextHop: '10.0.99.1' }],
        interfaces: [{ name: 'gi0/0', ip: '10.0.99.2', cidr: 30 }],
      },
    },
    links: [
      { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'R1', ifName: 'gi0/0' } },
      { id: 'l2', a: { deviceId: 'R1', ifName: 'gi0/1' }, b: { deviceId: 'R2', ifName: 'gi0/0' } },
    ],
  });

  const res = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: '172.16.0.10', protocol: 'ICMP', maxTtl: 6 });
  assert.equal(res.delivered, false);
  assert.equal(res.layer, 'L3 (TTL)');
  assert.match(res.stoppedReason, /TTL超過/);
});

test('ACLのルール順序・暗黙拒否・ステートレス戻り通信・ステートフル自動許可が正確に評価される', () => {
  const sim = new NetworkSimulator({
    devices: {
      PC1: { id: 'PC1', type: 'pc', gateway: '10.0.1.1', interfaces: [{ name: 'eth0', ip: '10.0.1.10', cidr: 24 }] },
      RTR: {
        id: 'RTR', type: 'router',
        acl: {
          mode: 'stateless',
          defaultAction: 'deny',
          rules: [
            { id: 'R1-DENY-80', direction: 'in', action: 'deny', protocol: 'TCP', srcCidr: '10.0.1.0/24', dstCidr: '10.0.2.10/32', dstPort: 80, enabled: true },
            { id: 'R2-PERMIT-ALL', direction: 'in', action: 'permit', protocol: 'TCP', srcCidr: '10.0.1.0/24', dstCidr: '10.0.2.10/32', dstPort: 80, enabled: true },
          ],
        },
        interfaces: [{ name: 'gi0/0', ip: '10.0.1.1', cidr: 24 }, { name: 'gi0/1', ip: '10.0.2.1', cidr: 24 }],
      },
      SRV: { id: 'SRV', type: 'server', gateway: '10.0.2.1', listeningPorts: [{ protocol: 'TCP', port: 80 }], interfaces: [{ name: 'eth0', ip: '10.0.2.10', cidr: 24 }] },
    },
    links: [
      { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'RTR', ifName: 'gi0/0' } },
      { id: 'l2', a: { deviceId: 'RTR', ifName: 'gi0/1' }, b: { deviceId: 'SRV', ifName: 'eth0' } },
    ],
  });

  // ルール順序: 先頭のDENYが優先される
  const denied = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: '10.0.2.10', protocol: 'TCP', dstPort: 80 });
  assert.equal(denied.delivered, false);
  assert.equal(denied.matchedRule, 'R1-DENY-80');

  // 先頭DENYを無効化しても、ステートレスACLなので戻り通信で暗黙拒否される
  sim.getDevice('RTR').acl.rules[0].enabled = false;
  const retBlocked = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: '10.0.2.10', protocol: 'TCP', dstPort: 80 });
  assert.equal(retBlocked.delivered, false);
  assert.equal(retBlocked.directionFailed, 'return');

  // ステートフルに変更すると往路許可で戻り通信が自動許可される
  sim.getDevice('RTR').acl.mode = 'stateful';
  const okStateful = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: '10.0.2.10', protocol: 'TCP', dstPort: 80 });
  assert.equal(okStateful.delivered, true);
});

test('Claude Code 仮想ターミナル (createRuntime) へ CLI アダプターを無改造で接続し全診断コマンドと保存復元が動作する', () => {
  const topology = {
    devices: {
      PC1: { id: 'PC1', name: 'PC1', type: 'pc', gateway: '10.5.1.1', dnsServer: '10.5.1.53', interfaces: [{ name: 'eth0', ip: '10.5.1.10', cidr: 24 }] },
      SW1: { id: 'SW1', name: 'SW1', type: 'l2-switch', interfaces: [{ name: 'fa0/1', accessVlan: 1 }, { name: 'fa0/2', accessVlan: 1 }, { name: 'fa0/3', accessVlan: 1 }] },
      DNS: { id: 'DNS', name: 'DNS', type: 'server', gateway: '10.5.1.1', listeningPorts: [{ protocol: 'UDP', port: 53 }], dnsRecords: { 'web.corp.test': '10.5.2.10' }, interfaces: [{ name: 'eth0', ip: '10.5.1.53', cidr: 24 }] },
      R1: {
        id: 'R1', name: 'R1', type: 'router',
        acl: { mode: 'stateful', defaultAction: 'permit', rules: [{ id: 'ALLOW-ALL', action: 'permit', protocol: 'any', srcCidr: 'any', dstCidr: 'any', enabled: true }] },
        interfaces: [{ name: 'gi0/0', ip: '10.5.1.1', cidr: 24 }, { name: 'gi0/1', ip: '10.5.2.1', cidr: 24 }],
      },
      WEB: { id: 'WEB', name: 'WEB', type: 'server', gateway: '10.5.2.1', listeningPorts: [{ protocol: 'TCP', port: 80 }], interfaces: [{ name: 'eth0', ip: '10.5.2.10', cidr: 24 }] },
    },
    links: [
      { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'SW1', ifName: 'fa0/1' } },
      { id: 'l2', a: { deviceId: 'DNS', ifName: 'eth0' }, b: { deviceId: 'SW1', ifName: 'fa0/2' } },
      { id: 'l3', a: { deviceId: 'SW1', ifName: 'fa0/3' }, b: { deviceId: 'R1', ifName: 'gi0/0' } },
      { id: 'l4', a: { deviceId: 'R1', ifName: 'gi0/1' }, b: { deviceId: 'WEB', ifName: 'eth0' } },
    ],
  };

  const runtime = createRuntime({
    network: createNetworkCliProvider(),
    scenarios: [{
      id: 'net-cli-test',
      version: 1,
      cwd: '/lab',
      directories: ['/', '/lab'],
      files: [],
      network: { sourceDeviceId: 'PC1', topology },
      tasks: {},
    }],
  });

  const opened = runtime.createSession('net-cli-test', 1);
  assert.equal(opened.code, 'OK');
  let rev = opened.revision;
  const sid = opened.data.sessionId;

  const exec = line => {
    const r = runtime.execute(sid, rev, line);
    if (r.code === 'OK') rev = r.revision;
    return r;
  };

  assert.match(exec('ping 10.5.2.10').data.stdout, /PING 10\.5\.2\.10/);
  assert.match(exec('traceroute 10.5.2.10').data.stdout, /R1/);
  assert.match(exec('tracert 10.5.2.10').data.stdout, /WEB/);
  assert.match(exec('ip addr').data.stdout, /10\.5\.1\.10\/24/);
  assert.match(exec('ip route').data.stdout, /0\.0\.0\.0\/0 via 10\.5\.1\.1/);
  assert.match(exec('arp -a').data.stdout, /10\.5\.1\.1/);
  assert.match(exec('nslookup web.corp.test').data.stdout, /10\.5\.2\.10/);
  assert.match(exec('dig web.corp.test').data.stdout, /IN A 10\.5\.2\.10/);
  assert.match(exec('show interfaces').data.stdout, /eth0/);
  assert.match(exec('show vlan').data.stdout, /SW1/);
  assert.match(exec('show acl').data.stdout, /ALLOW-ALL/);
  assert.match(exec('tcp-check web.corp.test 80').data.stdout, /open/);

  // 未対応サブコマンドと引数エラーを区別
  assert.equal(exec('ip bogus').code, 'UNSUPPORTED_COMMAND');
  assert.equal(exec('ping').code, 'INVALID_ARGUMENT');

  // Claude Code runtime の snapshot / restore を通してネットワーク状態が復元できること
  const snap = runtime.snapshot(sid);
  assert.equal(snap.code, 'OK');
  const restored = runtime.restore(snap.data);
  assert.equal(restored.code, 'OK');
  const afterRestore = runtime.execute(restored.data.sessionId, restored.revision, 'ping web.corp.test');
  assert.equal(afterRestore.code, 'OK');
  assert.match(afterRestore.data.stdout, /10\.5\.2\.10/);
});

test('src/network 配下はホストI/O・実ネットワークAPIを一切参照しない', () => {
  const forbidden = [/from\s+['"]node:/, /\bfetch\s*\(/, /\bWebSocket\b/, /\bchild_process\b/, /\brequire\s*\(/];
  for (const file of fs.readdirSync(networkSrcDir).filter(f => f.endsWith('.mjs'))) {
    const text = fs.readFileSync(path.join(networkSrcDir, file), 'utf8');
    for (const pat of forbidden) {
      assert.equal(pat.test(text), false, `Forbidden host API ${pat} found in src/network/${file}`);
    }
  }
});
