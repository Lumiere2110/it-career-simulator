// ゲーム内完結 独立ネットワークシミュレーションエンジン（外部通信ゼロ）
import * as IPv4 from './ipv4.mjs';
import {
  createDevice,
  createNetworkState,
  EDUCATIONAL_MODEL_LIMITATIONS,
  isL2Switch,
  restoreNetworkState,
  serializeNetworkState,
} from './model.mjs';

export { EDUCATIONAL_MODEL_LIMITATIONS };

const DEFAULT_TTL = 16;

export class NetworkSimulator {
  constructor(initialState) {
    this.state = createNetworkState();
    if (initialState) this.loadState(initialState);
  }

  loadState(rawState) {
    this.state = createNetworkState(rawState);
    this.recomputeControlPlane();
  }

  exportConfig() {
    return structuredClone({
      schemaVersion: this.state.schemaVersion,
      id: this.state.id,
      name: this.state.name,
      devices: this.state.devices,
      links: this.state.links,
      ipLedger: this.state.ipLedger,
      faults: this.state.faults,
    });
  }

  serialize() {
    return serializeNetworkState(this.state);
  }

  restore(json) {
    this.state = restoreNetworkState(json);
    this.recomputeControlPlane();
  }

  saveSnapshot(name = 'startup-config') {
    this.state.snapshots[name] = this.exportConfig();
    return name;
  }

  restoreSnapshot(name = 'startup-config') {
    if (!this.state.snapshots[name]) return false;
    const saved = structuredClone(this.state.snapshots);
    this.loadState(saved[name]);
    this.state.snapshots = saved;
    return true;
  }

  // --- 構成編集API（Task 12: 機器配置/移動/接続/削除/リネーム） ---
  addDevice(spec) {
    const dev = createDevice(spec);
    if (this.state.devices[dev.id]) throw new Error(`DUPLICATE_DEVICE:${dev.id}`);
    this.state.devices[dev.id] = dev;
    this.recomputeControlPlane();
    return dev;
  }

  moveDevice(deviceId, x, y) {
    const dev = this.getDevice(deviceId);
    if (!dev) return false;
    dev.x = Math.round(x);
    dev.y = Math.round(y);
    return true;
  }

  renameDevice(deviceId, newName) {
    const dev = this.getDevice(deviceId);
    if (!dev || !String(newName || '').trim()) return false;
    dev.name = String(newName).trim();
    return true;
  }

  connectCable(aDeviceId, aIfName, bDeviceId, bIfName, linkId) {
    const ifA = this.getInterface(aDeviceId, aIfName);
    const ifB = this.getInterface(bDeviceId, bIfName);
    if (!ifA || !ifB) return { ok: false, error: 'PORT_NOT_FOUND' };
    if (aDeviceId === bDeviceId && aIfName === bIfName) return { ok: false, error: 'SELF_LOOP' };
    if (this.getLinkForPort(aDeviceId, aIfName) || this.getLinkForPort(bDeviceId, bIfName)) {
      return { ok: false, error: 'PORT_ALREADY_CONNECTED' };
    }
    const id = linkId || `link-${this.state.links.length + 1}-${Date.now().toString(36).slice(-3)}`;
    const link = {
      id,
      a: { deviceId: aDeviceId, ifName: aIfName },
      b: { deviceId: bDeviceId, ifName: bIfName },
      up: true,
      stpState: 'forwarding',
    };
    this.state.links.push(link);
    this.recomputeControlPlane();
    return { ok: true, link };
  }

  disconnectCable(linkId) {
    const idx = this.state.links.findIndex(l => l.id === linkId);
    if (idx === -1) return false;
    this.state.links.splice(idx, 1);
    this.recomputeControlPlane();
    return true;
  }

  getDevice(id) {
    return this.state.devices[id] || null;
  }

  getInterface(deviceId, ifName) {
    const dev = this.getDevice(deviceId);
    return dev?.interfaces?.find(i => i.name === ifName) || null;
  }

  getAllInterfaces(device) {
    const list = [];
    for (const iface of device?.interfaces || []) {
      list.push(iface);
      for (const sub of iface.subInterfaces || []) {
        list.push({
          ...sub,
          parentName: iface.name,
          mac: sub.mac || iface.mac,
          up: iface.up !== false && sub.up !== false,
          isSubInterface: true,
        });
      }
    }
    return list;
  }

  getLinkForPort(deviceId, ifName) {
    return (
      this.state.links.find(
        l =>
          (l.a.deviceId === deviceId && l.a.ifName === ifName) ||
          (l.b.deviceId === deviceId && l.b.ifName === ifName),
      ) || null
    );
  }

  getPeerPort(deviceId, ifName) {
    const link = this.getLinkForPort(deviceId, ifName);
    if (!link || link.up === false) return null;
    const peer = link.a.deviceId === deviceId && link.a.ifName === ifName ? link.b : link.a;
    const peerIface = this.getInterface(peer.deviceId, peer.ifName);
    if (!peerIface || peerIface.up === false) return null;
    return { ...peer, link, iface: peerIface };
  }

  recomputeControlPlane() {
    this._computeStp();
    this._computeVrrp();
    this._computeDhcp();
    this._computeOspf();
    this._computeArpAndMacTables();
  }

  _computeStp() {
    const switches = Object.values(this.state.devices).filter(
      d => (isL2Switch(d) || d.type === 'l3-switch') && d.stp?.enabled,
    );
    for (const link of this.state.links) link.stpState = 'forwarding';
    if (switches.length < 2) {
      switches.forEach(s => {
        s.stp.isRoot = true;
        s.stp.rootBridgeId = s.id;
      });
      return;
    }

    switches.sort((a, b) => {
      const pa = a.stp.bridgePriority ?? 32768;
      const pb = b.stp.bridgePriority ?? 32768;
      return pa !== pb ? pa - pb : a.id.localeCompare(b.id);
    });
    const root = switches[0];
    switches.forEach(s => {
      s.stp.isRoot = s.id === root.id;
      s.stp.rootBridgeId = root.id;
    });

    const visited = new Set([root.id]);
    const queue = [root.id];
    const treeLinks = new Set();
    while (queue.length) {
      const currId = queue.shift();
      for (const link of this.state.links) {
        if (link.up === false) continue;
        if (link.a.deviceId !== currId && link.b.deviceId !== currId) continue;
        const otherId = link.a.deviceId === currId ? link.b.deviceId : link.a.deviceId;
        const other = this.getDevice(otherId);
        if (!other || !other.stp?.enabled) continue;
        const ifA = this.getInterface(link.a.deviceId, link.a.ifName);
        const ifB = this.getInterface(link.b.deviceId, link.b.ifName);
        if (!ifA || !ifB || ifA.up === false || ifB.up === false) continue;
        if (!visited.has(otherId)) {
          visited.add(otherId);
          treeLinks.add(link.id);
          queue.push(otherId);
        }
      }
    }

    for (const link of this.state.links) {
      const a = this.getDevice(link.a.deviceId);
      const b = this.getDevice(link.b.deviceId);
      if (a?.stp?.enabled && b?.stp?.enabled && link.up !== false && !treeLinks.has(link.id)) {
        link.stpState = 'blocking';
      }
    }
  }

  _computeVrrp() {
    const groups = new Map();
    for (const dev of Object.values(this.state.devices)) {
      for (const iface of dev.interfaces || []) {
        if (iface.vrrp?.groupId != null) {
          const gid = iface.vrrp.groupId;
          if (!groups.has(gid)) groups.set(gid, []);
          const link = this.getLinkForPort(dev.id, iface.name);
          const active = dev.up !== false && iface.up !== false && (!link || link.up !== false);
          groups.get(gid).push({ dev, iface, active });
        }
      }
    }
    for (const members of groups.values()) {
      const activeMembers = members.filter(m => m.active);
      activeMembers.sort((a, b) => (b.iface.vrrp.priority || 100) - (a.iface.vrrp.priority || 100));
      for (const m of members) {
        m.iface.vrrp.state = !m.active ? 'INIT' : activeMembers[0] === m ? 'MASTER' : 'BACKUP';
      }
    }
  }

