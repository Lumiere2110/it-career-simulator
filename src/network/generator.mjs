// Task 22 & Task 7: 再現可能・解決可能性保証付き 継続ネットワーク業務生成モジュール
// 既存教材を破壊せず、シード値・難易度（beginner / standard / advanced）・10障害カテゴリから
// 多様な解決可能バリエーション（複数正解許容・不正合格防止・複合障害・リセット/保存復元対応）を生成する。
import * as IPv4 from './ipv4.mjs';
import { NetworkSimulator } from './simulator.mjs';

export const GENERATOR_FAULT_TYPES = Object.freeze([
  'ip_mismatch',
  'gateway_wrong',
  'new_endpoint_connect',
  'subnet_overlap',
  'vlan_mismatch',
  'inter_vlan_fault',
  'dhcp_fault',
  'dns_fault',
  'routing_missing',
  'nat_disabled',
  'acl_block',
  'vpn_fault',
  'ospf_fault',
  'stp_fault',
  'vrrp_failover',
  'latency_monitor_fault',
  'compound_fault',
]);

// Task 9: ネットワークエンジニア継続業務15分野（Claude Codeの createContinuousWork 契約準拠）
export const NETWORK_WORK_CATEGORIES = Object.freeze([
  { id: 'new_endpoint', title: '新規端末接続', faultType: 'new_endpoint_connect' },
  { id: 'subnet_redesign', title: 'サブネット再設計', faultType: 'subnet_overlap' },
  { id: 'vlan_add', title: 'VLAN追加', faultType: 'vlan_mismatch' },
  { id: 'inter_vlan', title: 'VLAN間通信障害', faultType: 'inter_vlan_fault' },
  { id: 'dhcp', title: 'DHCP障害', faultType: 'dhcp_fault' },
  { id: 'dns', title: 'DNS障害', faultType: 'dns_fault' },
  { id: 'static_route', title: '静的ルート修正', faultType: 'routing_missing' },
  { id: 'nat_napt', title: 'NAT/NAPT設定', faultType: 'nat_disabled' },
  { id: 'acl_change', title: 'ACL変更', faultType: 'acl_block' },
  { id: 'vpn', title: 'VPN障害', faultType: 'vpn_fault' },
  { id: 'ospf', title: 'OSPF経路障害', faultType: 'ospf_fault' },
  { id: 'stp', title: 'STP関連障害', faultType: 'stp_fault' },
  { id: 'vrrp', title: '冗長切替確認', faultType: 'vrrp_failover' },
  { id: 'latency_monitor', title: '遅延・監視調査', faultType: 'latency_monitor_fault' },
  { id: 'compound', title: '複合通信障害', faultType: 'compound_fault' },
]);

export const GENERATOR_DIFFICULTIES = Object.freeze(['beginner', 'standard', 'advanced']);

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

function hasOverPermissiveAcl(fw) {
  if (!fw?.acl || !Array.isArray(fw.acl.rules) || fw.acl.defaultAction === 'permit') return true;
  return fw.acl.rules.some(
    r => r.enabled !== false && (r.action === 'permit' || r.action === 'allow') &&
      (!r.dstPort || r.dstPort === 'any') && (!r.dstCidr || r.dstCidr === 'any'),
  );
}

