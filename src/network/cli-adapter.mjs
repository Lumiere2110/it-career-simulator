// Claude Code 仮想ターミナル (src/virtual/runtime.mjs) 接続用 NetworkProvider アダプター
// ターミナル本体を変更せず、createRuntime({ scenarios, network: createNetworkCliProvider() }) で接続可能。
import { isValidIPv4 } from './ipv4.mjs';
import { validateNetworkState } from './model.mjs';
import { NetworkSimulator } from './simulator.mjs';

const HOST_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

function normalizeHost(text) {
  if (typeof text !== 'string') return null;
  const host = text.toLowerCase();
  const labels = host.split('.');
  return host.length <= 253 && labels.every(l => HOST_LABEL.test(l)) && !/^\d+$/.test(labels.at(-1))
    ? host
    : null;
}

function getSourceId(sim, definition, explicitDevice) {
  if (explicitDevice && sim.getDevice(explicitDevice)) return explicitDevice;
  if (definition?.sourceDeviceId && sim.getDevice(definition.sourceDeviceId)) return definition.sourceDeviceId;
  const pc = Object.values(sim.state.devices).find(d => d.type === 'pc');
  return pc?.id || Object.keys(sim.state.devices)[0] || null;
}

export function createNetworkCliProvider() {
  return {
    id: 'antigravity-network-v1',
    commands: {
      ping: 'ping <host|ipv4>  ICMP疎通（往路・復路）を確認',
      traceroute: 'traceroute <host|ipv4>  ホップごとのパケット経路を確認',
      tracert: 'tracert <host|ipv4>  ホップごとのパケット経路を確認（Windows形式）',
      ip: 'ip addr | ip route [device]  インターフェースやルーティング表を確認',
      arp: 'arp [-a] [device]  ARPテーブルを確認',
      nslookup: 'nslookup <host>  DNS名前解決を確認',
      dig: 'dig <host>  DNSレコードを詳細確認',
      show: 'show interfaces|ip-route|vlan|acl|mac [device]  仮想機器の状態を確認',
      resolve: 'resolve <host>  仮想名簿/DNSから名前を解決（v1互換）',
      'tcp-check': 'tcp-check <host|ipv4> <port>  TCPポート到達性を確認（v1互換）',
    },

    create(definition) {
      if (definition?.topology) {
        const sim = new NetworkSimulator(definition.topology);
        return { topology: sim.exportConfig() };
      }
      return {};
    },

    validate(state, definition) {
      if (!state || typeof state !== 'object') return false;
      if (definition?.topology) {
        return validateNetworkState(state.topology);
      }
      return Object.keys(state).length === 0;
    },

    execute({ name, args = [], state = {}, definition = {} }) {
      // トポロジーを持たない簡易v1フィクスチャ互換
      if (!state.topology && !definition.topology) {
        if (name === 'resolve' || name === 'tcp-check') {
          return executeLegacyFixture(name, args, definition);
        }
        return { code: 'UNSUPPORTED_COMMAND', stdout: `${name}: ネットワークトポロジーが定義されていません\n`, exitCode: 1 };
      }

      const sim = new NetworkSimulator(state.topology || definition.topology);
      const srcId = getSourceId(sim, definition);

      if (name === 'ping') {
        if (args.length !== 1) return { code: 'INVALID_ARGUMENT' };
        const target = args[0];
        const dns = isValidIPv4(target) ? { ok: true, ip: target } : sim.resolveHostname(srcId, target);
        if (!dns.ok) {
          return {
            code: 'OK',
            data: { target, outcome: 'unknown_host', delivered: false, reason: dns.error },
            stdout: `ping: ${target}: ${dns.error}\n`,
            exitCode: 1,
            observations: [{ kind: 'ping', target, port: null, outcome: 'unknown_host' }],
          };
        }
        const trace = sim.tracePacket({ srcDeviceId: srcId, dstIp: dns.ip, protocol: 'ICMP' });
        const outcome = trace.delivered ? 'reachable' : 'unreachable';
        const stdout = trace.delivered
          ? `PING ${target} (${dns.ip}) from ${srcId}: 64 bytes ttl=62 time=1.8 ms (往路${trace.forwardHops.length}ホップ / 復路${trace.returnHops.length}ホップ)\n`
          : `PING ${target} (${dns.ip}) from ${srcId}: 到達不可 [${trace.stoppedAtDevice} / ${trace.layer}] ${trace.stoppedReason}\n`;
        return {
          code: 'OK',
          data: { target, address: dns.ip, delivered: trace.delivered, outcome, trace },
          stdout,
          exitCode: trace.delivered ? 0 : 1,
          observations: [{ kind: 'ping', target: dns.ip, port: null, outcome }],
        };
      }

      if (name === 'traceroute' || name === 'tracert') {
        if (args.length !== 1) return { code: 'INVALID_ARGUMENT' };
        const target = args[0];
        const dns = isValidIPv4(target) ? { ok: true, ip: target } : sim.resolveHostname(srcId, target);
        if (!dns.ok) {
          return { code: 'OK', data: { target, error: dns.error }, stdout: `${name}: ${dns.error}\n`, exitCode: 1, observations: [] };
        }
        const trace = sim.tracePacket({ srcDeviceId: srcId, dstIp: dns.ip, protocol: 'ICMP' });
        const lines = trace.forwardHops.map((h, i) => ` ${i + 1}  ${h.deviceId} (${h.layer})  ${h.action} — ${h.detail}`);
        if (!trace.delivered) lines.push(` ! 停止 [${trace.stoppedAtDevice}]: ${trace.stoppedReason}`);
        return {
          code: 'OK',
          data: { target, address: dns.ip, delivered: trace.delivered, hops: trace.forwardHops, returnHops: trace.returnHops },
          stdout: lines.join('\n') + '\n',
          exitCode: trace.delivered ? 0 : 1,
          observations: [],
        };
      }

      if (name === 'ip') {
        const sub = args[0];
        if (!sub) return { code: 'INVALID_ARGUMENT' };
        const devId = getSourceId(sim, definition, args[1]);
        const dev = sim.getDevice(devId);
        if (sub === 'addr' || sub === 'a') {
          const lines = sim.getAllInterfaces(dev).map(
            i => `${i.name}: <${i.up !== false ? 'UP' : 'DOWN'}> mac ${i.mac} inet ${i.ip || '未割当'}/${i.cidr || 0}`,
          );
          lines.push(`default via ${dev.gateway || '未設定'} dns ${dev.dnsServer || '未設定'}`);
          return { code: 'OK', data: { deviceId: dev.id, interfaces: dev.interfaces, gateway: dev.gateway }, stdout: lines.join('\n') + '\n', exitCode: 0, observations: [] };
        }
        if (sub === 'route' || sub === 'r') {
          const rts = sim.getRoutingTable(dev.id);
          const lines = rts.map(r => `${r.destCidr} via ${r.nextHop} proto ${r.protocol} metric ${r.metric}`);
          return { code: 'OK', data: { deviceId: dev.id, routes: rts }, stdout: (lines.join('\n') || '(経路なし)') + '\n', exitCode: 0, observations: [] };
        }
        return { code: 'UNSUPPORTED_COMMAND', stdout: `ip: 未対応のサブコマンド '${sub}'（対応: ip addr, ip route）\n`, exitCode: 1 };
      }

      if (name === 'arp') {
        const argDev = args.find(a => !a.startsWith('-'));
        const devId = getSourceId(sim, definition, argDev);
        const dev = sim.getDevice(devId);
        const lines = (dev?.arpTable || []).map(a => `? (${a.ip}) at ${a.mac} on ${a.iface}`);
        return {
          code: 'OK',
          data: { deviceId: devId, arpTable: dev?.arpTable || [] },
          stdout: (lines.join('\n') || '(ARPエントリなし)') + '\n',
          exitCode: 0,
          observations: [],
        };
      }

      if (name === 'nslookup' || name === 'dig' || name === 'resolve') {
        if (args.length !== 1) return { code: 'INVALID_ARGUMENT' };
        const host = normalizeHost(args[0]);
        if (!host) return { code: 'INVALID_ARGUMENT' };
        const res = sim.resolveHostname(srcId, host);
        const outcome = res.ok ? 'resolved' : 'unknown_host';
        const stdout = res.ok
          ? name === 'dig'
            ? `;; ANSWER SECTION:\n${host}. 300 IN A ${res.ip}\n;; SERVER: ${res.dnsServer || 'local'}\n`
            : `Server: ${res.dnsServer || 'local'}\nName: ${host}\nAddress: ${res.ip}\n`
          : `${name}: ${res.error}\n`;
        return {
          code: 'OK',
          data: { host, outcome, address: res.ok ? res.ip : null },
          stdout,
          exitCode: res.ok ? 0 : 1,
          observations: [{ kind: 'resolve', target: host, port: null, outcome }],
        };
      }

      if (name === 'tcp-check') {
        if (args.length !== 2 || !/^[1-9]\d{0,4}$/.test(args[1]) || Number(args[1]) > 65535) {
          return { code: 'INVALID_ARGUMENT' };
        }
        const port = Number(args[1]);
        const literal = isValidIPv4(args[0]);
        const host = literal ? args[0] : normalizeHost(args[0]);
        if (!host) return { code: 'INVALID_ARGUMENT' };
        const dns = literal ? { ok: true, ip: host } : sim.resolveHostname(srcId, host);
        if (!dns.ok) {
          return {
            code: 'OK',
            data: { outcome: 'unknown_host', address: null, port },
            stdout: `${host} ${port} unknown_host\n`,
            exitCode: 1,
            observations: [{ kind: 'tcp-check', target: host, port, outcome: 'unknown_host' }],
          };
        }
        const trace = sim.tracePacket({ srcDeviceId: srcId, dstIp: dns.ip, protocol: 'TCP', dstPort: port });
        const outcome = trace.delivered ? 'open' : trace.layer === 'L4' ? 'refused' : 'unreachable';
        return {
          code: 'OK',
          data: { outcome, address: dns.ip, port, reason: trace.stoppedReason },
          stdout: `${dns.ip} ${port} ${outcome}${trace.stoppedReason ? ' (' + trace.stoppedReason + ')' : ''}\n`,
          exitCode: outcome === 'open' ? 0 : 1,
          observations: [{ kind: 'tcp-check', target: dns.ip, port, outcome }],
        };
      }

      if (name === 'show') {
        const what = args[0];
        if (!what) return { code: 'INVALID_ARGUMENT' };
        const devId = getSourceId(sim, definition, args[1] === 'route' ? args[2] : args[1]);
        const dev = sim.getDevice(devId);
        if (what === 'interfaces' || what === 'if') {
          const lines = sim.getAllInterfaces(dev).map(
            i => `${i.name}  state=${i.up !== false ? 'UP' : 'DOWN'}  ip=${i.ip || '-'}/${i.cidr || 0}  vlan=${i.vlanMode}:${i.vlanMode === 'trunk' ? (i.allowedVlans || []).join(',') : i.accessVlan}`,
          );
          return { code: 'OK', data: { deviceId: dev.id, interfaces: dev.interfaces }, stdout: lines.join('\n') + '\n', exitCode: 0, observations: [] };
        }
        if (what === 'ip-route' || (what === 'ip' && args[1] === 'route')) {
          const rts = sim.getRoutingTable(dev.id);
          return { code: 'OK', data: { deviceId: dev.id, routes: rts }, stdout: rts.map(r => `${r.protocol} ${r.destCidr} via ${r.nextHop}`).join('\n') + '\n', exitCode: 0, observations: [] };
        }
        if (what === 'vlan') {
          const switches = Object.values(sim.state.devices).filter(d => d.type === 'l2-switch' || d.type === 'l3-switch');
          const lines = switches.flatMap(sw =>
            (sw.interfaces || []).map(i => `${sw.id} ${i.name} mode=${i.vlanMode} access=${i.accessVlan} allowed=${(i.allowedVlans || []).join(',')}`),
          );
          return { code: 'OK', data: { vlans: lines }, stdout: (lines.join('\n') || '(VLAN設定なし)') + '\n', exitCode: 0, observations: [] };
        }
        if (what === 'acl') {
          const aclDevs = Object.values(sim.state.devices).filter(d => d.acl);
          const lines = aclDevs.flatMap(d => [
            `[${d.id}] mode=${d.acl.mode} default=${d.acl.defaultAction || 'deny'}`,
            ...d.acl.rules.map((r, i) => `  #${i + 1} ${r.id} ${r.enabled === false ? '(OFF)' : '(ON)'} ${r.action} ${r.protocol} ${r.srcCidr} -> ${r.dstCidr} dstPort=${r.dstPort ?? 'any'}`),
          ]);
          return { code: 'OK', data: { acls: lines }, stdout: (lines.join('\n') || '(ACL設定なし)') + '\n', exitCode: 0, observations: [] };
        }
        if (what === 'mac') {
          const switches = Object.values(sim.state.devices).filter(d => d.macTable?.length);
          const lines = switches.flatMap(sw => sw.macTable.map(m => `${sw.id} VLAN${m.vlan} ${m.mac} -> ${m.port} (${m.deviceId})`));
          return { code: 'OK', data: { macs: lines }, stdout: (lines.join('\n') || '(MAC学習エントリなし)') + '\n', exitCode: 0, observations: [] };
        }
        return { code: 'UNSUPPORTED_COMMAND', stdout: `show: 未対応の項目 '${what}'（対応: interfaces, ip-route, vlan, acl, mac）\n`, exitCode: 1 };
      }

      return { code: 'UNSUPPORTED_COMMAND', stdout: `${name}: 未対応のネットワークコマンドです\n`, exitCode: 1 };
    },
  };
}