  _computeDhcp() {
    const dhcpServers = Object.values(this.state.devices).filter(d => d.dhcpServer?.enabled);
    for (const dev of Object.values(this.state.devices)) {
      for (const iface of dev.interfaces || []) {
        if (!iface.dhcpClient) continue;
        const link = this.getLinkForPort(dev.id, iface.name);
        if (iface.up === false || !link || link.up === false) {
          iface.ip = '';
          iface.cidr = 0;
          dev.gateway = '';
          iface.dhcpLeaseStatus = 'リンクダウンのためDHCP取得不可';
          continue;
        }
        const peers = this.getL2ReachableEndpoints(dev.id, iface.name, iface.accessVlan || 1);
        const srv = dhcpServers.find(s => peers.some(p => p.deviceId === s.id));
        if (!srv) {
          iface.ip = '';
          iface.cidr = 0;
          dev.gateway = '';
          iface.dhcpLeaseStatus = 'DHCPサーバー未応答（停止または到達不可）';
          continue;
        }
        const pool = srv.dhcpServer;
        if (!IPv4.isValidIPv4(pool.rangeStart) || !IPv4.isValidIPv4(pool.rangeEnd)) {
          iface.dhcpLeaseStatus = 'DHCPプール範囲設定が不正';
          continue;
        }
        const startInt = IPv4.ipToInt(pool.rangeStart);
        const endInt = IPv4.ipToInt(pool.rangeEnd);
        const used = new Set(
          Object.values(this.state.devices)
            .flatMap(d => this.getAllInterfaces(d))
            .filter(i => i !== iface && i.ip)
            .map(i => i.ip),
        );
        let assigned = '';
        for (let cur = startInt; cur <= endInt; cur++) {
          const candidate = IPv4.intToIp(cur);
          if (!used.has(candidate)) {
            assigned = candidate;
            break;
          }
        }
        if (assigned) {
          iface.ip = assigned;
          iface.cidr = pool.cidr;
          dev.gateway = pool.gateway || '';
          if (pool.dns) dev.dnsServer = pool.dns;
          iface.dhcpLeaseStatus = `リース済 (${assigned}/${pool.cidr}, GW: ${pool.gateway || 'なし'})`;
        } else {
          iface.dhcpLeaseStatus = 'DHCPプール枯渇';
        }
      }
    }
  }

  _computeOspf() {
    const routers = Object.values(this.state.devices).filter(
      d => ['router', 'firewall', 'l3-switch'].includes(d.type) && d.ospf?.enabled,
    );
    for (const dev of Object.values(this.state.devices)) {
      dev.ospfRoutes = [];
      if (dev.ospf) dev.ospf.neighbors = [];
    }
    if (routers.length < 2) return;

    const adj = new Map(routers.map(r => [r.id, []]));
    for (const r of routers) {
      for (const iface of this.getAllInterfaces(r)) {
        if (!iface.ip || !iface.cidr || iface.up === false) continue;
        const phys = iface.parentName || iface.name;
        const vlan = iface.vlanId || iface.sviVlanId || iface.accessVlan || 1;
        const peers = this.getL2ReachableEndpoints(r.id, phys, vlan);
        for (const p of peers) {
          const peerDev = this.getDevice(p.deviceId);
          if (!peerDev?.ospf?.enabled || peerDev.ospf.area !== r.ospf.area) continue;
          const peerIf = this.getAllInterfaces(peerDev).find(
            pi =>
              (pi.parentName || pi.name) === p.ifName &&
              pi.ip &&
              pi.up !== false &&
              IPv4.isSameSubnet(iface.ip, iface.cidr, pi.ip, pi.cidr),
          );
          if (!peerIf) continue;
          adj.get(r.id).push({ to: peerDev.id, nextHop: peerIf.ip, cost: iface.ospfCost || 10 });
          if (!r.ospf.neighbors.includes(peerDev.id)) r.ospf.neighbors.push(peerDev.id);
        }
      }
    }

    for (const src of routers) {
      const dist = new Map([[src.id, 0]]);
      const firstHop = new Map();
      const visited = new Set();
      while (true) {
        let u = null;
        let best = Infinity;
        for (const [id, d] of dist) {
          if (!visited.has(id) && d < best) {
            best = d;
            u = id;
          }
        }
        if (!u) break;
        visited.add(u);
        for (const e of adj.get(u) || []) {
          const nd = best + e.cost;
          if (nd < (dist.get(e.to) ?? Infinity)) {
            dist.set(e.to, nd);
            firstHop.set(e.to, u === src.id ? e.nextHop : firstHop.get(u));
          }
        }
      }

      const srcConnected = new Set(
        this.getAllInterfaces(src)
          .filter(i => i.ip && i.cidr && i.up !== false)
          .map(i => IPv4.parseCidr(`${i.ip}/${i.cidr}`).canonical),
      );
      for (const [targetId, cost] of dist) {
        if (targetId === src.id) continue;
        const targetDev = this.getDevice(targetId);
        for (const iface of this.getAllInterfaces(targetDev)) {
          if (!iface.ip || !iface.cidr || iface.up === false) continue;
          const net = IPv4.parseCidr(`${iface.ip}/${iface.cidr}`).canonical;
          if (srcConnected.has(net)) continue;
          const existing = src.ospfRoutes.find(rt => rt.destCidr === net);
          if (!existing || cost < existing.metric) {
            if (existing) {
              existing.nextHop = firstHop.get(targetId);
              existing.metric = cost;
            } else {
              src.ospfRoutes.push({
                destCidr: net,
                nextHop: firstHop.get(targetId),
                metric: cost,
                protocol: 'OSPF',
                area: src.ospf.area,
              });
            }
          }
        }
      }
    }
  }

  _computeArpAndMacTables() {
    for (const dev of Object.values(this.state.devices)) {
      dev.arpTable = [];
      dev.macTable = [];
    }

    for (const dev of Object.values(this.state.devices)) {
      if (isL2Switch(dev)) continue;
      for (const iface of this.getAllInterfaces(dev)) {
        if (!iface.ip || !iface.cidr || iface.up === false) continue;
        const phys = iface.parentName || iface.name;
        const vlan = iface.vlanId || iface.sviVlanId || iface.accessVlan || 1;
        const peers = this.getL2ReachableEndpoints(dev.id, phys, vlan);
        for (const p of peers) {
          // 通過スイッチへ送信元MAC学習（Task 13: MACアドレス学習）
          for (const sw of p.switches) {
            const swDev = this.getDevice(sw.switchId);
            if (swDev && !swDev.macTable.some(m => m.mac === iface.mac && m.vlan === sw.vlan)) {
              swDev.macTable.push({ mac: iface.mac, port: sw.inIf, vlan: sw.vlan, deviceId: dev.id });
            }
          }
          const peerDev = this.getDevice(p.deviceId);
          const peerIfs = this.getAllInterfaces(peerDev).filter(
            pi => ((pi.parentName || pi.name) === p.ifName || pi.sviVlanId === p.vlan) && pi.up !== false,
          );
          for (const pif of peerIfs) {
            if (pif.ip && IPv4.isSameSubnet(iface.ip, iface.cidr, pif.ip, pif.cidr)) {
              if (!dev.arpTable.some(a => a.ip === pif.ip)) {
                dev.arpTable.push({ ip: pif.ip, mac: pif.mac, iface: iface.name });
              }
            }
            if (
              pif.vrrp?.state === 'MASTER' &&
              pif.vrrp.virtualIp &&
              IPv4.isSameSubnet(iface.ip, iface.cidr, pif.vrrp.virtualIp, pif.cidr)
            ) {
              const vmac = `00:00:5e:00:01:${String(pif.vrrp.groupId).padStart(2, '0')}`;
              if (!dev.arpTable.some(a => a.ip === pif.vrrp.virtualIp)) {
                dev.arpTable.push({ ip: pif.vrrp.virtualIp, mac: vmac, iface: iface.name });
              }
            }
          }
        }
      }
    }
  }

  getL2ReachableEndpoints(startDeviceId, startIfName, initialVlan = 1) {
    const results = [];
    const visited = new Set();
    const firstPeer = this.getPeerPort(startDeviceId, startIfName);
    if (!firstPeer) return results;

    const queue = [{ deviceId: firstPeer.deviceId, ifName: firstPeer.ifName, vlan: initialVlan, path: [] }];
    while (queue.length > 0) {
      const cur = queue.shift();
      const key = `${cur.deviceId}:${cur.ifName}:${cur.vlan}`;
      if (visited.has(key)) continue;
      visited.add(key);

      const dev = this.getDevice(cur.deviceId);
      const iface = this.getInterface(cur.deviceId, cur.ifName);
      if (!dev || !iface || dev.up === false || iface.up === false) continue;

      if (!isL2Switch(dev)) {
        const subMatches = (iface.subInterfaces || []).some(s => s.up !== false && s.vlanId === cur.vlan);
        const sviMatches = (dev.interfaces || []).some(i => i.up !== false && i.sviVlanId === cur.vlan);
        const nativeVlan = iface.accessVlan || 1;
        if (subMatches || sviMatches || iface.vlanMode === 'trunk' || nativeVlan === cur.vlan) {
          results.push({ deviceId: dev.id, ifName: iface.name, vlan: cur.vlan, switches: cur.path });
        }
        // L3スイッチは同一VLAN内の他ポートへL2転送も継続する
        if (dev.type !== 'l3-switch') continue;
      }

      let frameVlan = cur.vlan;
      if (iface.vlanMode === 'trunk') {
        if (!(iface.allowedVlans || [1]).includes(frameVlan)) continue;
      } else {
        frameVlan = iface.accessVlan || 1;
      }

      for (const outIf of dev.interfaces || []) {
        if (outIf.name === iface.name || outIf.up === false) continue;
        const link = this.getLinkForPort(dev.id, outIf.name);
        if (!link || link.up === false || link.stpState === 'blocking') continue;

        if (outIf.vlanMode === 'trunk') {
          if (!(outIf.allowedVlans || [1]).includes(frameVlan)) continue;
        } else if ((outIf.accessVlan || 1) !== frameVlan) {
          continue;
        }

        const peer = this.getPeerPort(dev.id, outIf.name);
        if (!peer) continue;
        queue.push({
          deviceId: peer.deviceId,
          ifName: peer.ifName,
          vlan: frameVlan,
          path: [...cur.path, { switchId: dev.id, inIf: iface.name, outIf: outIf.name, vlan: frameVlan }],
        });
      }
    }
    return results;
  }