export function generateNetworkJob({ seed = 1001, faultType = null, difficulty = 'standard' } = {}) {
  const diff = GENERATOR_DIFFICULTIES.includes(difficulty) ? difficulty : 'standard';
  const seedOffset = diff === 'beginner' ? 0 : diff === 'standard' ? 10007 : 20011;
  const rng = mulberry32((Number(seed) || 1001) + seedOffset);
  const chosenType = faultType && GENERATOR_FAULT_TYPES.includes(faultType)
    ? faultType
    : GENERATOR_FAULT_TYPES[Math.floor(rng() * GENERATOR_FAULT_TYPES.length)];

  // シード依存アドレス・ポート・VLAN・ホスト名バリエーション
  const oct2 = 11 + Math.floor(rng() * 88);
  const hostSuffix = 10 + Math.floor(rng() * 30); // 10..39
  const srvSuffix = 60 + Math.floor(rng() * 35);  // 60..94 (avoids .1, .5, .10-.39, .53, .99, .100+, .250, .254)
  const lanA = `10.${oct2}.1`;
  const lanB = `10.${oct2}.2`;
  const lanC = `10.${oct2}.3`;
  const transit = `10.${oct2}.99`;
  const transit2 = `10.${oct2}.98`;
  const vlanMain = 10 + Math.floor(rng() * 4) * 10; // 10, 20, 30, 40
  const vlanOther = vlanMain + 10;
  const svcPorts = [80, 443, 8080, 8443];
  const targetPort = svcPorts[Math.floor(rng() * svcPorts.length)];
  const blockedPort = targetPort === 5432 ? 22 : 5432;
  const extraPort = targetPort === 8080 ? 9090 : 8080;

  const baseId = `GEN-${chosenType.toUpperCase().slice(0, 6)}-${diff[0].toUpperCase()}-${seed}`;
  const difficultyLabel = diff === 'beginner' ? '初級' : diff === 'advanced' ? '上級' : '標準';

  let title = '';
  let faultDescription = '';
  let faultCount = 1;
  let initialTopology;
  let applySolution;
  let applyAlternativeSolution = null;
  let applyInvalidAttempt = null;
  let evaluate;

  if (chosenType === 'ip_mismatch') {
    faultCount = diff === 'advanced' ? 2 : 1;
    title = `生成業務(${seed}/${difficultyLabel})：IP/サブネットマスク不一致の復旧`;
    faultDescription = diff === 'advanced'
      ? `PC1(${lanA}.${hostSuffix}/29) と SRV1(${lanB}.${srvSuffix}/29) の双方でサブネットマスク不一致が発生しています。`
      : `PC1のサブネットマスクが /29 になっておりゲートウェイ (${lanA}.1/24) と同一サブネットになっていません。`;
    initialTopology = {
      id: baseId, name: title,
      devices: {
        PC1: { id: 'PC1', name: 'PC1', type: 'pc', x: 110, y: 170, gateway: `${lanA}.1`, interfaces: [{ name: 'eth0', ip: `${lanA}.${hostSuffix}`, cidr: 29 }] },
        R1: { id: 'R1', name: 'R1', type: 'router', x: 380, y: 170, interfaces: [{ name: 'gi0/0', ip: `${lanA}.1`, cidr: 24 }, { name: 'gi0/1', ip: `${lanB}.1`, cidr: 24 }] },
        SRV1: { id: 'SRV1', name: 'SRV1', type: 'server', x: 640, y: 170, gateway: `${lanB}.1`, listeningPorts: [{ protocol: 'TCP', port: targetPort }], interfaces: [{ name: 'eth0', ip: `${lanB}.${srvSuffix}`, cidr: diff === 'advanced' ? 29 : 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'R1', ifName: 'gi0/0' } },
        { id: 'l2', a: { deviceId: 'R1', ifName: 'gi0/1' }, b: { deviceId: 'SRV1', ifName: 'eth0' } },
      ],
    };
    applySolution = sim => {
      sim.updateInterface('PC1', 'eth0', { cidr: 24 });
      if (diff === 'advanced') sim.updateInterface('SRV1', 'eth0', { cidr: 24 });
    };
    applyAlternativeSolution = sim => {
      // 別解: 同一サブネット内の別ホストIP + /24 に直してもOK
      sim.updateInterface('PC1', 'eth0', { ip: `${lanA}.${hostSuffix + 2}`, cidr: 24 });
      if (diff === 'advanced') sim.updateInterface('SRV1', 'eth0', { cidr: 24 });
    };
    applyInvalidAttempt = sim => {
      // ルーターを/29へ壊してもIP範囲外のため失敗
      sim.updateInterface('R1', 'gi0/0', { cidr: 29 });
    };
    evaluate = sim => {
      const rtrIntact = sim.getInterface('R1', 'gi0/0')?.cidr === 24 && sim.getInterface('R1', 'gi0/1')?.cidr === 24;
      const r = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: `${lanB}.${srvSuffix}`, protocol: 'TCP', dstPort: targetPort });
      return {
        passed: rtrIntact && r.delivered,
        checks: [
          { id: 'mask', required: true, label: 'ルーター設計(/24)と整合したマスク修正', ok: rtrIntact, detail: rtrIntact ? 'OK' : 'R1の/24設計は維持してください' },
          { id: 'tcp', required: true, label: `PC1 → SRV1 TCP/${targetPort} 疎通`, ok: r.delivered, detail: r.delivered ? 'OK' : r.stoppedReason },
        ],
      };
    };
  } else if (chosenType === 'gateway_wrong') {
    faultCount = diff === 'advanced' ? 2 : 1;
    title = `生成業務(${seed}/${difficultyLabel})：デフォルトゲートウェイ誤りの復旧`;
    faultDescription = diff === 'advanced'
      ? `PC1とSRV1の双方でデフォルトゲートウェイが誤設定されており、往路・復路とも到達できません。`
      : `PC1のゲートウェイが ${lanA}.254 になっておりルーター (${lanA}.1) と不一致です。`;
    initialTopology = {
      id: baseId, name: title,
      devices: {
        PC1: { id: 'PC1', name: 'PC1', type: 'pc', x: 95, y: 170, gateway: `${lanA}.254`, interfaces: [{ name: 'eth0', ip: `${lanA}.${hostSuffix}`, cidr: 24 }] },
        SW1: { id: 'SW1', name: 'SW1', type: 'l2-switch', x: 250, y: 170, interfaces: [{ name: 'fa0/1', accessVlan: 1 }, { name: 'fa0/2', accessVlan: 1 }] },
        R1: { id: 'R1', name: 'R1', type: 'router', x: 430, y: 170, interfaces: [{ name: 'gi0/0', ip: `${lanA}.1`, cidr: 24 }, { name: 'gi0/1', ip: `${lanB}.1`, cidr: 24 }] },
        SRV1: { id: 'SRV1', name: 'SRV1', type: 'server', x: 650, y: 170, gateway: diff === 'advanced' ? `${lanB}.254` : `${lanB}.1`, interfaces: [{ name: 'eth0', ip: `${lanB}.${srvSuffix}`, cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'SW1', ifName: 'fa0/1' } },
        { id: 'l2', a: { deviceId: 'SW1', ifName: 'fa0/2' }, b: { deviceId: 'R1', ifName: 'gi0/0' } },
        { id: 'l3', a: { deviceId: 'R1', ifName: 'gi0/1' }, b: { deviceId: 'SRV1', ifName: 'eth0' } },
      ],
    };
    applySolution = sim => {
      sim.updateDevice('PC1', { gateway: `${lanA}.1` });
      if (diff === 'advanced') sim.updateDevice('SRV1', { gateway: `${lanB}.1` });
    };
    applyInvalidAttempt = sim => {
      // ルーター側IPを.254に変える回避は不合格
      sim.updateInterface('R1', 'gi0/0', { ip: `${lanA}.254`, cidr: 24 });
    };
    evaluate = sim => {
      const rtrIntact = sim.getInterface('R1', 'gi0/0')?.ip === `${lanA}.1` && sim.getInterface('R1', 'gi0/1')?.ip === `${lanB}.1`;
      const r = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: `${lanB}.${srvSuffix}`, protocol: 'ICMP' });
      return {
        passed: rtrIntact && r.delivered,
        checks: [
          { id: 'gw', required: true, label: 'R1 IPを維持したGW設定整合', ok: rtrIntact, detail: rtrIntact ? 'OK' : 'R1のIPではなく端末GWを修正してください' },
          { id: 'icmp', required: true, label: 'PC1 → SRV1 ICMP', ok: r.delivered, detail: r.delivered ? 'OK' : r.stoppedReason },
        ],
      };
    };
  } else if (chosenType === 'subnet_overlap') {
    const baseNet = `192.168.${oct2}.0/24`;
    const needA = diff === 'advanced' ? 50 : 40;
    const needB = diff === 'advanced' ? 25 : 20;
    title = `生成業務(${seed}/${difficultyLabel})：サブネット重複の解消 (${baseNet})`;
    faultDescription = `2部門（必要ホスト ${needA}台 / ${needB}台）のサブネットが重複しています。任意の正しいVLSM分割で重複を解消してください。`;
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
        { id: 'segA', name: '部門A', requiredHosts: needA, cidr: `192.168.${oct2}.0/25` },
        { id: 'segB', name: '部門B', requiredHosts: needB, cidr: `192.168.${oct2}.64/26` },
      ],
    };
    applySolution = sim => {
      sim.state.ipLedger[0].cidr = `192.168.${oct2}.0/26`;
      sim.state.ipLedger[1].cidr = `192.168.${oct2}.64/26`;
      sim.updateInterface('R1', 'gi0/0', { cidr: 26 });
      sim.updateInterface('PC1', 'eth0', { cidr: 26 });
    };
    applyAlternativeSolution = sim => {
      // 別解: 後ろブロック割当 + 最終ホストGW
      sim.state.ipLedger[0].cidr = `192.168.${oct2}.128/26`;
      sim.state.ipLedger[1].cidr = `192.168.${oct2}.0/27`;
      sim.updateInterface('R1', 'gi0/0', { ip: `192.168.${oct2}.190`, cidr: 26 });
      sim.updateInterface('PC1', 'eth0', { ip: `192.168.${oct2}.140`, cidr: 26 });
      sim.updateDevice('PC1', { gateway: `192.168.${oct2}.190` });
      sim.updateInterface('R1', 'gi0/1', { ip: `192.168.${oct2}.30`, cidr: 27 });
      sim.updateInterface('PC2', 'eth0', { ip: `192.168.${oct2}.10`, cidr: 27 });
      sim.updateDevice('PC2', { gateway: `192.168.${oct2}.30` });
    };
    applyInvalidAttempt = sim => {
      // 台帳だけ修正して実機ルーターは重複のまま
      sim.state.ipLedger[0].cidr = `192.168.${oct2}.0/26`;
      sim.state.ipLedger[1].cidr = `192.168.${oct2}.64/26`;
    };
    evaluate = sim => {
      const vlsm = IPv4.validateVlsmPlan(baseNet, sim.state.ipLedger);
      const r0 = sim.getInterface('R1', 'gi0/0');
      const r1 = sim.getInterface('R1', 'gi0/1');
      let rtrOk = Boolean(r0?.ip && r1?.ip);
      if (rtrOk) {
        const c0 = IPv4.parseCidr(`${r0.ip}/${r0.cidr}`);
        const c1 = IPv4.parseCidr(`${r1.ip}/${r1.cidr}`);
        rtrOk =
          c0.usableHosts >= needA &&
          c1.usableHosts >= needB &&
          !IPv4.subnetsOverlap(c0.canonical, c1.canonical);
      }
      const pc2Ip = sim.getInterface('PC2', 'eth0')?.ip || '';
      const r = pc2Ip ? sim.tracePacket({ srcDeviceId: 'PC1', dstIp: pc2Ip, protocol: 'ICMP' }) : { delivered: false, stoppedReason: 'PC2 IP未設定' };
      return {
        passed: vlsm.valid && rtrOk && r.delivered,
        checks: [
          { id: 'vlsm', required: true, label: 'VLSM台帳の重複解消', ok: vlsm.valid, detail: vlsm.valid ? 'OK' : vlsm.errors[0] },
          { id: 'rtr', required: true, label: '実機ルーターIF容量・非重複整合', ok: rtrOk, detail: rtrOk ? 'OK' : 'R1のIFサブネットが重複または容量不足' },
          { id: 'icmp', required: true, label: '部門間疎通', ok: r.delivered, detail: r.delivered ? 'OK' : r.stoppedReason },
        ],
      };
    };
  } else if (chosenType === 'vlan_mismatch') {
    const multiSwitch = diff !== 'beginner';
    faultCount = diff === 'advanced' ? 2 : 1;
    title = `生成業務(${seed}/${difficultyLabel})：VLAN${multiSwitch ? '・トランク' : 'アクセスポート'}不一致の復旧`;
    faultDescription = multiSwitch
      ? `スイッチ間トランクまたはアクセスポートのVLAN設定誤りにより VLAN ${vlanMain} 同士が通信できません（VLAN ${vlanOther} との分離維持必須）。`
      : `SW1 fa0/2 のVLANが ${vlanOther} になっており、同一VLAN ${vlanMain} の端末と通信できません。`;
    initialTopology = multiSwitch
      ? {
          id: baseId, name: title,
          devices: {
            PC1: { id: 'PC1', name: `PC1(V${vlanMain})`, type: 'pc', x: 90, y: 110, interfaces: [{ name: 'eth0', ip: `${lanA}.11`, cidr: 24, accessVlan: vlanMain }] },
            PC_ISO: { id: 'PC_ISO', name: `PC_ISO(V${vlanOther})`, type: 'pc', x: 90, y: 240, interfaces: [{ name: 'eth0', ip: `${lanA}.21`, cidr: 24, accessVlan: vlanOther }] },
            SW1: { id: 'SW1', name: 'SW1', type: 'l2-switch', x: 270, y: 175, interfaces: [{ name: 'fa0/1', vlanMode: 'access', accessVlan: vlanMain }, { name: 'fa0/2', vlanMode: 'access', accessVlan: vlanOther }, { name: 'gi0/1', vlanMode: 'trunk', allowedVlans: [vlanMain, vlanOther] }] },
            SW2: { id: 'SW2', name: 'SW2', type: 'l2-switch', x: 470, y: 175, interfaces: [{ name: 'gi0/1', vlanMode: 'trunk', allowedVlans: diff === 'advanced' ? [vlanOther] : [vlanMain, vlanOther] }, { name: 'fa0/1', vlanMode: 'access', accessVlan: vlanOther }, { name: 'fa0/2', vlanMode: 'access', accessVlan: vlanOther }] },
            PC2: { id: 'PC2', name: `PC2(V${vlanMain})`, type: 'pc', x: 660, y: 110, interfaces: [{ name: 'eth0', ip: `${lanA}.12`, cidr: 24, accessVlan: vlanMain }] },
            PC_ISO2: { id: 'PC_ISO2', name: `PC_ISO2(V${vlanOther})`, type: 'pc', x: 660, y: 240, interfaces: [{ name: 'eth0', ip: `${lanA}.22`, cidr: 24, accessVlan: vlanOther }] },
          },
          links: [
            { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'SW1', ifName: 'fa0/1' } },
            { id: 'l2', a: { deviceId: 'PC_ISO', ifName: 'eth0' }, b: { deviceId: 'SW1', ifName: 'fa0/2' } },
            { id: 'l3', a: { deviceId: 'SW1', ifName: 'gi0/1' }, b: { deviceId: 'SW2', ifName: 'gi0/1' } },
            { id: 'l4', a: { deviceId: 'SW2', ifName: 'fa0/1' }, b: { deviceId: 'PC2', ifName: 'eth0' } },
            { id: 'l5', a: { deviceId: 'SW2', ifName: 'fa0/2' }, b: { deviceId: 'PC_ISO2', ifName: 'eth0' } },
          ],
        }
      : {
          id: baseId, name: title,
          devices: {
            PC1: { id: 'PC1', name: `PC1(V${vlanMain})`, type: 'pc', x: 110, y: 170, interfaces: [{ name: 'eth0', ip: `${lanA}.11`, cidr: 24, accessVlan: vlanMain }] },
            SW1: { id: 'SW1', name: 'SW1', type: 'l2-switch', x: 380, y: 170, interfaces: [{ name: 'fa0/1', accessVlan: vlanMain }, { name: 'fa0/2', accessVlan: vlanOther }] },
            PC2: { id: 'PC2', name: `PC2(V${vlanMain})`, type: 'pc', x: 640, y: 170, interfaces: [{ name: 'eth0', ip: `${lanA}.12`, cidr: 24, accessVlan: vlanMain }] },
          },
          links: [
            { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'SW1', ifName: 'fa0/1' } },
            { id: 'l2', a: { deviceId: 'SW1', ifName: 'fa0/2' }, b: { deviceId: 'PC2', ifName: 'eth0' } },
          ],
        };
    applySolution = sim => {
      if (multiSwitch) {
        sim.updateInterface('SW2', 'gi0/1', { allowedVlans: [vlanMain, vlanOther] });
        sim.updateInterface('SW2', 'fa0/1', { accessVlan: vlanMain });
      } else {
        sim.updateInterface('SW1', 'fa0/2', { accessVlan: vlanMain });
      }
    };
    applyInvalidAttempt = sim => {
      // 全ポートVLAN 1平坦化による不正合格試行
      for (const dev of Object.values(sim.state.devices)) {
        if (dev.type === 'l2-switch') {
          for (const iface of dev.interfaces) {
            iface.vlanMode = 'access';
            iface.accessVlan = 1;
          }
        }
      }
    };
    evaluate = sim => {
      const r = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: `${lanA}.12`, protocol: 'ICMP' });
      const isoOk = multiSwitch ? !sim.tracePacket({ srcDeviceId: 'PC1', dstIp: `${lanA}.22`, protocol: 'ICMP' }).delivered : true;
      const vlanPreserved = multiSwitch
        ? sim.getInterface('SW2', 'gi0/1')?.vlanMode === 'trunk' && sim.getInterface('SW2', 'fa0/1')?.accessVlan === vlanMain
        : sim.getInterface('SW1', 'fa0/1')?.accessVlan === vlanMain && sim.getInterface('SW1', 'fa0/2')?.accessVlan === vlanMain;
      return {
        passed: r.delivered && isoOk && vlanPreserved,
        checks: [
          { id: 'vlan', required: true, label: `VLAN ${vlanMain} 疎通`, ok: r.delivered, detail: r.delivered ? 'OK' : r.stoppedReason },
          { id: 'iso', required: true, label: `VLAN ${vlanMain}/${vlanOther} 分離維持`, ok: isoOk && vlanPreserved, detail: isoOk && vlanPreserved ? 'OK' : 'VLAN分離・トランク設定を維持してください' },
        ],
      };
    };
  } else if (chosenType === 'dhcp_fault') {
    const withRouter = diff !== 'beginner';
    faultCount = diff === 'advanced' ? 2 : 1;
    title = `生成業務(${seed}/${difficultyLabel})：DHCP${withRouter ? 'サービス・配布GW障害' : 'サービス停止'}の復旧`;
    faultDescription = withRouter
      ? `DHCPサーバー停止と配布ゲートウェイ誤り（${lanA}.99）により別セグメントサーバーへ到達できません。`
      : 'DHCPサーバーが停止しているためクライアントPCがIPを取得できません。';
    initialTopology = withRouter
      ? {
          id: baseId, name: title,
          devices: {
            PC1: { id: 'PC1', name: 'PC1(DHCP)', type: 'pc', x: 95, y: 110, interfaces: [{ name: 'eth0', ip: '', cidr: 0, dhcpClient: true }] },
            DHCP: { id: 'DHCP', name: 'DHCP', type: 'server', x: 95, y: 245, gateway: `${lanA}.1`, dhcpServer: { enabled: false, rangeStart: `${lanA}.100`, rangeEnd: `${lanA}.140`, cidr: 24, gateway: `${lanA}.99` }, interfaces: [{ name: 'eth0', ip: `${lanA}.5`, cidr: 24 }] },
            SW1: { id: 'SW1', name: 'SW1', type: 'l2-switch', x: 280, y: 175, interfaces: [{ name: 'fa0/1', accessVlan: 1 }, { name: 'fa0/2', accessVlan: 1 }, { name: 'fa0/3', accessVlan: 1 }] },
            R1: { id: 'R1', name: 'R1', type: 'router', x: 470, y: 175, interfaces: [{ name: 'gi0/0', ip: `${lanA}.1`, cidr: 24 }, { name: 'gi0/1', ip: `${lanB}.1`, cidr: 24 }] },
            SRV1: { id: 'SRV1', name: 'SRV1', type: 'server', x: 660, y: 175, gateway: `${lanB}.1`, interfaces: [{ name: 'eth0', ip: `${lanB}.${srvSuffix}`, cidr: 24 }] },
          },
          links: [
            { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'SW1', ifName: 'fa0/1' } },
            { id: 'l2', a: { deviceId: 'DHCP', ifName: 'eth0' }, b: { deviceId: 'SW1', ifName: 'fa0/2' } },
            { id: 'l3', a: { deviceId: 'SW1', ifName: 'fa0/3' }, b: { deviceId: 'R1', ifName: 'gi0/0' } },
            { id: 'l4', a: { deviceId: 'R1', ifName: 'gi0/1' }, b: { deviceId: 'SRV1', ifName: 'eth0' } },
          ],
        }
      : {
          id: baseId, name: title,
          devices: {
            PC1: { id: 'PC1', name: 'PC1(DHCP)', type: 'pc', x: 110, y: 110, interfaces: [{ name: 'eth0', ip: '', cidr: 0, dhcpClient: true }] },
            DHCP: { id: 'DHCP', name: 'DHCP', type: 'server', x: 110, y: 235, dhcpServer: { enabled: false, rangeStart: `${lanA}.100`, rangeEnd: `${lanA}.120`, cidr: 24, gateway: `${lanA}.1` }, interfaces: [{ name: 'eth0', ip: `${lanA}.5`, cidr: 24 }] },
            SW1: { id: 'SW1', name: 'SW1', type: 'l2-switch', x: 350, y: 170, interfaces: [{ name: 'fa0/1', accessVlan: 1 }, { name: 'fa0/2', accessVlan: 1 }, { name: 'fa0/3', accessVlan: 1 }] },
            SRV1: { id: 'SRV1', name: 'SRV1', type: 'server', x: 630, y: 170, interfaces: [{ name: 'eth0', ip: `${lanA}.${srvSuffix}`, cidr: 24 }] },
          },
          links: [
            { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'SW1', ifName: 'fa0/1' } },
            { id: 'l2', a: { deviceId: 'DHCP', ifName: 'eth0' }, b: { deviceId: 'SW1', ifName: 'fa0/2' } },
            { id: 'l3', a: { deviceId: 'SW1', ifName: 'fa0/3' }, b: { deviceId: 'SRV1', ifName: 'eth0' } },
          ],
        };
    const dstIp = withRouter ? `${lanB}.${srvSuffix}` : `${lanA}.${srvSuffix}`;
    applySolution = sim => {
      sim.getDevice('DHCP').dhcpServer.enabled = true;
      sim.getDevice('DHCP').dhcpServer.gateway = `${lanA}.1`;
      sim.recomputeControlPlane();
    };
    applyInvalidAttempt = sim => {
      // DHCPを使わず固定IP化 → 不正合格防止
      sim.updateInterface('PC1', 'eth0', { dhcpClient: false, ip: `${lanA}.105`, cidr: 24 });
      sim.updateDevice('PC1', { gateway: `${lanA}.1` });
    };
    evaluate = sim => {
      sim.recomputeControlPlane();
      const dhcpOk = sim.getInterface('PC1', 'eth0')?.dhcpClient === true && sim.getDevice('DHCP')?.dhcpServer?.enabled === true;
      const r = sim.tracePacket({ srcDeviceId: 'PC1', dstIp, protocol: 'ICMP' });
      return {
        passed: dhcpOk && r.delivered,
        checks: [
          { id: 'dhcp-mode', required: true, label: 'DHCPによる自動取得（固定IP回避不可）', ok: dhcpOk, detail: dhcpOk ? 'OK' : 'DHCPを有効化してください' },
          { id: 'dhcp', required: true, label: 'DHCP取得＆疎通', ok: r.delivered, detail: r.delivered ? 'OK' : r.stoppedReason },
        ],
      };
    };
  } else if (chosenType === 'dns_fault') {
    const fqdn = `app${oct2}.gen.local`;
    faultCount = diff === 'advanced' ? 2 : 1;
    title = `生成業務(${seed}/${difficultyLabel})：DNS名前解決障害の復旧 (${fqdn})`;
    faultDescription = diff === 'advanced'
      ? `PC1のDNS参照先誤りと、DNSサーバー上の ${fqdn} Aレコード誤りを復旧してください。`
      : `${fqdn} のAレコードが誤ったIPを指しています。`;
    initialTopology = {
      id: baseId, name: title,
      devices: {
        PC1: { id: 'PC1', name: 'PC1', type: 'pc', x: 100, y: 170, dnsServer: diff === 'advanced' ? `${lanA}.99` : `${lanA}.53`, interfaces: [{ name: 'eth0', ip: `${lanA}.${hostSuffix}`, cidr: 24 }] },
        SW1: { id: 'SW1', name: 'SW1', type: 'l2-switch', x: 340, y: 170, interfaces: [{ name: 'fa0/1', accessVlan: 1 }, { name: 'fa0/2', accessVlan: 1 }, { name: 'fa0/3', accessVlan: 1 }] },
        DNS: { id: 'DNS', name: 'DNS', type: 'server', x: 600, y: 95, listeningPorts: [{ protocol: 'UDP', port: 53 }], dnsRecords: { [fqdn]: `${lanA}.250` }, interfaces: [{ name: 'eth0', ip: `${lanA}.53`, cidr: 24 }] },
        WEB: { id: 'WEB', name: 'WEB', type: 'server', x: 600, y: 245, listeningPorts: [{ protocol: 'TCP', port: targetPort }], interfaces: [{ name: 'eth0', ip: `${lanA}.${srvSuffix}`, cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'SW1', ifName: 'fa0/1' } },
        { id: 'l2', a: { deviceId: 'SW1', ifName: 'fa0/2' }, b: { deviceId: 'DNS', ifName: 'eth0' } },
        { id: 'l3', a: { deviceId: 'SW1', ifName: 'fa0/3' }, b: { deviceId: 'WEB', ifName: 'eth0' } },
      ],
    };
    applySolution = sim => {
      if (diff === 'advanced') sim.updateDevice('PC1', { dnsServer: `${lanA}.53` });
      sim.getDevice('DNS').dnsRecords[fqdn] = `${lanA}.${srvSuffix}`;
    };
    evaluate = sim => {
      const dns = sim.resolveHostname('PC1', fqdn);
      const web = dns.ok ? sim.tracePacket({ srcDeviceId: 'PC1', dstIp: dns.ip, protocol: 'TCP', dstPort: targetPort }) : { delivered: false, stoppedReason: dns.error };
      return {
        passed: dns.ok && dns.ip === `${lanA}.${srvSuffix}` && web.delivered,
        checks: [{ id: 'dns', required: true, label: `${fqdn} 解決＆TCP/${targetPort} 到達`, ok: dns.ok && web.delivered, detail: web.delivered ? 'OK' : web.stoppedReason }],
      };
    };
  } else if (chosenType === 'routing_missing') {
    const threeHop = diff === 'advanced';
    faultCount = threeHop ? 3 : 2;
    title = `生成業務(${seed}/${difficultyLabel})：静的ルート欠落の復旧（${threeHop ? '3ルーター構成' : '2ルーター構成'}）`;
    faultDescription = threeHop
      ? 'R1・R2・R3 間の静的ルートが欠落しています。往路・復路とも全経路を整備してください。'
      : 'R1とR2の静的ルートが欠落しています。往路・復路とも設定してください。';
    initialTopology = threeHop
      ? {
          id: baseId, name: title,
          devices: {
            PC1: { id: 'PC1', name: 'PC1', type: 'pc', x: 75, y: 170, gateway: `${lanA}.1`, interfaces: [{ name: 'eth0', ip: `${lanA}.${hostSuffix}`, cidr: 24 }] },
            R1: { id: 'R1', name: 'R1', type: 'router', x: 220, y: 170, staticRoutes: [], interfaces: [{ name: 'gi0/0', ip: `${lanA}.1`, cidr: 24 }, { name: 'gi0/1', ip: `${transit}.1`, cidr: 30 }] },
            R2: { id: 'R2', name: 'R2', type: 'router', x: 380, y: 170, staticRoutes: [], interfaces: [{ name: 'gi0/0', ip: `${transit}.2`, cidr: 30 }, { name: 'gi0/1', ip: `${transit2}.1`, cidr: 30 }] },
            R3: { id: 'R3', name: 'R3', type: 'router', x: 540, y: 170, staticRoutes: [], interfaces: [{ name: 'gi0/0', ip: `${transit2}.2`, cidr: 30 }, { name: 'gi0/1', ip: `${lanC}.1`, cidr: 24 }] },
            SRV1: { id: 'SRV1', name: 'SRV1', type: 'server', x: 690, y: 170, gateway: `${lanC}.1`, interfaces: [{ name: 'eth0', ip: `${lanC}.${srvSuffix}`, cidr: 24 }] },
          },
          links: [
            { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'R1', ifName: 'gi0/0' } },
            { id: 'l2', a: { deviceId: 'R1', ifName: 'gi0/1' }, b: { deviceId: 'R2', ifName: 'gi0/0' } },
            { id: 'l3', a: { deviceId: 'R2', ifName: 'gi0/1' }, b: { deviceId: 'R3', ifName: 'gi0/0' } },
            { id: 'l4', a: { deviceId: 'R3', ifName: 'gi0/1' }, b: { deviceId: 'SRV1', ifName: 'eth0' } },
          ],
        }
      : {
          id: baseId, name: title,
          devices: {
            PC1: { id: 'PC1', name: 'PC1', type: 'pc', x: 90, y: 170, gateway: `${lanA}.1`, interfaces: [{ name: 'eth0', ip: `${lanA}.${hostSuffix}`, cidr: 24 }] },
            R1: { id: 'R1', name: 'R1', type: 'router', x: 280, y: 170, staticRoutes: [], interfaces: [{ name: 'gi0/0', ip: `${lanA}.1`, cidr: 24 }, { name: 'gi0/1', ip: `${transit}.1`, cidr: 30 }] },
            R2: { id: 'R2', name: 'R2', type: 'router', x: 480, y: 170, staticRoutes: [], interfaces: [{ name: 'gi0/0', ip: `${transit}.2`, cidr: 30 }, { name: 'gi0/1', ip: `${lanB}.1`, cidr: 24 }] },
            SRV1: { id: 'SRV1', name: 'SRV1', type: 'server', x: 660, y: 170, gateway: `${lanB}.1`, interfaces: [{ name: 'eth0', ip: `${lanB}.${srvSuffix}`, cidr: 24 }] },
          },
          links: [
            { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'R1', ifName: 'gi0/0' } },
            { id: 'l2', a: { deviceId: 'R1', ifName: 'gi0/1' }, b: { deviceId: 'R2', ifName: 'gi0/0' } },
            { id: 'l3', a: { deviceId: 'R2', ifName: 'gi0/1' }, b: { deviceId: 'SRV1', ifName: 'eth0' } },
          ],
        };
    const dstIp = threeHop ? `${lanC}.${srvSuffix}` : `${lanB}.${srvSuffix}`;
    applySolution = sim => {
      if (threeHop) {
        sim.getDevice('R1').staticRoutes.push({ destCidr: `${lanC}.0/24`, nextHop: `${transit}.2` });
        sim.getDevice('R2').staticRoutes.push({ destCidr: `${lanC}.0/24`, nextHop: `${transit2}.2` }, { destCidr: `${lanA}.0/24`, nextHop: `${transit}.1` });
        sim.getDevice('R3').staticRoutes.push({ destCidr: `${lanA}.0/24`, nextHop: `${transit2}.1` });
      } else {
        sim.getDevice('R1').staticRoutes.push({ destCidr: `${lanB}.0/24`, nextHop: `${transit}.2` });
        sim.getDevice('R2').staticRoutes.push({ destCidr: `${lanA}.0/24`, nextHop: `${transit}.1` });
      }
    };
    applyAlternativeSolution = sim => {
      // 別解: デフォルト静的ルート (0.0.0.0/0) でも往路・復路疎通OK
      if (threeHop) {
        sim.getDevice('R1').staticRoutes.push({ destCidr: '0.0.0.0/0', nextHop: `${transit}.2` });
        sim.getDevice('R2').staticRoutes.push({ destCidr: `${lanC}.0/24`, nextHop: `${transit2}.2` }, { destCidr: `${lanA}.0/24`, nextHop: `${transit}.1` });
        sim.getDevice('R3').staticRoutes.push({ destCidr: '0.0.0.0/0', nextHop: `${transit2}.1` });
      } else {
        sim.getDevice('R1').staticRoutes.push({ destCidr: '0.0.0.0/0', nextHop: `${transit}.2` });
        sim.getDevice('R2').staticRoutes.push({ destCidr: '0.0.0.0/0', nextHop: `${transit}.1` });
      }
    };
    evaluate = sim => {
      const r = sim.tracePacket({ srcDeviceId: 'PC1', dstIp, protocol: 'ICMP' });
      const usedStatic = (r.forwardHops || []).some(h => h.routing?.protocol === 'Static');
      return {
        passed: r.delivered && usedStatic,
        checks: [{ id: 'route', required: true, label: '静的ルートによる往路・復路疎通', ok: r.delivered && usedStatic, detail: r.delivered ? 'OK' : r.stoppedReason }],
      };
    };
  } else if (chosenType === 'acl_block') {
    const statelessMode = diff === 'advanced';
    faultCount = statelessMode ? 2 : 1;
    title = `生成業務(${seed}/${difficultyLabel})：ACL遮断の是正（TCP/${targetPort}許可・${blockedPort}拒否${statelessMode ? '・ステートレス復路' : ''}）`;
    faultDescription = statelessMode
      ? `ステートレスACLで TCP/${targetPort} の往路・復路を許可しつつ、DB(${blockedPort})と不要ポート(${extraPort})を遮断維持してください。`
      : `FW1で TCP/${targetPort} が無効になっています。DB(${blockedPort})と不要ポート(${extraPort})の遮断を維持し最小権限で許可してください。`;
    initialTopology = {
      id: baseId, name: title,
      devices: {
        PC1: { id: 'PC1', name: 'PC1', type: 'pc', x: 100, y: 170, gateway: `${lanA}.1`, interfaces: [{ name: 'eth0', ip: `${lanA}.${hostSuffix}`, cidr: 24 }] },
        FW1: {
          id: 'FW1', name: statelessMode ? 'RTR-ACL (ステートレス)' : 'FW1 (ステートフル)', type: statelessMode ? 'router' : 'firewall', x: 380, y: 170,
          acl: {
            mode: statelessMode ? 'stateless' : 'stateful', defaultAction: 'deny',
            rules: [
              { id: 'DENY-DB', direction: 'in', action: 'deny', protocol: 'TCP', srcCidr: `${lanA}.0/24`, dstCidr: `${lanB}.${srvSuffix}/32`, dstPort: blockedPort, enabled: true },
              { id: `ALLOW-${targetPort}`, direction: 'in', action: 'permit', protocol: 'TCP', srcCidr: `${lanA}.0/24`, dstCidr: `${lanB}.${srvSuffix}/32`, dstPort: targetPort, enabled: false },
              ...(statelessMode
                ? [{ id: `RET-${targetPort}`, direction: 'in', action: 'permit', protocol: 'TCP', srcCidr: `${lanB}.${srvSuffix}/32`, dstCidr: `${lanA}.0/24`, srcPort: targetPort, dstPort: 'any', enabled: false }]
                : []),
            ],
          },
          interfaces: [{ name: 'eth0', ip: `${lanA}.1`, cidr: 24 }, { name: 'eth1', ip: `${lanB}.1`, cidr: 24 }],
        },
        SRV1: {
          id: 'SRV1', name: 'SRV1', type: 'server', x: 650, y: 170, gateway: `${lanB}.1`,
          listeningPorts: [{ protocol: 'TCP', port: targetPort }, { protocol: 'TCP', port: blockedPort }, { protocol: 'TCP', port: extraPort }],
          interfaces: [{ name: 'eth0', ip: `${lanB}.${srvSuffix}`, cidr: 24 }],
        },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'FW1', ifName: 'eth0' } },
        { id: 'l2', a: { deviceId: 'FW1', ifName: 'eth1' }, b: { deviceId: 'SRV1', ifName: 'eth0' } },
      ],
    };
    applySolution = sim => {
      for (const r of sim.getDevice('FW1').acl.rules) {
        if (r.action === 'permit') r.enabled = true;
      }
    };
    applyAlternativeSolution = sim => {
      // 別解: 既存ルールを使わず新規最小権限ルールを追加してもOK
      const fw = sim.getDevice('FW1');
      fw.acl.rules.push({
        id: `CUSTOM-PERMIT-${targetPort}`, direction: 'in', action: 'permit', protocol: 'TCP',
        srcCidr: `${lanA}.${hostSuffix}/32`, dstCidr: `${lanB}.${srvSuffix}/32`, dstPort: targetPort, enabled: true,
      });
      if (statelessMode) {
        fw.acl.rules.push({
          id: `CUSTOM-RET-${targetPort}`, direction: 'in', action: 'permit', protocol: 'TCP',
          srcCidr: `${lanB}.${srvSuffix}/32`, dstCidr: `${lanA}.${hostSuffix}/32`, srcPort: targetPort, dstPort: 'any', enabled: true,
        });
      }
    };
    applyInvalidAttempt = sim => {
      // permit any any 追加による不正合格試行
      sim.getDevice('FW1').acl.rules.unshift({
        id: 'OVER-PERMIT', direction: 'in', action: 'permit', protocol: 'any', srcCidr: 'any', dstCidr: 'any', dstPort: 'any', enabled: true,
      });
    };
    evaluate = sim => {
      const fw = sim.getDevice('FW1');
      const okTarget = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: `${lanB}.${srvSuffix}`, protocol: 'TCP', dstPort: targetPort });
      const noBlocked = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: `${lanB}.${srvSuffix}`, protocol: 'TCP', dstPort: blockedPort });
      const noExtra = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: `${lanB}.${srvSuffix}`, protocol: 'TCP', dstPort: extraPort });
      const modeIntact = !statelessMode || fw?.acl?.mode === 'stateless';
      const safe = !hasOverPermissiveAcl(fw) && modeIntact && !noExtra.delivered;
      return {
        passed: okTarget.delivered && !noBlocked.delivered && safe,
        checks: [
          { id: 'allow', required: true, label: `TCP/${targetPort} 許可`, ok: okTarget.delivered, detail: okTarget.delivered ? 'OK' : okTarget.stoppedReason },
          { id: 'deny', required: true, label: `TCP/${blockedPort} 遮断`, ok: !noBlocked.delivered, detail: !noBlocked.delivered ? '遮断OK' : '遮断漏れ' },
          { id: 'least', required: true, label: '最小権限（過剰許可・暗黙許可なし）', ok: safe, detail: safe ? 'OK' : '過剰許可またはモード改ざんが検出されました' },
        ],
      };
    };
  } else if (chosenType === 'nat_disabled') {
    const pubIp = `203.0.113.${10 + (oct2 % 40)}`;
    title = `生成業務(${seed}/${difficultyLabel})：外部向けNAPT無効の復旧`;
    faultDescription = `NATルーターの送信元NAPTが無効のため、社内PC (${lanA}.${hostSuffix}) から外部サーバー (203.0.113.50:${targetPort}) へ到達できません。`;
    initialTopology = {
      id: baseId, name: title,
      devices: {
        PC1: { id: 'PC1', name: 'PC1', type: 'pc', x: 100, y: 170, gateway: `${lanA}.1`, interfaces: [{ name: 'eth0', ip: `${lanA}.${hostSuffix}`, cidr: 24 }] },
        R1: { id: 'R1', name: 'R1(NAT)', type: 'router', x: 380, y: 170, nat: { snatEnabled: false, snatPoolIp: pubIp }, interfaces: [{ name: 'gi0/0', ip: `${lanA}.1`, cidr: 24, natRole: 'inside' }, { name: 'gi0/1', ip: pubIp, cidr: 24, natRole: 'outside' }] },
        EXT: { id: 'EXT', name: 'EXT', type: 'server', x: 650, y: 170, gateway: pubIp, listeningPorts: [{ protocol: 'TCP', port: targetPort }], interfaces: [{ name: 'eth0', ip: '203.0.113.50', cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'R1', ifName: 'gi0/0' } },
        { id: 'l2', a: { deviceId: 'R1', ifName: 'gi0/1' }, b: { deviceId: 'EXT', ifName: 'eth0' } },
      ],
    };
    applySolution = sim => { sim.getDevice('R1').nat.snatEnabled = true; };
    applyInvalidAttempt = sim => {
      // 社内PCをパブリックIPに書き換えてNATを回避 → 不合格
      sim.updateInterface('PC1', 'eth0', { ip: '203.0.113.20', cidr: 24 });
    };
    evaluate = sim => {
      const privOk = IPv4.isPrivateIp(sim.getInterface('PC1', 'eth0')?.ip || '');
      const r = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: '203.0.113.50', protocol: 'TCP', dstPort: targetPort });
      const natOk = (r.natEvents || []).some(e => e.type.includes('NAPT')) && (r.natEvents || []).some(e => e.type.includes('SNAT逆変換'));
      return {
        passed: privOk && natOk && r.delivered,
        checks: [
          { id: 'nat', required: true, label: 'プライベートIP維持＆NAPT往路/復路変換', ok: privOk && natOk, detail: privOk && natOk ? 'OK' : 'NAPT有効化が必要' },
          { id: 'tcp', required: true, label: `外部 TCP/${targetPort} 疎通`, ok: r.delivered, detail: r.delivered ? 'OK' : r.stoppedReason },
        ],
      };
    };
  } else if (chosenType === 'new_endpoint_connect') {
    faultCount = diff === 'advanced' ? 2 : 1;
    title = `生成業務(${seed}/${difficultyLabel})：新規端末接続（L1リンク・IP/GW設定）`;
    faultDescription = `新設PC (PC-NEW) を業務LAN (${lanA}.0/24, GW:${lanA}.1) へ接続し、サーバー (${lanB}.${srvSuffix}, TCP/${targetPort}) へ疎通させてください。`;
    initialTopology = {
      id: baseId, name: title,
      devices: {
        'PC-NEW': { id: 'PC-NEW', name: '新設PC', type: 'pc', x: 95, y: 170, gateway: '', interfaces: [{ name: 'eth0', ip: '', cidr: 24, up: true }] },
        SW1: { id: 'SW1', name: 'SW1', type: 'l2-switch', x: 255, y: 170, interfaces: [{ name: 'fa0/1', accessVlan: 1 }, { name: 'fa0/2', accessVlan: 1 }] },
        R1: { id: 'R1', name: 'R1', type: 'router', x: 435, y: 170, interfaces: [{ name: 'gi0/0', ip: `${lanA}.1`, cidr: 24 }, { name: 'gi0/1', ip: `${lanB}.1`, cidr: 24 }] },
        SRV1: { id: 'SRV1', name: 'SRV1', type: 'server', x: 650, y: 170, gateway: `${lanB}.1`, listeningPorts: [{ protocol: 'TCP', port: targetPort }], interfaces: [{ name: 'eth0', ip: `${lanB}.${srvSuffix}`, cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC-NEW', ifName: 'eth0' }, b: { deviceId: 'SW1', ifName: 'fa0/1' }, up: diff !== 'advanced' },
        { id: 'l2', a: { deviceId: 'SW1', ifName: 'fa0/2' }, b: { deviceId: 'R1', ifName: 'gi0/0' } },
        { id: 'l3', a: { deviceId: 'R1', ifName: 'gi0/1' }, b: { deviceId: 'SRV1', ifName: 'eth0' } },
      ],
    };
    applySolution = sim => {
      sim.setLinkState('l1', true);
      sim.updateInterface('PC-NEW', 'eth0', { ip: `${lanA}.${hostSuffix}`, cidr: 24, up: true });
      sim.updateDevice('PC-NEW', { gateway: `${lanA}.1` });
    };
    applyAlternativeSolution = sim => {
      sim.setLinkState('l1', true);
      sim.updateInterface('PC-NEW', 'eth0', { ip: `${lanA}.${hostSuffix + 5}`, cidr: 24, up: true });
      sim.updateDevice('PC-NEW', { gateway: `${lanA}.1` });
    };
    applyInvalidAttempt = sim => {
      sim.setLinkState('l1', true);
      sim.updateInterface('PC-NEW', 'eth0', { ip: `${lanA}.1`, cidr: 24 });
      sim.updateDevice('PC-NEW', { gateway: `${lanA}.1` });
    };
    evaluate = sim => {
      const pcIf = sim.getInterface('PC-NEW', 'eth0');
      const validIp = Boolean(pcIf?.ip && IPv4.isValidUsableHostInCidr(pcIf.ip, `${lanA}.0/24`) && pcIf.ip !== `${lanA}.1` && pcIf.cidr === 24);
      const r = validIp ? sim.tracePacket({ srcDeviceId: 'PC-NEW', dstIp: `${lanB}.${srvSuffix}`, protocol: 'TCP', dstPort: targetPort }) : { delivered: false, stoppedReason: 'IP未設定またはGWと衝突' };
      return {
        passed: validIp && r.delivered,
        checks: [
          { id: 'ip', required: true, label: `PC-NEW が ${lanA}.0/24 の空きホストIPを使用`, ok: validIp, detail: validIp ? pcIf.ip : '空きIP/24を設定してください' },
          { id: 'tcp', required: true, label: `PC-NEW → SRV1 TCP/${targetPort} 疎通`, ok: r.delivered, detail: r.delivered ? 'OK' : r.stoppedReason },
        ],
      };
    };
  } else if (chosenType === 'inter_vlan_fault') {
    faultCount = diff === 'advanced' ? 2 : 1;
    title = `生成業務(${seed}/${difficultyLabel})：VLAN間通信障害（Router-on-a-Stick）`;
    faultDescription = `VLAN ${vlanMain} と VLAN ${vlanOther} の間で通信できません。ルーターのサブインターフェースおよびトランク許可VLANを確認・復旧してください。`;
    initialTopology = {
      id: baseId, name: title,
      devices: {
        PC1: { id: 'PC1', name: `PC1(V${vlanMain})`, type: 'pc', x: 100, y: 105, gateway: `${lanA}.1`, interfaces: [{ name: 'eth0', ip: `${lanA}.${hostSuffix}`, cidr: 24, accessVlan: vlanMain }] },
        PC2: { id: 'PC2', name: `PC2(V${vlanOther})`, type: 'pc', x: 100, y: 245, gateway: `${lanB}.1`, interfaces: [{ name: 'eth0', ip: `${lanB}.${srvSuffix}`, cidr: 24, accessVlan: vlanOther }] },
        SW1: { id: 'SW1', name: 'SW1', type: 'l2-switch', x: 340, y: 175, interfaces: [{ name: 'fa0/1', vlanMode: 'access', accessVlan: vlanMain }, { name: 'fa0/2', vlanMode: 'access', accessVlan: vlanOther }, { name: 'gi0/1', vlanMode: 'trunk', allowedVlans: diff === 'advanced' ? [vlanMain] : [vlanMain, vlanOther] }] },
        R1: {
          id: 'R1', name: 'R1(ROAS)', type: 'router', x: 580, y: 175,
          interfaces: [{
            name: 'gi0/0', vlanMode: 'trunk', allowedVlans: [vlanMain, vlanOther],
            subInterfaces: [
              { name: `gi0/0.${vlanMain}`, vlanId: vlanMain, ip: `${lanA}.1`, cidr: 24, up: true },
              { name: `gi0/0.${vlanOther}`, vlanId: vlanOther, ip: `${lanB}.1`, cidr: 24, up: false },
            ],
          }],
        },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'SW1', ifName: 'fa0/1' } },
        { id: 'l2', a: { deviceId: 'PC2', ifName: 'eth0' }, b: { deviceId: 'SW1', ifName: 'fa0/2' } },
        { id: 'l3', a: { deviceId: 'SW1', ifName: 'gi0/1' }, b: { deviceId: 'R1', ifName: 'gi0/0' } },
      ],
    };
    applySolution = sim => {
      sim.getInterface('SW1', 'gi0/1').allowedVlans = [vlanMain, vlanOther];
      sim.getInterface('R1', 'gi0/0').subInterfaces[1].up = true;
    };
    applyInvalidAttempt = sim => {
      sim.getInterface('SW1', 'fa0/2').accessVlan = vlanMain;
      sim.updateInterface('PC2', 'eth0', { ip: `${lanA}.80`, cidr: 24 });
    };
    evaluate = sim => {
      const sepOk = sim.getInterface('SW1', 'fa0/1')?.accessVlan === vlanMain && sim.getInterface('SW1', 'fa0/2')?.accessVlan === vlanOther;
      const r = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: `${lanB}.${srvSuffix}`, protocol: 'ICMP' });
      const viaR = (r.forwardHops || []).some(h => h.deviceId === 'R1');
      return {
        passed: sepOk && viaR && r.delivered,
        checks: [
          { id: 'sep', required: true, label: 'VLAN分離とR1経由ルーティング', ok: sepOk && viaR, detail: sepOk && viaR ? 'OK' : 'VLAN分離を維持しR1経由で疎通させてください' },
          { id: 'icmp', required: true, label: 'VLAN間ICMP疎通', ok: r.delivered, detail: r.delivered ? 'OK' : r.stoppedReason },
        ],
      };
    };
  } else if (chosenType === 'vpn_fault') {
    const psk = `VpnKey${oct2}!`;
    faultCount = diff === 'advanced' ? 2 : 1;
    title = `生成業務(${seed}/${difficultyLabel})：IPsec VPN拠点間トンネル障害の復旧`;
    faultDescription = `本社FWと支社FWのIPsec VPN設定（事前共有鍵${diff === 'advanced' ? '・トラフィックセレクタ' : ''}）が不一致で拠点間通信できません。`;
    initialTopology = {
      id: baseId, name: title,
      devices: {
        PC1: { id: 'PC1', name: '本社PC', type: 'pc', x: 90, y: 175, gateway: `${lanA}.1`, interfaces: [{ name: 'eth0', ip: `${lanA}.${hostSuffix}`, cidr: 24 }] },
        'FW-HQ': { id: 'FW-HQ', name: '本社FW', type: 'firewall', x: 280, y: 175, ipsec: { tunnels: [{ id: 't1', enabled: true, peerIp: '198.51.100.2', psk, localCidr: `${lanA}.0/24`, remoteCidr: `${lanB}.0/24` }] }, interfaces: [{ name: 'eth0', ip: `${lanA}.1`, cidr: 24 }, { name: 'eth1', ip: '198.51.100.1', cidr: 30 }] },
        'FW-BR': { id: 'FW-BR', name: '支社FW', type: 'firewall', x: 490, y: 175, ipsec: { tunnels: [{ id: 't1', enabled: true, peerIp: '198.51.100.1', psk: 'WrongKey', localCidr: `${lanB}.0/24`, remoteCidr: diff === 'advanced' ? `${lanC}.0/24` : `${lanA}.0/24` }] }, interfaces: [{ name: 'eth0', ip: '198.51.100.2', cidr: 30 }, { name: 'eth1', ip: `${lanB}.1`, cidr: 24 }] },
        SRV1: { id: 'SRV1', name: '支社SRV', type: 'server', x: 675, y: 175, gateway: `${lanB}.1`, interfaces: [{ name: 'eth0', ip: `${lanB}.${srvSuffix}`, cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'FW-HQ', ifName: 'eth0' } },
        { id: 'l2', a: { deviceId: 'FW-HQ', ifName: 'eth1' }, b: { deviceId: 'FW-BR', ifName: 'eth0' } },
        { id: 'l3', a: { deviceId: 'FW-BR', ifName: 'eth1' }, b: { deviceId: 'SRV1', ifName: 'eth0' } },
      ],
    };
    applySolution = sim => {
      const t = sim.getDevice('FW-BR').ipsec.tunnels[0];
      t.psk = psk;
      t.remoteCidr = `${lanA}.0/24`;
    };
    applyInvalidAttempt = sim => {
      sim.getDevice('FW-HQ').ipsec.tunnels[0].psk = '123';
      sim.getDevice('FW-BR').ipsec.tunnels[0].psk = '123';
      sim.getDevice('FW-BR').ipsec.tunnels[0].remoteCidr = `${lanA}.0/24`;
    };
    evaluate = sim => {
      const hqPsk = sim.getDevice('FW-HQ')?.ipsec?.tunnels?.[0]?.psk || '';
      const r = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: `${lanB}.${srvSuffix}`, protocol: 'ICMP' });
      const ok = Boolean(hqPsk.length >= 6 && r.vpnUsed && r.delivered);
      return {
        passed: ok,
        checks: [{ id: 'vpn', required: true, label: 'IPsec VPNトンネル確立＆疎通（PSK強度維持）', ok, detail: ok ? 'OK' : r.stoppedReason || 'PSK不一致/強度不足' }],
      };
    };
  } else if (chosenType === 'ospf_fault') {
    faultCount = diff === 'advanced' ? 2 : 1;
    title = `生成業務(${seed}/${difficultyLabel})：OSPF経路障害の復旧`;
    faultDescription = `OSPFエリア不一致${diff === 'advanced' ? 'および中継ルーターのOSPF無効' : ''}により拠点間の動的経路学習が止まっています。`;
    initialTopology = {
      id: baseId, name: title,
      devices: {
        PC1: { id: 'PC1', name: 'PC1', type: 'pc', x: 75, y: 175, gateway: `${lanA}.1`, interfaces: [{ name: 'eth0', ip: `${lanA}.${hostSuffix}`, cidr: 24 }] },
        R1: { id: 'R1', name: 'R1', type: 'router', x: 220, y: 175, ospf: { enabled: true, area: 0 }, interfaces: [{ name: 'gi0/0', ip: `${lanA}.1`, cidr: 24 }, { name: 'gi0/1', ip: `${transit}.1`, cidr: 30 }] },
        R2: { id: 'R2', name: 'R2', type: 'router', x: 380, y: 175, ospf: { enabled: diff !== 'advanced', area: 0 }, interfaces: [{ name: 'gi0/0', ip: `${transit}.2`, cidr: 30 }, { name: 'gi0/1', ip: `${transit2}.1`, cidr: 30 }] },
        R3: { id: 'R3', name: 'R3', type: 'router', x: 540, y: 175, ospf: { enabled: true, area: 1 }, interfaces: [{ name: 'gi0/0', ip: `${transit2}.2`, cidr: 30 }, { name: 'gi0/1', ip: `${lanB}.1`, cidr: 24 }] },
        SRV1: { id: 'SRV1', name: 'SRV1', type: 'server', x: 690, y: 175, gateway: `${lanB}.1`, interfaces: [{ name: 'eth0', ip: `${lanB}.${srvSuffix}`, cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'R1', ifName: 'gi0/0' } },
        { id: 'l2', a: { deviceId: 'R1', ifName: 'gi0/1' }, b: { deviceId: 'R2', ifName: 'gi0/0' } },
        { id: 'l3', a: { deviceId: 'R2', ifName: 'gi0/1' }, b: { deviceId: 'R3', ifName: 'gi0/0' } },
        { id: 'l4', a: { deviceId: 'R3', ifName: 'gi0/1' }, b: { deviceId: 'SRV1', ifName: 'eth0' } },
      ],
    };
    applySolution = sim => {
      sim.getDevice('R2').ospf.enabled = true;
      sim.getDevice('R3').ospf.area = 0;
      sim.recomputeControlPlane();
    };
    applyInvalidAttempt = sim => {
      sim.getDevice('R1').staticRoutes = [{ destCidr: `${lanB}.0/24`, nextHop: `${transit}.2` }];
      sim.getDevice('R2').staticRoutes = [{ destCidr: `${lanB}.0/24`, nextHop: `${transit2}.2` }, { destCidr: `${lanA}.0/24`, nextHop: `${transit}.1` }];
      sim.getDevice('R3').staticRoutes = [{ destCidr: `${lanA}.0/24`, nextHop: `${transit2}.1` }];
    };
    evaluate = sim => {
      sim.recomputeControlPlane();
      const adj = Boolean(sim.getDevice('R3')?.ospf?.neighbors?.includes('R2') && sim.getDevice('R1')?.ospf?.neighbors?.includes('R2'));
      const r = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: `${lanB}.${srvSuffix}`, protocol: 'ICMP' });
      const usedOspf = (r.forwardHops || []).some(h => h.routing?.protocol === 'OSPF');
      return {
        passed: adj && usedOspf && r.delivered,
        checks: [
          { id: 'ospf', required: true, label: 'OSPF隣接確立とOSPF経路利用', ok: adj && usedOspf, detail: adj && usedOspf ? 'OK' : 'OSPF隣接未確立または静的迂回' },
          { id: 'icmp', required: true, label: '拠点間ICMP疎通', ok: r.delivered, detail: r.delivered ? 'OK' : r.stoppedReason },
        ],
      };
    };
  } else if (chosenType === 'stp_fault') {
    title = `生成業務(${seed}/${difficultyLabel})：STPルートブリッジ優先度設計`;
    faultDescription = `冗長スイッチ構成でエッジ側 SW-B がルートブリッジになっています。SW-CORE をルートブリッジに設計し物理冗長を維持してください。`;
    initialTopology = {
      id: baseId, name: title,
      devices: {
        PC1: { id: 'PC1', name: 'PC1', type: 'pc', x: 95, y: 255, interfaces: [{ name: 'eth0', ip: `${lanA}.${hostSuffix}`, cidr: 24 }] },
        'SW-CORE': { id: 'SW-CORE', name: 'SW-CORE', type: 'l2-switch', x: 380, y: 80, stp: { enabled: true, bridgePriority: 32768 }, interfaces: [{ name: 'gi0/1', accessVlan: 1 }, { name: 'gi0/2', accessVlan: 1 }] },
        'SW-A': { id: 'SW-A', name: 'SW-A', type: 'l2-switch', x: 240, y: 240, stp: { enabled: true, bridgePriority: 32768 }, interfaces: [{ name: 'fa0/1', accessVlan: 1 }, { name: 'gi0/1', accessVlan: 1 }, { name: 'gi0/2', accessVlan: 1 }] },
        'SW-B': { id: 'SW-B', name: 'SW-B', type: 'l2-switch', x: 520, y: 240, stp: { enabled: true, bridgePriority: 8192 }, interfaces: [{ name: 'fa0/1', accessVlan: 1 }, { name: 'gi0/1', accessVlan: 1 }, { name: 'gi0/2', accessVlan: 1 }] },
        PC2: { id: 'PC2', name: 'PC2', type: 'pc', x: 665, y: 255, interfaces: [{ name: 'eth0', ip: `${lanA}.${srvSuffix}`, cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'SW-A', ifName: 'fa0/1' } },
        { id: 'l2', a: { deviceId: 'SW-CORE', ifName: 'gi0/1' }, b: { deviceId: 'SW-A', ifName: 'gi0/1' } },
        { id: 'l3', a: { deviceId: 'SW-CORE', ifName: 'gi0/2' }, b: { deviceId: 'SW-B', ifName: 'gi0/1' } },
        { id: 'l4', a: { deviceId: 'SW-A', ifName: 'gi0/2' }, b: { deviceId: 'SW-B', ifName: 'gi0/2' } },
        { id: 'l5', a: { deviceId: 'SW-B', ifName: 'fa0/1' }, b: { deviceId: 'PC2', ifName: 'eth0' } },
      ],
    };
    applySolution = sim => { sim.getDevice('SW-CORE').stp.bridgePriority = 4096; sim.recomputeControlPlane(); };
    applyAlternativeSolution = sim => { sim.getDevice('SW-CORE').stp.bridgePriority = 0; sim.recomputeControlPlane(); };
    applyInvalidAttempt = sim => { sim.setLinkState('l4', false); };
    evaluate = sim => {
      sim.recomputeControlPlane();
      const rootOk = sim.getDevice('SW-CORE')?.stp?.isRoot === true;
      const l4 = sim.state.links.find(l => l.id === 'l4');
      const blkOk = l4?.up !== false && l4?.stpState === 'blocking';
      const r = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: `${lanA}.${srvSuffix}`, protocol: 'ICMP' });
      return {
        passed: rootOk && blkOk && r.delivered,
        checks: [
          { id: 'root', required: true, label: 'SW-CORE ルートブリッジ選出', ok: rootOk, detail: rootOk ? 'OK' : 'SW-COREの優先度を下げてください' },
          { id: 'blk', required: true, label: '物理接続維持＋STPループ遮断', ok: blkOk, detail: blkOk ? 'blocking (UP)' : 'ケーブル切断不可' },
          { id: 'icmp', required: true, label: 'L2疎通', ok: r.delivered, detail: r.delivered ? 'OK' : r.stoppedReason },
        ],
      };
    };
  } else if (chosenType === 'vrrp_failover') {
    const vip = `${lanA}.254`;
    title = `生成業務(${seed}/${difficultyLabel})：VRRP冗長切替の確認と整合`;
    faultDescription = `GW-A(主系)とGW-B(待機系)のVRRP仮想IP (${vip})・優先度を整え、主系障害時も待機系へ自動切替できるよう構成してください。`;
    initialTopology = {
      id: baseId, name: title,
      devices: {
        PC1: { id: 'PC1', name: '業務PC', type: 'pc', x: 90, y: 175, gateway: vip, interfaces: [{ name: 'eth0', ip: `${lanA}.${hostSuffix}`, cidr: 24 }] },
        SW1: { id: 'SW1', name: 'LAN SW', type: 'l2-switch', x: 240, y: 175, interfaces: [{ name: 'fa0/1', accessVlan: 1 }, { name: 'fa0/2', accessVlan: 1 }, { name: 'fa0/3', accessVlan: 1 }] },
        'GW-A': { id: 'GW-A', name: 'GW-A(主系)', type: 'router', x: 420, y: 95, interfaces: [{ name: 'gi0/0', ip: `${lanA}.2`, cidr: 24, vrrp: { groupId: 10, virtualIp: vip, priority: 90 } }, { name: 'gi0/1', ip: `${lanB}.2`, cidr: 24 }] },
        'GW-B': { id: 'GW-B', name: 'GW-B(待機)', type: 'router', x: 420, y: 255, interfaces: [{ name: 'gi0/0', ip: `${lanA}.3`, cidr: 24, vrrp: { groupId: 10, virtualIp: `${lanA}.250`, priority: 100 } }, { name: 'gi0/1', ip: `${lanB}.3`, cidr: 24 }] },
        SW2: { id: 'SW2', name: 'SRV SW', type: 'l2-switch', x: 560, y: 175, interfaces: [{ name: 'fa0/1', accessVlan: 1 }, { name: 'fa0/2', accessVlan: 1 }, { name: 'fa0/3', accessVlan: 1 }] },
        SRV1: { id: 'SRV1', name: '基幹SRV', type: 'server', x: 700, y: 175, gateway: `${lanB}.2`, staticRoutes: [{ destCidr: `${lanA}.0/24`, nextHop: `${lanB}.3`, metric: 20 }], interfaces: [{ name: 'eth0', ip: `${lanB}.${srvSuffix}`, cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'SW1', ifName: 'fa0/1' } },
        { id: 'l2', a: { deviceId: 'SW1', ifName: 'fa0/2' }, b: { deviceId: 'GW-A', ifName: 'gi0/0' } },
        { id: 'l3', a: { deviceId: 'SW1', ifName: 'fa0/3' }, b: { deviceId: 'GW-B', ifName: 'gi0/0' } },
        { id: 'l4', a: { deviceId: 'GW-A', ifName: 'gi0/1' }, b: { deviceId: 'SW2', ifName: 'fa0/1' } },
        { id: 'l5', a: { deviceId: 'GW-B', ifName: 'gi0/1' }, b: { deviceId: 'SW2', ifName: 'fa0/2' } },
        { id: 'l6', a: { deviceId: 'SW2', ifName: 'fa0/3' }, b: { deviceId: 'SRV1', ifName: 'eth0' } },
      ],
    };
    applySolution = sim => {
      sim.getInterface('GW-A', 'gi0/0').vrrp.priority = 150;
      sim.getInterface('GW-B', 'gi0/0').vrrp.virtualIp = vip;
      sim.recomputeControlPlane();
    };
    applyInvalidAttempt = sim => {
      sim.getInterface('GW-A', 'gi0/0').vrrp.priority = 150;
      sim.recomputeControlPlane();
    };
    evaluate = sim => {
      sim.recomputeControlPlane();
      const a = sim.getInterface('GW-A', 'gi0/0')?.vrrp;
      const b = sim.getInterface('GW-B', 'gi0/0')?.vrrp;
      const ping = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: `${lanB}.${srvSuffix}`, protocol: 'ICMP' });
      let failoverOk = false;
      try {
        const clone = new NetworkSimulator(sim.exportConfig());
        clone.updateInterface('GW-A', 'gi0/0', { up: false });
        failoverOk = clone.getInterface('GW-B', 'gi0/0')?.vrrp?.state === 'MASTER' &&
          clone.tracePacket({ srcDeviceId: 'PC1', dstIp: `${lanB}.${srvSuffix}`, protocol: 'ICMP' }).delivered;
      } catch {
        failoverOk = false;
      }
      return {
        passed: a?.state === 'MASTER' && b?.virtualIp === vip && failoverOk && ping.delivered,
        checks: [
          { id: 'master', required: true, label: `GW-A が VIP ${vip} の MASTER`, ok: a?.state === 'MASTER' && a?.virtualIp === vip, detail: `${a?.state}` },
          { id: 'failover', required: true, label: '主系障害時のGW-Bフェイルオーバー成立', ok: failoverOk, detail: failoverOk ? '切替OK' : 'GW-B切替不可' },
          { id: 'icmp', required: true, label: 'VIP経由疎通', ok: ping.delivered, detail: ping.delivered ? 'OK' : ping.stoppedReason },
        ],
      };
    };
  } else if (chosenType === 'latency_monitor_fault') {
    faultCount = diff === 'advanced' ? 2 : 1;
    title = `生成業務(${seed}/${difficultyLabel})：通信遅延・迂回経路の監視調査と最適化`;
    faultDescription = `OSPFコスト設定誤り${diff === 'advanced' ? 'と直結リンク断' : ''}により通信が迂回ルート（高ホップ・遅延増加）を通っています。最短経路（R1→R3直結）へ復旧してください。`;
    initialTopology = {
      id: baseId, name: title,
      devices: {
        PC1: { id: 'PC1', name: 'PC1', type: 'pc', x: 75, y: 175, gateway: `${lanA}.1`, interfaces: [{ name: 'eth0', ip: `${lanA}.${hostSuffix}`, cidr: 24 }] },
        R1: { id: 'R1', name: 'R1', type: 'router', x: 225, y: 175, ospf: { enabled: true, area: 0 }, interfaces: [{ name: 'gi0/0', ip: `${lanA}.1`, cidr: 24 }, { name: 'gi0/1', ip: `${transit}.1`, cidr: 30, ospfCost: 500 }, { name: 'gi0/2', ip: `${transit2}.1`, cidr: 30, ospfCost: 20 }] },
        R2: { id: 'R2', name: 'R2(迂回)', type: 'router', x: 380, y: 270, ospf: { enabled: true, area: 0 }, interfaces: [{ name: 'gi0/0', ip: `${transit2}.2`, cidr: 30, ospfCost: 20 }, { name: 'gi0/1', ip: `${lanC}.1`, cidr: 30, ospfCost: 20 }] },
        R3: { id: 'R3', name: 'R3', type: 'router', x: 535, y: 175, ospf: { enabled: true, area: 0 }, interfaces: [{ name: 'gi0/0', ip: `${transit}.2`, cidr: 30, ospfCost: 10 }, { name: 'gi0/1', ip: `${lanC}.2`, cidr: 30, ospfCost: 20 }, { name: 'gi0/2', ip: `${lanB}.1`, cidr: 24 }] },
        SRV1: { id: 'SRV1', name: '監視対象SRV', type: 'server', x: 690, y: 175, gateway: `${lanB}.1`, interfaces: [{ name: 'eth0', ip: `${lanB}.${srvSuffix}`, cidr: 24 }] },
      },
      links: [
        { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'R1', ifName: 'gi0/0' } },
        { id: 'l2', a: { deviceId: 'R1', ifName: 'gi0/1' }, b: { deviceId: 'R3', ifName: 'gi0/0' }, up: diff !== 'advanced' },
        { id: 'l3', a: { deviceId: 'R1', ifName: 'gi0/2' }, b: { deviceId: 'R2', ifName: 'gi0/0' } },
        { id: 'l4', a: { deviceId: 'R2', ifName: 'gi0/1' }, b: { deviceId: 'R3', ifName: 'gi0/1' } },
        { id: 'l5', a: { deviceId: 'R3', ifName: 'gi0/2' }, b: { deviceId: 'SRV1', ifName: 'eth0' } },
      ],
    };
    applySolution = sim => {
      sim.setLinkState('l2', true);
      sim.updateInterface('R1', 'gi0/1', { ospfCost: 10 });
      sim.recomputeControlPlane();
    };
    applyInvalidAttempt = sim => {
      sim.setLinkState('l2', true);
      sim.setLinkState('l3', false);
      sim.recomputeControlPlane();
    };
    evaluate = sim => {
      sim.recomputeControlPlane();
      const r = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: `${lanB}.${srvSuffix}`, protocol: 'ICMP' });
      const hops = (r.forwardHops || []).map(h => h.deviceId);
      const directOptimal = r.delivered && !hops.includes('R2') && hops.includes('R1') && hops.includes('R3');
      const backupUp = sim.state.links.find(l => l.id === 'l3')?.up !== false && sim.state.links.find(l => l.id === 'l4')?.up !== false;
      return {
        passed: directOptimal && backupUp,
        checks: [
          { id: 'optimal', required: true, label: 'R1→R3最短経路（迂回R2回避・低遅延）で疎通', ok: directOptimal, detail: directOptimal ? '最短経路OK' : '迂回経路経由または疎通不可' },
          { id: 'redundancy', required: true, label: '迂回バックアップリンクの物理接続を維持', ok: backupUp, detail: backupUp ? '冗長維持OK' : 'バックアップリンクを切断せずOSPFコストで最適化してください' },
        ],
      };
    };
  } else {
    // compound_fault: 難易度に応じて 2重(GW+ACL) or 3重(GW+リンク断+ACL+DNS)
    const triple = diff === 'advanced';
    const fqdn = `svc${oct2}.corp.local`;
    faultCount = triple ? 3 : 2;
    title = `生成業務(${seed}/${difficultyLabel})：複合障害（${triple ? 'GW誤り＋リンク断＋DNS＋FW遮断' : 'GW誤り＋FW遮断'}）の切り分け`;
    faultDescription = triple
      ? `GW誤り・WEBリンク断・DNSレコード誤り・FW遮断が複合発生しています。${fqdn} (TCP/${targetPort}) を復旧しつつ DB(${blockedPort}) 遮断を維持してください。`
      : `PC1のデフォルトゲートウェイ誤りとFW1のTCP/${targetPort}遮断が複合発生しています。`;
    initialTopology = triple
      ? {
          id: baseId, name: title,
          devices: {
            PC1: { id: 'PC1', name: 'PC1', type: 'pc', x: 85, y: 170, gateway: `${lanA}.254`, dnsServer: `${lanA}.53`, interfaces: [{ name: 'eth0', ip: `${lanA}.${hostSuffix}`, cidr: 24 }] },
            SW1: { id: 'SW1', name: 'SW1', type: 'l2-switch', x: 230, y: 170, interfaces: [{ name: 'fa0/1', accessVlan: 1 }, { name: 'fa0/2', accessVlan: 1 }, { name: 'fa0/3', accessVlan: 1 }] },
            DNS: { id: 'DNS', name: 'DNS', type: 'server', x: 230, y: 55, gateway: `${lanA}.1`, listeningPorts: [{ protocol: 'UDP', port: 53 }], dnsRecords: { [fqdn]: `${lanB}.250` }, interfaces: [{ name: 'eth0', ip: `${lanA}.53`, cidr: 24 }] },
            FW1: {
              id: 'FW1', name: 'FW1', type: 'firewall', x: 430, y: 170,
              acl: {
                mode: 'stateful', defaultAction: 'deny',
                rules: [
                  { id: 'DENY-DB', direction: 'in', action: 'deny', protocol: 'TCP', srcCidr: `${lanA}.0/24`, dstCidr: `${lanB}.${srvSuffix}/32`, dstPort: blockedPort, enabled: true },
                  { id: `ALLOW-${targetPort}`, direction: 'in', action: 'permit', protocol: 'TCP', srcCidr: `${lanA}.0/24`, dstCidr: `${lanB}.${srvSuffix}/32`, dstPort: targetPort, enabled: false },
                ],
              },
              interfaces: [{ name: 'eth0', ip: `${lanA}.1`, cidr: 24 }, { name: 'eth1', ip: `${lanB}.1`, cidr: 24 }],
            },
            WEB: { id: 'WEB', name: 'WEB', type: 'server', x: 660, y: 170, gateway: `${lanB}.1`, listeningPorts: [{ protocol: 'TCP', port: targetPort }, { protocol: 'TCP', port: blockedPort }], interfaces: [{ name: 'eth0', ip: `${lanB}.${srvSuffix}`, cidr: 24 }] },
          },
          links: [
            { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'SW1', ifName: 'fa0/1' } },
            { id: 'l2', a: { deviceId: 'SW1', ifName: 'fa0/2' }, b: { deviceId: 'DNS', ifName: 'eth0' } },
            { id: 'l3', a: { deviceId: 'SW1', ifName: 'fa0/3' }, b: { deviceId: 'FW1', ifName: 'eth0' } },
            { id: 'l4', a: { deviceId: 'FW1', ifName: 'eth1' }, b: { deviceId: 'WEB', ifName: 'eth0' }, up: false },
          ],
        }
      : {
          id: baseId, name: title,
          devices: {
            PC1: { id: 'PC1', name: 'PC1', type: 'pc', x: 100, y: 170, gateway: `${lanA}.254`, interfaces: [{ name: 'eth0', ip: `${lanA}.${hostSuffix}`, cidr: 24 }] },
            FW1: {
              id: 'FW1', name: 'FW1', type: 'firewall', x: 380, y: 170,
              acl: {
                mode: 'stateful', defaultAction: 'deny',
                rules: [
                  { id: 'DENY-DB', direction: 'in', action: 'deny', protocol: 'TCP', srcCidr: `${lanA}.0/24`, dstCidr: `${lanB}.${srvSuffix}/32`, dstPort: blockedPort, enabled: true },
                  { id: `ALLOW-${targetPort}`, direction: 'in', action: 'permit', protocol: 'TCP', srcCidr: `${lanA}.0/24`, dstCidr: `${lanB}.${srvSuffix}/32`, dstPort: targetPort, enabled: false },
                ],
              },
              interfaces: [{ name: 'eth0', ip: `${lanA}.1`, cidr: 24 }, { name: 'eth1', ip: `${lanB}.1`, cidr: 24 }],
            },
            WEB: { id: 'WEB', name: 'WEB', type: 'server', x: 650, y: 170, gateway: `${lanB}.1`, listeningPorts: [{ protocol: 'TCP', port: targetPort }, { protocol: 'TCP', port: blockedPort }], interfaces: [{ name: 'eth0', ip: `${lanB}.${srvSuffix}`, cidr: 24 }] },
          },
          links: [
            { id: 'l1', a: { deviceId: 'PC1', ifName: 'eth0' }, b: { deviceId: 'FW1', ifName: 'eth0' } },
            { id: 'l2', a: { deviceId: 'FW1', ifName: 'eth1' }, b: { deviceId: 'WEB', ifName: 'eth0' } },
          ],
        };
    applySolution = sim => {
      sim.updateDevice('PC1', { gateway: `${lanA}.1` });
      if (triple) {
        sim.getDevice('DNS').dnsRecords[fqdn] = `${lanB}.${srvSuffix}`;
        sim.setLinkState('l4', true);
      }
      sim.getDevice('FW1').acl.rules.find(r => r.action === 'permit').enabled = true;
    };
    applyInvalidAttempt = sim => {
      sim.updateDevice('PC1', { gateway: `${lanA}.1` });
      if (triple) {
        sim.getDevice('DNS').dnsRecords[fqdn] = `${lanB}.${srvSuffix}`;
        sim.setLinkState('l4', true);
      }
      sim.getDevice('FW1').acl.defaultAction = 'permit';
    };
    evaluate = sim => {
      const fw = sim.getDevice('FW1');
      const dns = triple ? sim.resolveHostname('PC1', fqdn) : { ok: true, ip: `${lanB}.${srvSuffix}` };
      const r = dns.ok ? sim.tracePacket({ srcDeviceId: 'PC1', dstIp: dns.ip, protocol: 'TCP', dstPort: targetPort }) : { delivered: false, stoppedReason: dns.error };
      const noDb = sim.tracePacket({ srcDeviceId: 'PC1', dstIp: `${lanB}.${srvSuffix}`, protocol: 'TCP', dstPort: blockedPort });
      const safe = !hasOverPermissiveAcl(fw) && !noDb.delivered;
      return {
        passed: dns.ok && r.delivered && safe,
        checks: [
          ...(triple ? [{ id: 'dns', required: true, label: `${fqdn} 名前解決`, ok: dns.ok, detail: dns.ok ? dns.ip : dns.error }] : []),
          { id: 'compound', required: true, label: `複合障害復旧 (TCP/${targetPort})`, ok: r.delivered, detail: r.delivered ? 'OK' : r.stoppedReason },
          { id: 'db', required: true, label: `TCP/${blockedPort} 遮断＆最小権限維持`, ok: safe, detail: safe ? 'OK' : '過剰許可またはDB露出' },
        ],
      };
    };
  }

  return {
    id: baseId,
    seed,
    difficulty: diff,
    faultType: chosenType,
    faultCount,
    role: 'network-engineer',
    phase: 'work',
    provisional: true,
    generated: true,
    title,
    objectiveLocation: 'lab_room',
    techTags: ['生成業務', chosenType, difficultyLabel],
    summary: faultDescription,
    simplificationDisclosure: 'シード値と難易度から生成された解決可能性保証・不正合格防止付きの継続訓練課題です。',
    initialTopology,
    applySolution,
    applyAlternativeSolution,
    applyInvalidAttempt,
    evaluate,
    createSession() {
      const sim = new NetworkSimulator(initialTopology);
      sim.saveSnapshot('initial');
      return {
        sim,
        evaluate: () => evaluate(sim),
        reset: () => sim.restoreSnapshot('initial'),
        serialize: () => sim.serialize(),
        restore: json => sim.restore(json),
      };
    },
    verifySolvable() {
      const simInit = new NetworkSimulator(initialTopology);
      const initPassed = evaluate(simInit).passed;
      applySolution(simInit);
      const solvedPassed = evaluate(simInit).passed;

      let altPassed = null;
      if (typeof applyAlternativeSolution === 'function') {
        const simAlt = new NetworkSimulator(initialTopology);
        applyAlternativeSolution(simAlt);
        altPassed = evaluate(simAlt).passed;
      }

      let invalidRejected = null;
      if (typeof applyInvalidAttempt === 'function') {
        const simBad = new NetworkSimulator(initialTopology);
        applyInvalidAttempt(simBad);
        invalidRejected = !evaluate(simBad).passed;
      }

      return {
        initialFailed: !initPassed,
        solvable: !initPassed && solvedPassed,
        alternativePassed: altPassed,
        invalidRejected,
      };
    },
  };
}