function executeLegacyFixture(name, args, definition) {
  const hosts = definition.hosts || {};
  const reachable = definition.reachable || [];
  const services = definition.services || [];
  if (name === 'resolve') {
    const host = args.length === 1 ? normalizeHost(args[0]) : null;
    if (!host) return { code: 'INVALID_ARGUMENT' };
    const address = Object.hasOwn(hosts, host) ? hosts[host] : null;
    const outcome = address ? 'resolved' : 'unknown_host';
    return {
      code: 'OK',
      data: { host, outcome, address },
      stdout: address ? `${host} ${address}\n` : `${host}: unknown host\n`,
      exitCode: address ? 0 : 1,
      observations: [{ kind: 'resolve', target: host, port: null, outcome }],
    };
  }
  if (args.length !== 2 || !/^[1-9]\d{0,4}$/.test(args[1]) || Number(args[1]) > 65535) {
    return { code: 'INVALID_ARGUMENT' };
  }
  const port = Number(args[1]);
  const literal = isValidIPv4(args[0]);
  const host = literal ? args[0] : normalizeHost(args[0]);
  if (!host) return { code: 'INVALID_ARGUMENT' };
  const address = literal ? host : Object.hasOwn(hosts, host) ? hosts[host] : null;
  const outcome =
    address === null
      ? 'unknown_host'
      : !reachable.includes(address)
      ? 'unreachable'
      : services.some(s => s.address === address && s.port === port)
      ? 'open'
      : 'refused';
  return {
    code: 'OK',
    data: { outcome, address, port },
    stdout: `${address ?? host} ${port} ${outcome}\n`,
    exitCode: outcome === 'open' ? 0 : 1,
    observations: [{ kind: 'tcp-check', target: address ?? host, port, outcome }],
  };
}