  getRoutingTable(deviceId) {
    const dev = this.getDevice(deviceId);
    if (!dev || isL2Switch(dev)) return [];
    const routes = [];
    for (const iface of this.getAllInterfaces(dev)) {
      if (!iface.ip || !iface.cidr || iface.up === false) continue;
      const info = IPv4.parseCidr(`${iface.ip}/${iface.cidr}`);
      routes.push({
        destCidr: info.canonical,
        prefix: info.prefix,
        nextHop: 'direct',
        outIf: iface.name,
        protocol: 'Connected',
        metric: 0,
      });
    }
    for (const rt of dev.staticRoutes || []) {
      try {
        const info = IPv4.parseCidr(rt.destCidr);
        routes.push({
          destCidr: info.canonical,
          prefix: info.prefix,
          nextHop: rt.nextHop,
          outIf: rt.outIf || null,
          protocol: 'Static',
          metric: rt.metric ?? 1,
        });
      } catch {
        // skip malformed static route
      }
    }
    for (const rt of dev.ospfRoutes || []) {
      const info = IPv4.parseCidr(rt.destCidr);
      routes.push({
        destCidr: info.canonical,
        prefix: info.prefix,
        nextHop: rt.nextHop,
        outIf: null,
        protocol: 'OSPF',
        metric: rt.metric ?? 10,
      });
    }
    if (dev.gateway && IPv4.isValidIPv4(dev.gateway)) {
      routes.push({
        destCidr: '0.0.0.0/0',
        prefix: 0,
        nextHop: dev.gateway,
        outIf: null,
        protocol: 'DefaultGW',
        metric: 100,
      });
    }
    routes.sort((a, b) => b.prefix - a.prefix || a.metric - b.metric);
    return routes;
  }

  lookupRoute(deviceId, destIp) {
    for (const rt of this.getRoutingTable(deviceId)) {
      if (IPv4.isIpInCidr(destIp, rt.destCidr)) return rt;
    }
    return null;
  }

  evaluateAcl(device, direction, packet, isReturnFlow, statefulAuthorized) {
    const acl = device.acl;
    if (!acl || !Array.isArray(acl.rules) || acl.rules.length === 0) {
      return { allowed: true, mode: 'none', ruleId: null, reason: 'ACL未設定（通過）' };
    }
    const mode = acl.mode || 'stateful';
    if (isReturnFlow && mode === 'stateful' && statefulAuthorized) {
      return {
        allowed: true,
        mode: 'stateful',
        ruleId: 'STATEFUL-SESSION',
        reason: 'ステートフルFWのセッション表により戻り通信を自動許可',
      };
    }

    const dirRules = acl.rules.filter(
      r => r.enabled !== false && (!r.direction || r.direction === 'both' || r.direction === direction),
    );
    if (dirRules.length === 0) {
      return { allowed: true, mode, ruleId: null, reason: `${direction}方向ルールなし（通過）` };
    }

    // ルール順序（上から最初の1件で確定）
    for (let idx = 0; idx < dirRules.length; idx++) {
      const rule = dirRules[idx];
      const protoOk = !rule.protocol || rule.protocol === 'any' || rule.protocol.toUpperCase() === packet.protocol.toUpperCase();
      const srcOk = !rule.srcCidr || rule.srcCidr === 'any' || IPv4.isIpInCidr(packet.srcIp, rule.srcCidr);
      const dstOk = !rule.dstCidr || rule.dstCidr === 'any' || IPv4.isIpInCidr(packet.dstIp, rule.dstCidr);
      let dstPortOk = true;
      if (rule.dstPort != null && rule.dstPort !== 'any') {
        if (typeof rule.dstPort === 'string' && rule.dstPort.includes('-')) {
          const [minP, maxP] = rule.dstPort.split('-').map(Number);
          dstPortOk = packet.dstPort >= minP && packet.dstPort <= maxP;
        } else {
          dstPortOk = Number(rule.dstPort) === Number(packet.dstPort);
        }
      }
      let srcPortOk = true;
      if (rule.srcPort != null && rule.srcPort !== 'any') {
        srcPortOk = Number(rule.srcPort) === Number(packet.srcPort);
      }

      if (protoOk && srcOk && dstOk && dstPortOk && srcPortOk) {
        const allowed = rule.action === 'permit' || rule.action === 'allow';
        return {
          allowed,
          mode,
          ruleId: rule.id,
          ruleOrder: idx + 1,
          reason: allowed
            ? `ACL #${idx + 1} [${rule.id}] (${mode}) で許可: ${rule.description || ''}`
            : `ACL #${idx + 1} [${rule.id}] (${mode}) で拒否: ${rule.description || 'ルール遮断'}`,
        };
      }
    }

    const defaultDeny = acl.defaultAction !== 'permit';
    return {
      allowed: !defaultDeny,
      mode,
      ruleId: 'IMPLICIT-DENY',
      reason: defaultDeny
        ? isReturnFlow && mode === 'stateless'
          ? 'ステートレスACLの暗黙の拒否（戻り通信を許可するルールが不足しています）'
          : `ACL (${mode}) の暗黙の拒否によりパケット破棄`
        : 'ACL既定許可',
    };
  }

  findDeviceByIp(ip) {
    for (const dev of Object.values(this.state.devices)) {
      if (dev.up === false) continue;
      for (const iface of this.getAllInterfaces(dev)) {
        if (iface.up === false) continue;
        if (iface.ip === ip) return { device: dev, iface };
        if (iface.vrrp?.state === 'MASTER' && iface.vrrp.virtualIp === ip) {
          return { device: dev, iface, viaVrrp: true };
        }
      }
    }
    return null;
  }

  resolveHostname(srcDeviceId, hostname) {
    if (IPv4.isValidIPv4(hostname)) {
      return { ok: true, ip: hostname, dnsServer: null, trace: null };
    }
    const src = this.getDevice(srcDeviceId);
    if (!src) return { ok: false, error: '送信元機器が見つかりません。' };
    if (!src.dnsServer) return { ok: false, error: 'クライアントにDNSサーバーが設定されていません。' };

    const dnsTrace = this.tracePacket({
      srcDeviceId,
      dstIp: src.dnsServer,
      protocol: 'UDP',
      dstPort: 53,
    });
    if (!dnsTrace.delivered) {
      return {
        ok: false,
        error: `DNSサーバー (${src.dnsServer}) へUDP/53で到達不可: ${dnsTrace.stoppedReason}`,
        dnsServer: src.dnsServer,
        trace: dnsTrace,
      };
    }
    const dnsOwner = this.findDeviceByIp(src.dnsServer);
    const records = dnsOwner?.device?.dnsRecords || {};
    const key = String(hostname).toLowerCase();
    const resolvedIp = records[key];
    if (!resolvedIp) {
      return {
        ok: false,
        error: `NXDOMAIN: ${hostname} のAレコードが ${dnsOwner?.device?.name || src.dnsServer} に存在しません。`,
        dnsServer: src.dnsServer,
        trace: dnsTrace,
      };
    }
    return { ok: true, ip: resolvedIp, dnsServer: src.dnsServer, trace: dnsTrace };
  }

