// Task 22: 再現可能・解決可能性保証付き ネットワーク業務生成モジュール
// 既存教材を破壊せず、シード値から10種類の障害パターンを再現性高く生成する。
import * as IPv4 from './ipv4.mjs';
import { NetworkSimulator } from './simulator.mjs';

export const GENERATOR_FAULT_TYPES = Object.freeze([
  'ip_mismatch',
  'gateway_wrong',
  'subnet_overlap',
  'vlan_mismatch',
  'dhcp_fault',
  'dns_fault',
  'routing_missing',
  'acl_block',
  'nat_disabled',
  'compound_fault',
]);

// 決定論的PRNG (Mulberry32)
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateNetworkJob({ seed = 1001, faultType = null } = {}) {
  const rng = mulberry32(seed);
  const chosenType = faultType && GENERATOR_FAULT_TYPES.includes(faultType)
    ? faultType
    : GENERATOR_FAULT_TYPES[Math.floor(rng() * GENERATOR_FAULT_TYPES.length)];

  // シード依存のプライベート第2オクテット（11〜99）で毎回異なるアドレス空間を生成
  const oct2 = 11 + Math.floor(rng() * 88);
  const lanA = `10.${oct2}.1`;
  const lanB = `10.${oct2}.2`;
  const transit = `10.${oct2}.99`;

  const baseId = `GEN-${chosenType.toUpperCase().slice(0, 6)}-${seed}`;
  let title = '';
  let faultDescription = '';
  let initialTopology;
  let applySolution;
  let evaluate;

  if (chosenType === 'ip_mismatch') {
    title = `生成業務(${seed})：IP/サブネットマスク不一致の復旧`;
    faultDescription = 'PC1のサブネットマスクが /29 になっておりゲートウェイと同一サブネットになっていません。';
    initialTopology = {
      id: baseId, name: title,
      devices: {
        PC1: { id: 'PC1', name: 'PC1', type: 'pc', x: 110, y: 170, gateway: `${lanA}.1`, interfaces: [{ name: 'eth0', ip: `${lanA}.20`, cidr: 29 }] },
        R1: { id: 'R1', name: 'R1', type: 'router', x: 380, y: 170, interfaces: [{ name: 'gi0/0', ip: `${lanA}.1`, cidr: 24 }, { name: 'gi0/1', ip: `${lanB}.1`, cidr: 24 }] },
        SRV1: { id: 'SRV1', name: 'SRV1', type: 'server', x: 640, y: 170, gateway: `${lanB}.1`, interfaces: [{ name: 'eth0', ip: `${lanB}.10`, cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'R1', ifName: 'gi0/0' } },
        { id: 'l2', a: { deviceId: 'R1', ifName: 'gi0/1' }, b: { deviceId: 'SRV1', ifName: 'eth0' } },
      ],
    };
    applySolution = sim => sim.updateInterface('PC1', 'eth0', { cidr: 24 });
    evaluate = sim => {
      const r = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: `${lanB}.10`, protocol: 'ICMP' });
      return { passed: r.delivered, checks: [{ id: 'icmp', required: true, label: 'PC1 → SRV1 ICMP', ok: r.delivered, detail: r.delivered ? 'OK' : r.stoppedReason }] };
    };
  } else if (chosenType === 'gateway_wrong') {
    title = `生成業務(${seed})：デフォルトゲートウェイ誤りの復旧`;
    faultDescription = `PC1のゲートウェイが ${lanA}.254 になっておりルーター (${lanA}.1) と不一致です。`;
    initialTopology = {
      id: baseId, name: title,
      devices: {
        PC1: { id: 'PC1', name: 'PC1', type: 'pc', x: 110, y: 170, gateway: `${lanA}.254`, interfaces: [{ name: 'eth0', ip: `${lanA}.10`, cidr: 24 }] },
        R1: { id: 'R1', name: 'R1', type: 'router', x: 380, y: 170, interfaces: [{ name: 'gi0/0', ip: `${lanA}.1`, cidr: 24 }, { name: 'gi0/1', ip: `${lanB}.1`, cidr: 24 }] },
        SRV1: { id: 'SRV1', name: 'SRV1', type: 'server', x: 640, y: 170, gateway: `${lanB}.1`, interfaces: [{ name: 'eth0', ip: `${lanB}.10`, cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'R1', ifName: 'gi0/0' } },
        { id: 'l2', a: { deviceId: 'R1', ifName: 'gi0/1' }, b: { deviceId: 'SRV1', ifName: 'eth0' } },
      ],
    };
    applySolution = sim => sim.updateDevice('PC1', { gateway: `${lanA}.1` });
    evaluate = sim => {
      const r = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: `${lanB}.10`, protocol: 'ICMP' });
      return { passed: r.delivered, checks: [{ id: 'icmp', required: true, label: 'PC1 → SRV1 ICMP', ok: r.delivered, detail: r.delivered ? 'OK' : r.stoppedReason }] };
    };
  } else if (chosenType === 'subnet_overlap') {
    const baseNet = `192.168.${oct2}.0/24`;
    title = `生成業務(${seed})：サブネット重複の解消 (${baseNet})`;
    faultDescription = '2部門のサブネットが重複して割り当てられています。重複を解消して疎通させてください。';
    initialTopology = {
      id: baseId, name: title,
      devices: {
        PC1: { id: 'PC1', name: '部門A PC', type: 'pc', x: 110, y: 110, gateway: `192.168.${oct2}.1`, interfaces: [{ name: 'eth0', ip: `192.168.${oct2}.10`, cidr: 25 }] },
        PC2: { id: 'PC2', name: '部門B PC', type: 'pc', x: 110, y: 235, gateway: `192.168.${oct2}.65`, interfaces: [{ name: 'eth0', ip: `192.168.${oct2}.70`, cidr: 26 }] },
        R1: { id: 'R1', name: 'R1', type: 'router', x: 480, y: 170, interfaces: [{ name: 'gi0/0', ip: `192.168.${oct2}.1`, cidr: 25 }, { name: 'gi0/1', ip: `192.168.${oct2}.65`, cidr: 26 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'R1', ifName: 'gi0/0' } },
        { id: 'l2', a: { deviceId: 'PC2', ifName: 'eth0' }, b: { deviceId: 'R1', ifName: 'gi0/1' } },
      ],
      ipLedger: [
        { id: 'segA', name: '部門A', requiredHosts: 40, cidr: `192.168.${oct2}.0/25` },
        { id: 'segB', name: '部門B', requiredHosts: 20, cidr: `192.168.${oct2}.64/26` },
      ],
    };
    applySolution = sim => {
      sim.state.ipLedger[0].cidr = `192.168.${oct2}.0/26`;
      sim.state.ipLedger[1].cidr = `192.168.${oct2}.64/26`;
      sim.updateInterface('R1', 'gi0/0', { cidr: 26 });
      sim.updateInterface('PC1', 'eth0', { cidr: 26 });
    };
    evaluate = sim => {
      const vlsm = IPv4.validateVlsmPlan(baseNet, sim.state.ipLedger);
      const r = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: `192.168.${oct2}.70`, protocol: 'ICMP' });
      return { passed: vlsm.valid && r.delivered, checks: [{ id: 'vlsm', required: true, label: '重複解消', ok: vlsm.valid, detail: vlsm.valid ? 'OK' : vlsm.errors[0] }, { id: 'icmp', required: true, label: '部門間疎通', ok: r.delivered, detail: r.delivered ? 'OK' : r.stoppedReason }] };
    };
  } else if (chosenType === 'vlan_mismatch') {
    title = `生成業務(${seed})：VLANアクセスポート不一致の復旧`;
    faultDescription = 'SW1 fa0/2 のVLANが 20 になっており、同一VLAN10の端末と通信できません。';
    initialTopology = {
      id: baseId, name: title,
      devices: {
        PC1: { id: 'PC1', name: 'PC1(V10)', type: 'pc', x: 110, y: 170, interfaces: [{ name: 'eth0', ip: `${lanA}.11`, cidr: 24, accessVlan: 10 }] },
        SW1: { id: 'SW1', name: 'SW1', type: 'l2-switch', x: 380, y: 170, interfaces: [{ name: 'fa0/1', accessVlan: 10 }, { name: 'fa0/2', accessVlan: 20 }] },
        PC2: { id: 'PC2', name: 'PC2(V10)', type: 'pc', x: 640, y: 170, interfaces: [{ name: 'eth0', ip: `${lanA}.12`, cidr: 24, accessVlan: 10 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'SW1', ifName: 'fa0/1' } },
        { id: 'l2', a: { deviceId: 'SW1', ifName: 'fa0/2' }, b: { deviceId: 'PC2', ifName: 'eth0' } },
      ],
    };
    applySolution = sim => sim.updateInterface('SW1', 'fa0/2', { accessVlan: 10 });
    evaluate = sim => {
      const r = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: `${lanA}.12`, protocol: 'ICMP' });
      return { passed: r.delivered, checks: [{ id: 'vlan', required: true, label: 'VLAN10疎通', ok: r.delivered, detail: r.delivered ? 'OK' : r.stoppedReason }] };
    };
  } else if (chosenType === 'dhcp_fault') {
    title = `生成業務(${seed})：DHCPサービス停止の復旧`;
    faultDescription = 'DHCPサーバーが停止しているためクライアントPCがIPを取得できません。';
    initialTopology = {
      id: baseId, name: title,
      devices: {
        PC1: { id: 'PC1', name: 'PC1(DHCP)', type: 'pc', x: 110, y: 110, interfaces: [{ name: 'eth0', ip: '', cidr: 0, dhcpClient: true }] },
        DHCP: { id: 'DHCP', name: 'DHCP', type: 'server', x: 110, y: 235, dhcpServer: { enabled: false, rangeStart: `${lanA}.100`, rangeEnd: `${lanA}.120`, cidr: 24, gateway: `${lanA}.1` }, interfaces: [{ name: 'eth0', ip: `${lanA}.5`, cidr: 24 }] },
        SW1: { id: 'SW1', name: 'SW1', type: 'l2-switch', x: 350, y: 170, interfaces: [{ name: 'fa0/1', accessVlan: 1 }, { name: 'fa0/2', accessVlan: 1 }, { name: 'fa0/3', accessVlan: 1 }] },
        SRV1: { id: 'SRV1', name: 'SRV1', type: 'server', x: 630, y: 170, interfaces: [{ name: 'eth0', ip: `${lanA}.50`, cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'SW1', ifName: 'fa0/1' } },
        { id: 'l2', a: { deviceId: 'DHCP', ifName: 'eth0' }, b: { deviceId: 'SW1', ifName: 'fa0/2' } },
        { id: 'l3', a: { deviceId: 'SW1', ifName: 'fa0/3' }, b: { deviceId: 'SRV1', ifName: 'eth0' } },
      ],
    };
    applySolution = sim => {
      sim.getDevice('DHCP').dhcpServer.enabled = true;
      sim.recomputeControlPlane();
    };
    evaluate = sim => {
      const r = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: `${lanA}.50`, protocol: 'ICMP' });
      return { passed: r.delivered, checks: [{ id: 'dhcp', required: true, label: 'DHCP取得＆疎通', ok: r.delivered, detail: r.delivered ? 'OK' : r.stoppedReason }] };
    };
  } else if (chosenType === 'dns_fault') {
    const fqdn = `app${oct2}.gen.local`;
    title = `生成業務(${seed})：DNS Aレコード誤りの復旧 (${fqdn})`;
    faultDescription = `${fqdn} のAレコードが誤ったIPを指しています。`;
    initialTopology = {
      id: baseId, name: title,
      devices: {
        PC1: { id: 'PC1', name: 'PC1', type: 'pc', x: 100, y: 170, dnsServer: `${lanA}.53`, interfaces: [{ name: 'eth0', ip: `${lanA}.10`, cidr: 24 }] },
        SW1: { id: 'SW1', name: 'SW1', type: 'l2-switch', x: 340, y: 170, interfaces: [{ name: 'fa0/1', accessVlan: 1 }, { name: 'fa0/2', accessVlan: 1 }, { name: 'fa0/3', accessVlan: 1 }] },
        DNS: { id: 'DNS', name: 'DNS', type: 'server', x: 600, y: 95, listeningPorts: [{ protocol: 'UDP', port: 53 }], dnsRecords: { [fqdn]: `${lanA}.250` }, interfaces: [{ name: 'eth0', ip: `${lanA}.53`, cidr: 24 }] },
        WEB: { id: 'WEB', name: 'WEB', type: 'server', x: 600, y: 245, listeningPorts: [{ protocol: 'TCP', port: 80 }], interfaces: [{ name: 'eth0', ip: `${lanA}.80`, cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'SW1', ifName: 'fa0/1' } },
        { id: 'l2', a: { deviceId: 'SW1', ifName: 'fa0/2' }, b: { deviceId: 'DNS', ifName: 'eth0' } },
        { id: 'l3', a: { deviceId: 'SW1', ifName: 'fa0/3' }, b: { deviceId: 'WEB', ifName: 'eth0' } },
      ],
    };
    applySolution = sim => { sim.getDevice('DNS').dnsRecords[fqdn] = `${lanA}.80`; };
    evaluate = sim => {
      const dns = sim.resolveHostname('PC1', fqdn);
      const web = dns.ok ? sim.tracePacket({ srcDeviceId: 'PC1', dstIp: dns.ip, protocol: 'TCP', dstPort: 80 }) : { delivered: false, stoppedReason: dns.error };
      return { passed: dns.ok && web.delivered, checks: [{ id: 'dns', required: true, label: `${fqdn} 解決＆HTTP到達`, ok: dns.ok && web.delivered, detail: web.delivered ? 'OK' : web.stoppedReason }] };
    };
  } else if (chosenType === 'routing_missing') {
    title = `生成業務(${seed})：静的ルート欠落の復旧`;
    faultDescription = 'R1とR2の静的ルートが欠落しています。';
    initialTopology = {
      id: baseId, name: title,
      devices: {
        PC1: { id: 'PC1', name: 'PC1', type: 'pc', x: 90, y: 170, gateway: `${lanA}.1`, interfaces: [{ name: 'eth0', ip: `${lanA}.10`, cidr: 24 }] },
        R1: { id: 'R1', name: 'R1', type: 'router', x: 280, y: 170, staticRoutes: [], interfaces: [{ name: 'gi0/0', ip: `${lanA}.1`, cidr: 24 }, { name: 'gi0/1', ip: `${transit}.1`, cidr: 30 }] },
        R2: { id: 'R2', name: 'R2', type: 'router', x: 480, y: 170, staticRoutes: [], interfaces: [{ name: 'gi0/0', ip: `${transit}.2`, cidr: 30 }, { name: 'gi0/1', ip: `${lanB}.1`, cidr: 24 }] },
        SRV1: { id: 'SRV1', name: 'SRV1', type: 'server', x: 660, y: 170, gateway: `${lanB}.1`, interfaces: [{ name: 'eth0', ip: `${lanB}.10`, cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'R1', ifName: 'gi0/0' } },
        { id: 'l2', a: { deviceId: 'R1', ifName: 'gi0/1' }, b: { deviceId: 'R2', ifName: 'gi0/0' } },
        { id: 'l3', a: { deviceId: 'R2', ifName: 'gi0/1' }, b: { deviceId: 'SRV1', ifName: 'eth0' } },
      ],
    };
    applySolution = sim => {
      sim.getDevice('R1').staticRoutes.push({ destCidr: `${lanB}.0/24`, nextHop: `${transit}.2` });
      sim.getDevice('R2').staticRoutes.push({ destCidr: `${lanA}.0/24`, nextHop: `${transit}.1` });
    };
    evaluate = sim => {
      const r = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: `${lanB}.10`, protocol: 'ICMP' });
      return { passed: r.delivered, checks: [{ id: 'route', required: true, label: '往路・復路疎通', ok: r.delivered, detail: r.delivered ? 'OK' : r.stoppedReason }] };
    };
  } else if (chosenType === 'acl_block') {
    title = `生成業務(${seed})：ACL遮断の是正（TCP/443許可・5432拒否）`;
    faultDescription = 'FW1でHTTPS(443)が無効になっています。DB(5432)遮断を維持して443を許可してください。';
    initialTopology = {
      id: baseId, name: title,
      devices: {
        PC1: { id: 'PC1', name: 'PC1', type: 'pc', x: 100, y: 170, gateway: `${lanA}.1`, interfaces: [{ name: 'eth0', ip: `${lanA}.10`, cidr: 24 }] },
        FW1: {
          id: 'FW1', name: 'FW1', type: 'firewall', x: 380, y: 170,
          acl: {
            mode: 'stateful', defaultAction: 'deny',
            rules: [
              { id: 'DENY-DB', direction: 'in', action: 'deny', protocol: 'TCP', srcCidr: `${lanA}.0/24`, dstCidr: `${lanB}.10/32`, dstPort: 5432, enabled: true },
              { id: 'ALLOW-443', direction: 'in', action: 'permit', protocol: 'TCP', srcCidr: `${lanA}.0/24`, dstCidr: `${lanB}.10/32`, dstPort: 443, enabled: false },
            ],
          },
          interfaces: [{ name: 'eth0', ip: `${lanA}.1`, cidr: 24 }, { name: 'eth1', ip: `${lanB}.1`, cidr: 24 }],
        },
        SRV1: { id: 'SRV1', name: 'SRV1', type: 'server', x: 650, y: 170, gateway: `${lanB}.1`, listeningPorts: [{ protocol: 'TCP', port: 443 }, { protocol: 'TCP', port: 5432 }], interfaces: [{ name: 'eth0', ip: `${lanB}.10`, cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'FW1', ifName: 'eth0' } },
        { id: 'l2', a: { deviceId: 'FW1', ifName: 'eth1' }, b: { deviceId: 'SRV1', ifName: 'eth0' } },
      ],
    };
    applySolution = sim => { sim.getDevice('FW1').acl.rules[1].enabled = true; };
    evaluate = sim => {
      const ok443 = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: `${lanB}.10`, protocol: 'TCP', dstPort: 443 });
      const no5432 = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: `${lanB}.10`, protocol: 'TCP', dstPort: 5432 });
      return { passed: ok443.delivered && !no5432.delivered, checks: [{ id: '443', required: true, label: '443許可', ok: ok443.delivered, detail: ok443.delivered ? 'OK' : ok443.stoppedReason }, { id: '5432', required: true, label: '5432遮断', ok: !no5432.delivered, detail: !no5432.delivered ? '遮断OK' : '遮断漏れ' }] };
    };
  } else if (chosenType === 'nat_disabled') {
    title = `生成業務(${seed})：外部向けNAPT無効の復旧`;
    faultDescription = 'NATルーターの送信元NAPTが無効のため外部サーバーへ到達できません。';
    initialTopology = {
      id: baseId, name: title,
      devices: {
        PC1: { id: 'PC1', name: 'PC1', type: 'pc', x: 100, y: 170, gateway: `${lanA}.1`, interfaces: [{ name: 'eth0', ip: `${lanA}.10`, cidr: 24 }] },
        R1: { id: 'R1', name: 'R1(NAT)', type: 'router', x: 380, y: 170, nat: { snatEnabled: false, snatPoolIp: '203.0.113.10' }, interfaces: [{ name: 'gi0/0', ip: `${lanA}.1`, cidr: 24, natRole: 'inside' }, { name: 'gi0/1', ip: '203.0.113.10', cidr: 24, natRole: 'outside' }] },
        EXT: { id: 'EXT', name: 'EXT', type: 'server', x: 650, y: 170, gateway: '203.0.113.10', listeningPorts: [{ protocol: 'TCP', port: 443 }], interfaces: [{ name: 'eth0', ip: '203.0.113.50', cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'R1', ifName: 'gi0/0' } },
        { id: 'l2', a: { deviceId: 'R1', ifName: 'gi0/1' }, b: { deviceId: 'EXT', ifName: 'eth0' } },
      ],
    };
    applySolution = sim => { sim.getDevice('R1').nat.snatEnabled = true; };
    evaluate = sim => {
      const r = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: '203.0.113.50', protocol: 'TCP', dstPort: 443 });
      return { passed: r.delivered, checks: [{ id: 'nat', required: true, label: 'NAPT外部疎通', ok: r.delivered, detail: r.delivered ? 'OK' : r.stoppedReason }] };
    };
  } else {
    // compound_fault (GW誤り + ACL遮断)
    title = `生成業務(${seed})：複合障害（GW誤り＋FW遮断）の切り分け`;
    faultDescription = 'PC1のデフォルトゲートウェイ誤りとFW1のHTTP遮断が複合発生しています。';
    initialTopology = {
      id: baseId, name: title,
      devices: {
        PC1: { id: 'PC1', name: 'PC1', type: 'pc', x: 100, y: 170, gateway: `${lanA}.254`, interfaces: [{ name: 'eth0', ip: `${lanA}.10`, cidr: 24 }] },
        FW1: {
          id: 'FW1', name: 'FW1', type: 'firewall', x: 380, y: 170,
          acl: { mode: 'stateful', defaultAction: 'deny', rules: [{ id: 'ALLOW-80', direction: 'in', action: 'permit', protocol: 'TCP', srcCidr: `${lanA}.0/24`, dstCidr: `${lanB}.10/32`, dstPort: 80, enabled: false }] },
          interfaces: [{ name: 'eth0', ip: `${lanA}.1`, cidr: 24 }, { name: 'eth1', ip: `${lanB}.1`, cidr: 24 }],
        },
        WEB: { id: 'WEB', name: 'WEB', type: 'server', x: 650, y: 170, gateway: `${lanB}.1`, listeningPorts: [{ protocol: 'TCP', port: 80 }], interfaces: [{ name: 'eth0', ip: `${lanB}.10`, cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'FW1', ifName: 'eth0' } },
        { id: 'l2', a: { deviceId: 'FW1', ifName: 'eth1' }, b: { deviceId: 'WEB', ifName: 'eth0' } },
      ],
    };
    applySolution = sim => {
      sim.updateDevice('PC1', { gateway: `${lanA}.1` });
      sim.getDevice('FW1').acl.rules[0].enabled = true;
    };
    evaluate = sim => {
      const r = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: `${lanB}.10`, protocol: 'TCP', dstPort: 80 });
      return { passed: r.delivered, checks: [{ id: 'compound', required: true, label: '複合障害復旧 (HTTP)', ok: r.delivered, detail: r.delivered ? 'OK' : r.stoppedReason }] };
    };
  }

  return {
    id: baseId,
    seed,
    faultType: chosenType,
    role: 'network-engineer',
    phase: 'work',
    provisional: true,
    generated: true,
    title,
    objectiveLocation: 'lab_room',
    techTags: ['生成業務', chosenType],
    summary: faultDescription,
    simplificationDisclosure: 'シード値から生成された解決可能性保証付きの訓練課題です。',
    initialTopology,
    applySolution,
    evaluate,
    verifySolvable() {
      const simInit = new NetworkSimulator(initialTopology);
      const initPassed = evaluate(simInit).passed;
      applySolution(simInit);
      const solvedPassed = evaluate(simInit).passed;
      return { initialFailed: !initPassed, solvable: !initPassed && solvedPassed };
    },
  };
}