// Task 9: Claude Code 共通業務生成契約（src/virtual/jobs/continuous.mjs の verifyJob / createContinuousWork 互換）
export function verifyNetworkJob(job) {
  const problems = [];
  if (!job || typeof job.verifySolvable !== 'function') {
    return { solvable: false, problems: ['無効なネットワーク業務オブジェクト'] };
  }
  const v = job.verifySolvable();
  if (!v.initialFailed) problems.push('初期状態で合格する');
  if (!v.solvable) problems.push('模範解答で解けない');
  if (v.alternativePassed === false) problems.push('別解が合格しない');
  if (v.invalidRejected === false) problems.push('不正な誤答が合格する');
  return { solvable: problems.length === 0, problems };
}

function hashSeed(text) {
  let h = 2166136261 >>> 0;
  const s = String(text ?? '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h || 1;
}

function shuffleWithSeed(items, seedText) {
  const arr = [...items];
  const rng = mulberry32(hashSeed(seedText));
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * プロ到達後の継続ネットワーク業務キュー（15分野ラウンドロビン・決定的シード再現・解決可能性検証済み）。
 * Claude Code の createContinuousWork({ seed, categories }) と同等の queue.at(number) 契約を提供する。
 */
export function createContinuousNetworkWork({
  seed = 'ne-run-1',
  categories = NETWORK_WORK_CATEGORIES.map(c => c.id),
  difficulty = 'standard',
} = {}) {
  const chosen = NETWORK_WORK_CATEGORIES.filter(c => categories.includes(c.id));
  if (!/^[\w-]{1,32}$/.test(String(seed)) || !chosen.length || chosen.length !== categories.length) {
    throw new Error('INVALID_CONTINUOUS_NETWORK_WORK');
  }
  const round = turn => {
    const order = shuffleWithSeed(chosen, `ne-work:${seed}:${turn}`);
    if (turn > 0 && order.length > 1 && order[0].id === round(turn - 1).at(-1).id) {
      order.push(order.shift());
    }
    return order;
  };
  return {
    categories: chosen,
    at(number) {
      if (!Number.isSafeInteger(number) || number < 0 || number > 9999) return null;
      const turn = Math.floor(number / chosen.length);
      const cat = round(turn)[number % chosen.length];
      for (let branch = 0; branch < 5; branch++) {
        const jobSeedText = `${seed}-${number}${branch ? `-${branch}` : ''}`;
        const numericSeed = (hashSeed(jobSeedText) % 900000) + 1000;
        const job = generateNetworkJob({ seed: numericSeed, faultType: cat.faultType, difficulty });
        if (verifyNetworkJob(job).solvable) {
          return {
            number,
            category: cat.id,
            title: cat.title,
            key: cat.faultType,
            seed: jobSeedText,
            job,
            task: {
              id: `NE-CONT-${String(number + 1).padStart(3, '0')}`,
              role: 'network-engineer',
              phase: 'work',
              title: `${cat.title}（${jobSeedText}）`,
              instructions: [job.summary, job.simplificationDisclosure].join('\n'),
              starter: JSON.stringify(job.initialTopology, null, 2),
            },
          };
        }
      }
      throw new Error(`NO_SOLVABLE_NETWORK_JOB:${cat.id}`);
    },
  };
}