  _simulateDirection({ startDeviceId, packet, isReturnFlow, statefulAuthorizedDevices, maxTtl = DEFAULT_TTL }) {
    const hops = [];
    let currDeviceId = startDeviceId;
    let currPkt = { ...packet };
    let ttl = maxTtl;
    const natEvents = [];
    let vpnUsed = false;

    while (ttl > 0) {
      const dev = this.getDevice(currDeviceId);
      if (!dev || dev.up === false) {
        return {
          reached: false,
          hops,
          stoppedAtDevice: currDeviceId,
          layer: 'L1',
          stoppedReason: `機器 ${currDeviceId} が停止しています。`,
          natEvents,
          vpnUsed,
        };
      }

      // DNAT（往路）
      if (dev.nat?.dnatRules && !isReturnFlow) {
        const dnat = dev.nat.dnatRules.find(
          r =>
            r.enabled !== false &&
            r.publicIp === currPkt.dstIp &&
            (!r.protocol || r.protocol.toUpperCase() === currPkt.protocol.toUpperCase()) &&
            (r.publicPort == null || Number(r.publicPort) === Number(currPkt.dstPort)),
        );
        if (dnat) {
          const origDstIp = currPkt.dstIp;
          const origDstPort = currPkt.dstPort;
          const before = `${origDstIp}:${origDstPort ?? '-'}`;
          const headerBefore = { ...currPkt, ttl };
          currPkt.dstIp = dnat.insideIp;
          if (dnat.insidePort != null) currPkt.dstPort = Number(dnat.insidePort);
          dev._lastDnat = { origDstIp, origDstPort, mappedIp: currPkt.dstIp, mappedPort: currPkt.dstPort };
          const after = `${currPkt.dstIp}:${currPkt.dstPort ?? '-'}`;
          natEvents.push({ deviceId: dev.id, type: 'DNAT', detail: `${before} → ${after}` });
          hops.push({
            deviceId: dev.id,
            deviceName: dev.name,
            stage: 'nat',
            action: 'DNAT変換',
            layer: 'L3/L4 (NAT)',
            ttl,
            ttlBefore: ttl,
            ttlAfter: ttl,
            headerBefore,
            headerAfter: { ...currPkt, ttl },
            nat: { type: 'DNAT', before, after },
            frame: { ...currPkt },
            decision: `公開アドレス宛て (${before}) を内部サーバー (${after}) へ宛先変換しました。`,
            detail: `宛先NAT: ${before} → ${after}`,
          });
        }
      }

      // DNAT逆変換（復路: 内部サーバーからの応答送信元を公開IPへ復元）
      if (isReturnFlow && dev._lastDnat && dev._lastDnat.mappedIp === currPkt.srcIp) {
        const before = `${currPkt.srcIp}:${currPkt.srcPort ?? '-'}`;
        const headerBefore = { ...currPkt, ttl };
        currPkt.srcIp = dev._lastDnat.origDstIp;
        if (dev._lastDnat.origDstPort != null) currPkt.srcPort = dev._lastDnat.origDstPort;
        const after = `${currPkt.srcIp}:${currPkt.srcPort ?? '-'}`;
        natEvents.push({ deviceId: dev.id, type: 'DNAT逆変換', detail: `${before} → ${after}` });
        hops.push({
          deviceId: dev.id,
          deviceName: dev.name,
          stage: 'nat',
          action: 'DNAT逆変換',
          layer: 'L3/L4 (NAT)',
          ttl,
          ttlBefore: ttl,
          ttlAfter: ttl,
          headerBefore,
          headerAfter: { ...currPkt, ttl },
          nat: { type: 'DNAT-REV', before, after },
          frame: { ...currPkt },
          decision: `クライアントが期待する公開送信元 (${after}) へ応答ヘッダーを復元しました。`,
          detail: `宛先NAT逆変換: 送信元 ${before} → ${after}`,
        });
      }

      // SNAT逆変換（復路）
      if (isReturnFlow && dev._lastSnat && dev._lastSnat.mappedIp === currPkt.dstIp) {
        const before = `${currPkt.dstIp}:${currPkt.dstPort ?? '-'}`;
        const headerBefore = { ...currPkt, ttl };
        currPkt.dstIp = dev._lastSnat.origSrcIp;
        if (dev._lastSnat.origSrcPort != null) currPkt.dstPort = dev._lastSnat.origSrcPort;
        const after = `${currPkt.dstIp}:${currPkt.dstPort ?? '-'}`;
        natEvents.push({ deviceId: dev.id, type: 'SNAT逆変換', detail: `戻り宛先を ${after} へ復元` });
        hops.push({
          deviceId: dev.id,
          deviceName: dev.name,
          stage: 'nat',
          action: 'NAPT逆変換',
          layer: 'L3/L4 (NAT)',
          ttl,
          ttlBefore: ttl,
          ttlAfter: ttl,
          headerBefore,
          headerAfter: { ...currPkt, ttl },
          nat: { type: 'SNAT-REV', before, after },
          frame: { ...currPkt },
          decision: `NAPT変換表に従い戻り先を元の社内プライベートIP (${after}) へ復元しました。`,
          detail: `戻り先IPを元のプライベートIP ${after} へ復元`,
        });
      }

      // 着信ACL評価
      if (ttl < maxTtl && dev.acl) {
        const inAcl = this.evaluateAcl(dev, 'in', currPkt, isReturnFlow, statefulAuthorizedDevices.has(dev.id));
        if (!inAcl.allowed) {
          hops.push({
            deviceId: dev.id,
            deviceName: dev.name,
            stage: 'acl',
            action: 'ACL破棄 (IN)',
            layer: 'L3/L4 (ACL)',
            status: 'dropped',
            ttl,
            ttlBefore: ttl,
            ttlAfter: ttl,
            headerBefore: { ...currPkt, ttl },
            headerAfter: { ...currPkt, ttl },
            acl: { direction: 'in', mode: inAcl.mode, ruleId: inAcl.ruleId, ruleOrder: inAcl.ruleOrder || null, action: 'deny', reason: inAcl.reason },
            frame: { ...currPkt },
            decision: inAcl.reason,
            detail: inAcl.reason,
          });
          return {
            reached: false,
            hops,
            stoppedAtDevice: dev.id,
            layer: 'L3/L4 (ACL)',
            stoppedReason: `${dev.name}: ${inAcl.reason}`,
            matchedRule: inAcl.ruleId,
            natEvents,
            vpnUsed,
          };
        }
        if (inAcl.mode === 'stateful' && !isReturnFlow) statefulAuthorizedDevices.add(dev.id);
        hops.push({
          deviceId: dev.id,
          deviceName: dev.name,
          stage: 'acl',
          action: 'ACL許可 (IN)',
          layer: 'L3/L4 (ACL)',
          ttl,
          ttlBefore: ttl,
          ttlAfter: ttl,
          headerBefore: { ...currPkt, ttl },
          headerAfter: { ...currPkt, ttl },
          acl: { direction: 'in', mode: inAcl.mode, ruleId: inAcl.ruleId, ruleOrder: inAcl.ruleOrder || null, action: 'permit', reason: inAcl.reason },
          frame: { ...currPkt },
          decision: inAcl.reason,
          detail: inAcl.reason,
        });
      }

      // 自機器宛て到達判定
      const ownIf = this.getAllInterfaces(dev).find(
        i => i.up !== false && (i.ip === currPkt.dstIp || (i.vrrp?.state === 'MASTER' && i.vrrp.virtualIp === currPkt.dstIp)),
      );
      if (ownIf && (ttl < maxTtl || currPkt.srcIp === currPkt.dstIp)) {
        if (!isReturnFlow && (currPkt.protocol === 'TCP' || currPkt.protocol === 'UDP')) {
          const serviceUp = (dev.listeningPorts || []).some(
            lp => lp.protocol.toUpperCase() === currPkt.protocol.toUpperCase() && Number(lp.port) === Number(currPkt.dstPort),
          );
          if (!serviceUp) {
            hops.push({
              deviceId: dev.id,
              deviceName: dev.name,
              stage: currPkt.protocol === 'TCP' ? 'tcp' : 'drop',
              action: currPkt.protocol === 'TCP' ? 'ポート未待受 (TCP RST)' : 'ポート未待受 (ICMP Port Unreachable)',
              layer: 'L4',
              status: 'dropped',
              ttl,
              ttlBefore: ttl,
              ttlAfter: ttl,
              headerBefore: { ...currPkt, ttl },
              headerAfter: { ...currPkt, ttl },
              tcp: currPkt.protocol === 'TCP' ? { flags: 'RST', state: 'CLOSED' } : null,
              frame: { ...currPkt },
              decision: `宛先サーバーには到達しましたが、${currPkt.protocol}/${currPkt.dstPort} で待受プロセスが存在しないため接続拒否されました。`,
              detail: `${currPkt.protocol}/${currPkt.dstPort} の待受サービスがありません。`,
            });
            return {
              reached: false,
              hops,
              stoppedAtDevice: dev.id,
              layer: 'L4',
              stoppedReason: `${dev.name} の ${currPkt.protocol}/${currPkt.dstPort} は閉じています（Connection refused）。`,
              natEvents,
              vpnUsed,
            };
          }
        }
        const tcpInfo = currPkt.protocol === 'TCP'
          ? { flags: isReturnFlow ? 'SYN-ACK / ACK' : 'SYN', state: isReturnFlow ? 'ESTABLISHED' : 'SYN_RECEIVED' }
          : null;
        hops.push({
          deviceId: dev.id,
          deviceName: dev.name,
          stage: currPkt.protocol === 'TCP' ? 'tcp' : 'deliver',
          action: isReturnFlow
            ? (currPkt.protocol === 'TCP' ? 'TCP接続確立 (SYN-ACK受信)' : '応答受信完了')
            : (currPkt.protocol === 'TCP' ? '宛先到達 (TCP SYN受信)' : '宛先到達'),
          layer: 'L3/L4',
          status: 'delivered',
          ttl,
          ttlBefore: ttl,
          ttlAfter: ttl,
          headerBefore: { ...currPkt, ttl },
          headerAfter: { ...currPkt, ttl },
          tcp: tcpInfo,
          frame: { ...currPkt },
          decision: isReturnFlow
            ? `応答パケットが送信元 (${dev.name}) へ戻ったため往復通信が成立しました。`
            : `宛先機器 ${dev.name} (${ownIf.ip}) が ${currPkt.protocol}${currPkt.dstPort ? '/' + currPkt.dstPort : ''} を正常受信し応答を作成します。`,
          detail: `${dev.name} (${ownIf.ip}) が ${currPkt.protocol}${currPkt.dstPort ? '/' + currPkt.dstPort : ''} を受信`,
        });
        return { reached: true, finalDeviceId: dev.id, finalPacket: currPkt, hops, natEvents, vpnUsed };
      }

      // TTL減算（ループ防止: Task 13）
      const ttlBefore = ttl;
      ttl -= 1;
      if (ttl <= 0) {
        hops.push({
          deviceId: dev.id,
          deviceName: dev.name,
          stage: 'drop',
          action: 'TTL超過 (破棄)',
          layer: 'L3 (TTL)',
          status: 'dropped',
          ttl: 0,
          ttlBefore,
          ttlAfter: 0,
          headerBefore: { ...currPkt, ttl: ttlBefore },
          headerAfter: { ...currPkt, ttl: 0 },
          frame: { ...currPkt },
          decision: `TTLが ${ttlBefore} → 0 に達したため、ルーティングループ防止としてパケットを破棄しました。`,
          detail: `TTLが0に到達したためルーティングループ防止としてパケットを破棄しました（${dev.name}）。`,
        });
        return {
          reached: false,
          hops,
          stoppedAtDevice: dev.id,
          layer: 'L3 (TTL)',
          stoppedReason: `TTL超過（ルーティングループ検知）: ${dev.name} で破棄されました。`,
          natEvents,
          vpnUsed,
        };
      }

      // IPsec VPN 論理トンネル
      if (dev.ipsec?.tunnels?.length) {
        const tun = dev.ipsec.tunnels.find(
          t => t.enabled !== false && IPv4.isIpInCidr(currPkt.srcIp, t.localCidr) && IPv4.isIpInCidr(currPkt.dstIp, t.remoteCidr),
        );
        if (tun) {
          const peerOwner = this.findDeviceByIp(tun.peerIp);
          const peerTun = peerOwner?.device?.ipsec?.tunnels?.find(pt => pt.enabled !== false);
          if (!peerOwner || !peerTun) {
            return {
              reached: false,
              hops: [...hops, { deviceId: dev.id, deviceName: dev.name, action: 'IPsec失敗', layer: 'L3 (IPsec)', status: 'dropped', ttl, detail: `対向ピア ${tun.peerIp} 不到達` }],
              stoppedAtDevice: dev.id,
              layer: 'L3 (IPsec)',
              stoppedReason: `${dev.name}: IPsec対向ピア (${tun.peerIp}) が利用不可です。`,
              natEvents,
              vpnUsed: false,
            };
          }
          if (peerTun.psk !== tun.psk) {
            return {
              reached: false,
              hops: [...hops, { deviceId: dev.id, deviceName: dev.name, action: 'IPsec PSK不一致', layer: 'L3 (IPsec)', status: 'dropped', ttl, detail: '事前共有鍵(PSK)不一致' }],
              stoppedAtDevice: dev.id,
              layer: 'L3 (IPsec)',
              stoppedReason: `${dev.name} ⇔ ${peerOwner.device.name}: IPsec PSK不一致によりトンネル確立失敗。`,
              natEvents,
              vpnUsed: false,
            };
          }
          if (peerTun.localCidr !== tun.remoteCidr || peerTun.remoteCidr !== tun.localCidr) {
            return {
              reached: false,
              hops: [...hops, { deviceId: dev.id, deviceName: dev.name, action: 'IPsecセレクタ不一致', layer: 'L3 (IPsec)', status: 'dropped', ttl, detail: 'トラフィックセレクタ鏡像不一致' }],
              stoppedAtDevice: dev.id,
              layer: 'L3 (IPsec)',
              stoppedReason: `${dev.name} ⇔ ${peerOwner.device.name}: IPsecトラフィックセレクタ不一致。`,
              natEvents,
              vpnUsed: false,
            };
          }
          vpnUsed = true;
          hops.push({
            deviceId: dev.id,
            deviceName: dev.name,
            action: 'IPsec暗号転送',
            layer: 'L3 (IPsec)',
            ttl,
            frame: { ...currPkt },
            detail: `VPNトンネル経由で ${peerOwner.device.name} (${tun.peerIp}) へ論理カプセル化転送`,
          });
          currDeviceId = peerOwner.device.id;
          continue;
        }
      }

      // LPMルーティング検索
      const route = this.lookupRoute(dev.id, currPkt.dstIp);
      if (!route) {
        const msg = ['pc', 'server'].includes(dev.type)
          ? 'デフォルトゲートウェイ未設定、またはIP/サブネット設定不足のため送信できません。'
          : `宛先 ${currPkt.dstIp} へのルートがルーティングテーブルにありません。`;
        hops.push({ deviceId: dev.id, deviceName: dev.name, action: '経路なし (破棄)', layer: 'L3', status: 'dropped', ttl, frame: { ...currPkt }, detail: msg });
        return { reached: false, hops, stoppedAtDevice: dev.id, layer: 'L3 (Routing)', stoppedReason: `${dev.name}: ${msg}`, natEvents, vpnUsed };
      }

      const targetNextIp = route.nextHop === 'direct' ? currPkt.dstIp : route.nextHop;
      let outIf = route.outIf ? this.getAllInterfaces(dev).find(i => i.name === route.outIf && i.up !== false) : null;
      if (!outIf) {
        outIf = this.getAllInterfaces(dev).find(
          i => i.up !== false && i.ip && i.cidr && IPv4.isIpInCidr(targetNextIp, `${i.ip}/${i.cidr}`),
        );
      }
      if (!outIf) {
        const msg = `次ホップ ${targetNextIp} と同一サブネットの発信IFがありません（ゲートウェイ/マスク設定誤り）。`;
        hops.push({ deviceId: dev.id, deviceName: dev.name, action: '発信IF特定不可', layer: 'L3', status: 'dropped', ttl, frame: { ...currPkt }, detail: msg });
        return { reached: false, hops, stoppedAtDevice: dev.id, layer: 'L3 (Routing)', stoppedReason: `${dev.name}: ${msg}`, natEvents, vpnUsed };
      }

      // SNAT / NAPT
      if (!isReturnFlow && outIf.natRole === 'outside' && IPv4.isPrivateIp(currPkt.srcIp)) {
        if (dev.nat?.snatEnabled) {
          const oldSrc = currPkt.srcIp;
          const oldPort = currPkt.srcPort;
          const mappedIp = dev.nat.snatPoolIp || outIf.ip;
          const mappedPort = oldPort != null ? 40000 + (Number(oldPort) % 10000) : null;
          const headerBefore = { ...currPkt, ttl };
          dev._lastSnat = { origSrcIp: oldSrc, origSrcPort: oldPort, mappedIp, mappedPort };
          currPkt.srcIp = mappedIp;
          if (mappedPort != null) currPkt.srcPort = mappedPort;
          const before = `${oldSrc}${oldPort != null ? ':' + oldPort : ''}`;
          const after = `${mappedIp}${mappedPort != null ? ':' + mappedPort : ''}`;
          natEvents.push({ deviceId: dev.id, type: 'NAPT (SNAT)', detail: `${before} → ${after}` });
          hops.push({
            deviceId: dev.id,
            deviceName: dev.name,
            stage: 'nat',
            action: 'NAPT変換',
            layer: 'L3/L4 (NAT)',
            ttl,
            ttlBefore,
            ttlAfter: ttl,
            headerBefore,
            headerAfter: { ...currPkt, ttl },
            nat: { type: 'SNAT', before, after },
            frame: { ...currPkt },
            decision: `社内プライベートIP (${before}) を外部通信可能なグローバルIP (${after}) へ変換し変換表へ記録しました。`,
            detail: `送信元 ${before} を外部IP ${after} へ変換`,
          });
        } else if (!IPv4.isPrivateIp(currPkt.dstIp)) {
          const msg = `外部IF (${outIf.name}) のNAPTが無効のためプライベートIP (${currPkt.srcIp}) を外部転送できません。`;
          hops.push({
            deviceId: dev.id,
            deviceName: dev.name,
            stage: 'nat',
            action: 'NAT未設定破棄',
            layer: 'L3 (NAT)',
            status: 'dropped',
            ttl,
            ttlBefore,
            ttlAfter: ttl,
            frame: { ...currPkt },
            decision: msg,
            detail: msg,
          });
          return { reached: false, hops, stoppedAtDevice: dev.id, layer: 'L3 (NAT)', stoppedReason: `${dev.name}: ${msg}`, natEvents, vpnUsed };
        }
      }

      // 発信ACL評価
      if (dev.acl) {
        const outAcl = this.evaluateAcl(dev, 'out', currPkt, isReturnFlow, statefulAuthorizedDevices.has(dev.id));
        if (!outAcl.allowed) {
          hops.push({ deviceId: dev.id, deviceName: dev.name, action: 'ACL破棄 (OUT)', layer: 'L3/L4 (ACL)', status: 'dropped', ttl, frame: { ...currPkt }, detail: outAcl.reason });
          return { reached: false, hops, stoppedAtDevice: dev.id, layer: 'L3/L4 (ACL)', stoppedReason: `${dev.name}: ${outAcl.reason}`, matchedRule: outAcl.ruleId, natEvents, vpnUsed };
        }
        if (outAcl.mode === 'stateful' && !isReturnFlow) statefulAuthorizedDevices.add(dev.id);
      }

      // L1 リンク確認（SVIは所属VLANの全スイッチポートを探索）
      const physOutName = outIf.parentName || outIf.name;
      const outVlan = outIf.vlanId || outIf.sviVlanId || outIf.accessVlan || 1;
      let l2Peers = [];

      if (outIf.sviVlanId != null) {
        // L3スイッチSVI経由
        for (const pIf of dev.interfaces || []) {
          if (pIf.up === false || pIf.sviVlanId != null) continue;
          const matchVlan = pIf.vlanMode === 'trunk' ? (pIf.allowedVlans || []).includes(outVlan) : (pIf.accessVlan || 1) === outVlan;
          if (!matchVlan) continue;
          l2Peers.push(...this.getL2ReachableEndpoints(dev.id, pIf.name, outVlan));
        }
      } else {
        const outLink = this.getLinkForPort(dev.id, physOutName);
        if (!outLink || outLink.up === false) {
          const msg = `${physOutName} が物理リンクダウン（ケーブル未接続/切断）しています。`;
          hops.push({ deviceId: dev.id, deviceName: dev.name, action: 'リンクダウン', layer: 'L1', status: 'dropped', ttl, frame: { ...currPkt }, detail: msg });
          return { reached: false, hops, stoppedAtDevice: dev.id, layer: 'L1 (Link)', stoppedReason: `${dev.name} (${physOutName}): ${msg}`, natEvents, vpnUsed };
        }
        l2Peers = this.getL2ReachableEndpoints(dev.id, physOutName, outVlan);
      }

      // L2 / ARP 解決 + Ethernetフレーム構成
      let nextPeer = null;
      for (const p of l2Peers) {
        const pDev = this.getDevice(p.deviceId);
        const pIfs = this.getAllInterfaces(pDev).filter(pi => (pi.parentName || pi.name) === p.ifName || pi.sviVlanId === p.vlan);
        for (const pif of pIfs) {
          if (pif.up === false) continue;
          const matchIp = pif.ip === targetNextIp;
          const matchVip = pif.vrrp?.state === 'MASTER' && pif.vrrp.virtualIp === targetNextIp;
          if (matchIp || matchVip) {
            if (!IPv4.isSameSubnet(outIf.ip, outIf.cidr, targetNextIp, pif.cidr)) {
              const msg = `サブネットマスク不一致: ${dev.name} (/${outIf.cidr}) ⇔ ${pDev.name} (/${pif.cidr})`;
              hops.push({ deviceId: dev.id, deviceName: dev.name, action: 'マスク不一致破棄', layer: 'L3 (Mask)', status: 'dropped', ttl, detail: msg });
              return { reached: false, hops, stoppedAtDevice: pDev.id, layer: 'L3 (Mask)', stoppedReason: msg, natEvents, vpnUsed };
            }
            const dstMac = matchVip ? `00:00:5e:00:01:${String(pif.vrrp.groupId).padStart(2, '0')}` : pif.mac;
            nextPeer = { peer: p, pDev, pif, dstMac };
            break;
          }
        }
        if (nextPeer) break;
      }

      if (!nextPeer) {
        const msg = `次ホップ ${targetNextIp} をARP解決できません（リンク・VLAN・トランク・ゲートウェイ誤りを確認）。`;
        hops.push({ deviceId: dev.id, deviceName: dev.name, action: 'ARP解決失敗', layer: 'L2 (ARP/VLAN)', status: 'dropped', ttl, frame: { ...currPkt }, detail: msg });
        return { reached: false, hops, stoppedAtDevice: dev.id, layer: 'L2 (ARP/VLAN)', stoppedReason: `${dev.name}: ${msg}`, natEvents, vpnUsed };
      }

      const ethFrame = {
        srcMac: outIf.mac,
        dstMac: nextPeer.dstMac,
        ethertype: '0x0800',
        vlanId: outVlan,
        vlanTagged: outIf.vlanMode === 'trunk' || Boolean(outIf.isSubInterface),
        srcIp: currPkt.srcIp,
        dstIp: currPkt.dstIp,
        protocol: currPkt.protocol,
        srcPort: currPkt.srcPort,
        dstPort: currPkt.dstPort,
        ttl,
      };

      const arpInfo = {
        request: `ARP Request: Who has ${targetNextIp}? Tell ${outIf.ip} (dstMAC ff:ff:ff:ff:ff:ff)`,
        reply: `ARP Reply: ${targetNextIp} is at ${nextPeer.dstMac}${nextPeer.pif.vrrp?.state === 'MASTER' && nextPeer.pif.vrrp.virtualIp === targetNextIp ? ' (VRRP仮想MAC)' : ''}`,
        targetIp: targetNextIp,
        resolvedMac: nextPeer.dstMac,
      };
      const routingInfo = {
        matchedCidr: route.destCidr,
        nextHop: targetNextIp,
        protocol: route.protocol,
        outIf: outIf.name,
      };
      const tcpInfo = currPkt.protocol === 'TCP'
        ? { flags: isReturnFlow ? 'SYN-ACK' : 'SYN', state: isReturnFlow ? 'SYN_ACK_SENT' : 'SYN_SENT' }
        : null;

      hops.push({
        deviceId: dev.id,
        deviceName: dev.name,
        stage: 'l3-route',
        action: ttl === maxTtl - 1 ? (isReturnFlow ? '応答送信 (ARP解決済)' : '送信開始 (ARP解決済)') : `L3転送 (${route.protocol})`,
        layer: 'L2/L3',
        ttl,
        ttlBefore,
        ttlAfter: ttl,
        headerBefore: { ...currPkt, ttl: ttlBefore },
        headerAfter: { ...ethFrame, ttl },
        arp: arpInfo,
        routing: routingInfo,
        tcp: tcpInfo,
        vlan: { vlanId: outVlan, tagged: ethFrame.vlanTagged, mode: outIf.vlanMode || 'access' },
        frame: ethFrame,
        decision: `経路 ${route.destCidr} (${route.protocol}) に一致したため次ホップ ${targetNextIp} をARP解決し、Ethernetフレーム (dstMAC ${nextPeer.dstMac}) で送出しました (TTL ${ttlBefore}→${ttl})。`,
        detail: `${outIf.name} [${outIf.mac} → ${nextPeer.dstMac}] 経由 ${targetNextIp} (経路 ${route.destCidr}, TTL ${ttlBefore}→${ttl})`,
      });

      for (const sw of nextPeer.peer.switches) {
        const swDev = this.getDevice(sw.switchId);
        const inPortIf = this.getInterface(sw.switchId, sw.inIf);
        const outPortIf = this.getInterface(sw.switchId, sw.outIf);
        const inMode = inPortIf?.vlanMode || 'access';
        const outMode = outPortIf?.vlanMode || 'access';
        const vlanTagAction = inMode === 'access' && outMode === 'trunk'
          ? `802.1Qタグ付与 (VLAN ${sw.vlan})`
          : inMode === 'trunk' && outMode === 'access'
            ? `802.1Qタグ除去 (VLAN ${sw.vlan})`
            : inMode === 'trunk' && outMode === 'trunk'
              ? `802.1Qタグ維持通過 (VLAN ${sw.vlan})`
              : `アクセスVLAN ${sw.vlan} 内転送 (タグなし)`;
        const swFrame = { ...ethFrame, vlanId: sw.vlan, vlanTagged: outMode === 'trunk' };
        hops.push({
          deviceId: sw.switchId,
          deviceName: swDev ? swDev.name : sw.switchId,
          stage: 'l2-switch',
          action: `L2転送 (VLAN ${sw.vlan})`,
          layer: 'L2 (Ethernet)',
          ttl,
          ttlBefore: ttl,
          ttlAfter: ttl,
          headerBefore: { ...ethFrame, vlanTagged: inMode === 'trunk' },
          headerAfter: swFrame,
          macLearning: {
            switchId: sw.switchId,
            inPort: sw.inIf,
            outPort: sw.outIf,
            srcMac: outIf.mac,
            dstMac: nextPeer.dstMac,
            vlan: sw.vlan,
          },
          vlan: { vlanId: sw.vlan, inMode, outMode, tagged: outMode === 'trunk', tagAction: vlanTagAction },
          frame: swFrame,
          decision: `送信元MAC (${outIf.mac}) を ${sw.inIf} で学習し、宛先MAC (${nextPeer.dstMac}) 向けに ${sw.outIf} へ転送（${vlanTagAction}）。`,
          detail: `MAC学習済: ${sw.inIf}(${inMode}) → ${sw.outIf}(${outMode}) / ${vlanTagAction} (dstMAC ${nextPeer.dstMac})`,
        });
      }

      currDeviceId = nextPeer.pDev.id;
    }

    return {
      reached: false,
      hops,
      stoppedAtDevice: currDeviceId,
      layer: 'L3 (TTL)',
      stoppedReason: 'TTL超過により破棄されました。',
      natEvents,
      vpnUsed,
    };
  }

  tracePacket({ srcDeviceId, dstIp, protocol = 'ICMP', dstPort = null, srcPort = 51420, maxTtl = DEFAULT_TTL }) {
    this.recomputeControlPlane();
    const srcDev = this.getDevice(srcDeviceId);
    if (!srcDev) {
      return { delivered: false, stoppedAtDevice: srcDeviceId, layer: 'L1', stoppedReason: `送信元 ${srcDeviceId} 不在`, forwardHops: [], returnHops: [] };
    }
    const route = this.lookupRoute(srcDeviceId, dstIp);
    const srcIfs = this.getAllInterfaces(srcDev).filter(i => i.up !== false && i.ip);
    let srcIf = srcIfs[0];
    if (route) {
      const nextIp = route.nextHop === 'direct' ? dstIp : route.nextHop;
      const matched = srcIfs.find(i => IPv4.isIpInCidr(nextIp, `${i.ip}/${i.cidr}`));
      if (matched) srcIf = matched;
    }
    if (!srcIf) {
      return {
        delivered: false,
        stoppedAtDevice: srcDeviceId,
        layer: 'L3',
        stoppedReason: `${srcDev.name} に有効なIPv4アドレスがありません（DHCP未取得またはIFダウン）。`,
        forwardHops: [{ deviceId: srcDev.id, deviceName: srcDev.name, stage: 'drop', action: '送信不可', layer: 'L3', status: 'dropped', detail: '有効なIPv4アドレスなし', decision: '有効なIPv4アドレスが割り当てられていないため送信できません。' }],
        returnHops: [],
      };
    }
    if (!IPv4.isValidUsableHostInCidr(srcIf.ip, `${srcIf.ip}/${srcIf.cidr}`)) {
      return {
        delivered: false,
        stoppedAtDevice: srcDeviceId,
        layer: 'L3 (IP)',
        stoppedReason: `${srcDev.name} のIP (${srcIf.ip}/${srcIf.cidr}) はネットワークアドレスまたはブロードキャストアドレスのためホストとして使用できません。`,
        forwardHops: [{ deviceId: srcDev.id, deviceName: srcDev.name, stage: 'drop', action: '不正ホストIP', layer: 'L3 (IP)', status: 'dropped', detail: `${srcIf.ip}/${srcIf.cidr} はホスト利用不可`, decision: 'ネットワークアドレス・ブロードキャストアドレスはホストIPとして利用できません。' }],
        returnHops: [],
      };
    }

    Object.values(this.state.devices).forEach(d => {
      delete d._lastSnat;
      delete d._lastDnat;
    });
    const statefulAuthorizedDevices = new Set();
    const forwardPacket = {
      srcIp: srcIf.ip,
      dstIp,
      protocol: protocol.toUpperCase(),
      srcPort: protocol.toUpperCase() === 'ICMP' ? null : srcPort,
      dstPort: protocol.toUpperCase() === 'ICMP' ? null : Number(dstPort),
    };

    const fwd = this._simulateDirection({
      startDeviceId: srcDeviceId,
      packet: forwardPacket,
      isReturnFlow: false,
      statefulAuthorizedDevices,
      maxTtl,
    });
    if (!fwd.reached) {
      return {
        delivered: false,
        directionFailed: 'forward',
        stoppedAtDevice: fwd.stoppedAtDevice,
        layer: fwd.layer,
        stoppedReason: fwd.stoppedReason,
        matchedRule: fwd.matchedRule || null,
        forwardHops: fwd.hops,
        returnHops: [],
        natEvents: fwd.natEvents,
        vpnUsed: fwd.vpnUsed,
      };
    }

    const returnPacket = {
      srcIp: fwd.finalPacket.dstIp,
      dstIp: fwd.finalPacket.srcIp,
      protocol: forwardPacket.protocol,
      srcPort: forwardPacket.dstPort,
      dstPort: forwardPacket.srcPort,
    };
    const rev = this._simulateDirection({
      startDeviceId: fwd.finalDeviceId,
      packet: returnPacket,
      isReturnFlow: true,
      statefulAuthorizedDevices,
      maxTtl,
    });
    if (!rev.reached) {
      return {
        delivered: false,
        directionFailed: 'return',
        stoppedAtDevice: rev.stoppedAtDevice,
        layer: rev.layer,
        stoppedReason: `【復路（戻り通信）で破棄】往路は到達しましたが応答が戻れません — ${rev.stoppedReason}`,
        matchedRule: rev.matchedRule || null,
        forwardHops: fwd.hops,
        returnHops: rev.hops,
        natEvents: [...fwd.natEvents, ...rev.natEvents],
        vpnUsed: fwd.vpnUsed || rev.vpnUsed,
      };
    }

    return {
      delivered: true,
      directionFailed: null,
      stoppedAtDevice: null,
      layer: 'OK',
      stoppedReason: null,
      forwardHops: fwd.hops,
      returnHops: rev.hops,
      natEvents: [...fwd.natEvents, ...rev.natEvents],
      vpnUsed: fwd.vpnUsed || rev.vpnUsed,
    };
  }

  traceDnsQuery(srcDeviceId, hostname) {
    this.recomputeControlPlane();
    const res = this.resolveHostname(srcDeviceId, hostname);
    const src = this.getDevice(srcDeviceId);
    const dnsOwner = res.dnsServer ? this.findDeviceByIp(res.dnsServer) : null;
    const forwardHops = [...(res.trace?.forwardHops || [])];
    const returnHops = [...(res.trace?.returnHops || [])];
    if (res.trace?.delivered && dnsOwner) {
      forwardHops.push({
        deviceId: dnsOwner.device.id,
        deviceName: dnsOwner.device.name,
        stage: 'dns',
        action: res.ok ? `DNS解決成功 (A=${res.ip})` : 'DNS解決失敗 (NXDOMAIN)',
        layer: 'L7 (DNS / UDP 53)',
        status: res.ok ? 'delivered' : 'dropped',
        dns: { query: hostname, recordType: 'A', answer: res.ok ? res.ip : null, status: res.ok ? 'NOERROR' : 'NXDOMAIN' },
        frame: { srcIp: src?.interfaces?.[0]?.ip || '', dstIp: res.dnsServer, protocol: 'UDP', dstPort: 53 },
        decision: res.ok
          ? `${dnsOwner.device.name} のゾーン表で ${hostname} のAレコード (${res.ip}) が見つかりました。`
          : `${dnsOwner.device.name} に ${hostname} のAレコードが存在しないため NXDOMAIN を返しました。`,
        detail: res.ok ? `DNS Query: ${hostname} → Answer: ${res.ip}` : `DNS Query: ${hostname} → NXDOMAIN`,
      });
    } else if (!src?.dnsServer) {
      forwardHops.push({
        deviceId: srcDeviceId,
        deviceName: src?.name || srcDeviceId,
        stage: 'dns',
        action: 'DNS未設定',
        layer: 'L7 (DNS)',
        status: 'dropped',
        dns: { query: hostname, recordType: 'A', answer: null, status: 'NO_DNS_CONFIGURED' },
        decision: 'クライアントにDNSサーバーIPが設定されていないため問い合わせを送信できません。',
        detail: res.error,
      });
    }
    return {
      kind: 'dns',
      hostname,
      delivered: res.ok,
      resolvedIp: res.ok ? res.ip : null,
      dnsServer: res.dnsServer || null,
      stoppedAtDevice: res.ok ? null : (res.trace?.stoppedAtDevice || dnsOwner?.device?.id || srcDeviceId),
      layer: res.ok ? 'OK' : (res.trace?.delivered ? 'L7 (DNS)' : (res.trace?.layer || 'L7 (DNS)')),
      stoppedReason: res.ok ? null : res.error,
      forwardHops,
      returnHops: res.ok ? returnHops : [],
      natEvents: res.trace?.natEvents || [],
      vpnUsed: Boolean(res.trace?.vpnUsed),
    };
  }

  traceDhcpFlow(clientDeviceId) {
    this.recomputeControlPlane();
    const client = this.getDevice(clientDeviceId);
    const clientIf = (client?.interfaces || []).find(i => i.dhcpClient) || client?.interfaces?.[0];
    if (!client || !clientIf) {
      return { kind: 'dhcp', delivered: false, stoppedAtDevice: clientDeviceId, layer: 'L2 (DHCP)', stoppedReason: 'DHCP対象クライアントが見つかりません。', forwardHops: [], returnHops: [] };
    }
    const vlan = clientIf.accessVlan || 1;
    const peers = this.getL2ReachableEndpoints(client.id, clientIf.name, vlan);
    const srv = Object.values(this.state.devices).find(d => d.dhcpServer?.enabled && peers.some(p => p.deviceId === d.id));
    const peerEntry = srv ? peers.find(p => p.deviceId === srv.id) : null;
    const forwardHops = [
      {
        deviceId: client.id,
        deviceName: client.name,
        stage: 'dhcp',
        action: 'DHCP DISCOVER (Broadcast)',
        layer: 'L7/L2 (DHCP UDP 68→67)',
        dhcp: { phase: 'DISCOVER', srcIp: '0.0.0.0', dstIp: '255.255.255.255' },
        frame: { srcMac: clientIf.mac, dstMac: 'ff:ff:ff:ff:ff:ff', srcIp: '0.0.0.0', dstIp: '255.255.255.255', protocol: 'UDP', srcPort: 68, dstPort: 67, vlanId: vlan },
        decision: 'IPアドレス未取得のため、同一L2セグメント全体へブロードキャストでDHCPサーバーを探索します。',
        detail: 'DISCOVER: 0.0.0.0:68 → 255.255.255.255:67 (Broadcast)',
      },
    ];
    if (!srv || !clientIf.ip) {
      forwardHops.push({
        deviceId: client.id,
        deviceName: client.name,
        stage: 'dhcp',
        action: 'DHCP応答タイムアウト',
        layer: 'L7 (DHCP)',
        status: 'dropped',
        dhcp: { phase: 'TIMEOUT', status: clientIf.dhcpLeaseStatus || '応答なし' },
        frame: { srcMac: clientIf.mac, dstMac: 'ff:ff:ff:ff:ff:ff', srcIp: '0.0.0.0', dstIp: '255.255.255.255', protocol: 'UDP', srcPort: 68, dstPort: 67 },
        decision: clientIf.dhcpLeaseStatus || '同一L2セグメント内に有効なDHCPサーバーが見つかりませんでした。',
        detail: clientIf.dhcpLeaseStatus || 'DHCPサーバー未応答（停止・リンク断・プール設定を確認）',
      });
      return {
        kind: 'dhcp',
        delivered: false,
        stoppedAtDevice: client.id,
        layer: 'L7 (DHCP)',
        stoppedReason: clientIf.dhcpLeaseStatus || 'DHCPリース失敗',
        forwardHops,
        returnHops: [],
      };
    }
    for (const sw of peerEntry?.switches || []) {
      const swDev = this.getDevice(sw.switchId);
      forwardHops.push({
        deviceId: sw.switchId,
        deviceName: swDev?.name || sw.switchId,
        stage: 'l2-switch',
        action: `DHCPフラッディング (VLAN ${sw.vlan})`,
        layer: 'L2 (Ethernet)',
        frame: { srcMac: clientIf.mac, dstMac: 'ff:ff:ff:ff:ff:ff', srcIp: '0.0.0.0', dstIp: '255.255.255.255', protocol: 'UDP', srcPort: 68, dstPort: 67, vlanId: sw.vlan },
        decision: `ブロードキャストフレーム (ff:ff:ff:ff:ff:ff) を同一VLAN ${sw.vlan} の ${sw.outIf} へ転送し、${clientIf.mac} を学習しました。`,
        detail: `${sw.inIf} → ${sw.outIf} (VLAN ${sw.vlan} Broadcast)`,
      });
    }
    const srvIp = srv.interfaces?.[0]?.ip || '';
    const srvMac = srv.interfaces?.[0]?.mac || '';
    forwardHops.push({
      deviceId: srv.id,
      deviceName: srv.name,
      stage: 'dhcp',
      action: `DHCP OFFER (${clientIf.ip}/${clientIf.cidr})`,
      layer: 'L7 (DHCP UDP 67→68)',
      dhcp: { phase: 'OFFER', offeredIp: clientIf.ip, cidr: clientIf.cidr, gateway: client.gateway, dns: client.dnsServer || null },
      frame: { srcMac: srvMac, dstMac: clientIf.mac, srcIp: srvIp, dstIp: clientIf.ip, protocol: 'UDP', srcPort: 67, dstPort: 68 },
      decision: `DHCPプール (${srv.dhcpServer.rangeStart}〜${srv.dhcpServer.rangeEnd}) から未使用IP ${clientIf.ip}/${clientIf.cidr} とGW ${client.gateway || 'なし'} を提案します。`,
      detail: `OFFER: ${clientIf.ip}/${clientIf.cidr}, GW=${client.gateway || '未設定'}`,
    });
    const returnHops = [
      {
        deviceId: client.id,
        deviceName: client.name,
        stage: 'dhcp',
        action: `DHCP REQUEST (${clientIf.ip})`,
        layer: 'L7 (DHCP UDP 68→67)',
        dhcp: { phase: 'REQUEST', requestedIp: clientIf.ip },
        frame: { srcMac: clientIf.mac, dstMac: srvMac, srcIp: '0.0.0.0', dstIp: srvIp, protocol: 'UDP', srcPort: 68, dstPort: 67 },
        decision: `提案された ${clientIf.ip} の正式利用をDHCPサーバーへ申請します。`,
        detail: `REQUEST: ${clientIf.ip} の割り当てを要求`,
      },
      {
        deviceId: srv.id,
        deviceName: srv.name,
        stage: 'dhcp',
        action: 'DHCP ACK (リース確定)',
        layer: 'L7 (DHCP UDP 67→68)',
        status: 'delivered',
        dhcp: { phase: 'ACK', assignedIp: clientIf.ip, cidr: clientIf.cidr, gateway: client.gateway },
        frame: { srcMac: srvMac, dstMac: clientIf.mac, srcIp: srvIp, dstIp: clientIf.ip, protocol: 'UDP', srcPort: 67, dstPort: 68 },
        decision: `リースが確定し、${client.name} に IP ${clientIf.ip}/${clientIf.cidr}・GW ${client.gateway || '未設定'} が反映されました。`,
        detail: `ACK: ${clientIf.ip}/${clientIf.cidr} リース完了`,
      },
    ];
    return {
      kind: 'dhcp',
      delivered: true,
      clientDeviceId: client.id,
      dhcpServerId: srv.id,
      assignedIp: clientIf.ip,
      cidr: clientIf.cidr,
      gateway: client.gateway,
      stoppedAtDevice: null,
      layer: 'OK',
      stoppedReason: null,
      forwardHops,
      returnHops,
      natEvents: [],
      vpnUsed: false,
    };
  }

  computeReachabilityMatrix(probe = { protocol: 'ICMP', dstPort: null }) {
    this.recomputeControlPlane();
    const endpoints = Object.values(this.state.devices).filter(d => d.type === 'pc' || d.type === 'server');
    const matrix = [];
    for (const src of endpoints) {
      const row = { srcId: src.id, srcName: src.name, targets: [] };
      for (const dst of endpoints) {
        if (src.id === dst.id) {
          row.targets.push({ dstId: dst.id, dstName: dst.name, status: 'self' });
          continue;
        }
        const dstIf = this.getAllInterfaces(dst).find(i => i.ip);
        if (!dstIf) {
          row.targets.push({ dstId: dst.id, dstName: dst.name, status: 'fail', reason: '宛先IP未設定' });
          continue;
        }
        const res = this.tracePacket({ srcDeviceId: src.id, dstIp: dstIf.ip, protocol: probe.protocol, dstPort: probe.dstPort });
        row.targets.push({
          dstId: dst.id,
          dstName: dst.name,
          dstIp: dstIf.ip,
          status: res.delivered ? 'ok' : 'fail',
          reason: res.stoppedReason || '疎通OK',
          directionFailed: res.directionFailed,
        });
      }
      matrix.push(row);
    }
    return { endpoints, matrix };
  }

  injectFault(fault) {
    const id = fault.id || `fault_${Date.now()}`;
    if (fault.type === 'link_down') {
      const l = this.state.links.find(x => x.id === fault.linkId);
      if (l) l.up = false;
    } else if (fault.type === 'if_down') {
      const i = this.getInterface(fault.deviceId, fault.ifName);
      if (i) i.up = false;
    } else if (fault.type === 'wrong_gateway') {
      const d = this.getDevice(fault.deviceId);
      if (d) d.gateway = fault.badGateway || '192.168.99.254';
    } else if (fault.type === 'block_acl') {
      const d = this.getDevice(fault.deviceId);
      if (d) {
        d.acl = d.acl || { mode: 'stateful', defaultAction: 'deny', rules: [] };
        d.acl.rules.unshift({
          id: `INJECT-${id}`,
          direction: 'in',
          action: 'deny',
          protocol: fault.protocol || 'any',
          srcCidr: 'any',
          dstCidr: 'any',
          dstPort: fault.dstPort || 'any',
          enabled: true,
          description: '障害注入ルール',
        });
      }
    }
    this.state.faults.push({ ...fault, id });
    this.recomputeControlPlane();
    return id;
  }

  setLinkState(linkId, isUp) {
    const link = this.state.links.find(l => l.id === linkId);
    if (!link) return false;
    link.up = Boolean(isUp);
    this.recomputeControlPlane();
    return true;
  }

  updateInterface(deviceId, ifName, patch) {
    const iface = this.getInterface(deviceId, ifName);
    if (!iface) return false;
    Object.assign(iface, patch);
    this.recomputeControlPlane();
    return true;
  }

  updateDevice(deviceId, patch) {
    const dev = this.getDevice(deviceId);
    if (!dev) return false;
    Object.assign(dev, patch);
    this.recomputeControlPlane();
    return true;
  }
}
