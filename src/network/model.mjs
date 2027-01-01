// ネットワーク共通データモデル・保存/復元・差分比較（Codex共通保存システム接続対応）

export const DEVICE_TYPES = Object.freeze([
  'pc',
  'server',
  'l2-switch',
  'l3-switch',
  'router',
  'firewall',
]);

export const NETWORK_STATE_SCHEMA_VERSION = 1;

export const EDUCATIONAL_MODEL_LIMITATIONS = Object.freeze([
  {
    id: 'l2-ethernet-arp-mac',
    topic: 'Ethernet / MAC学習 / ARP',
    modelScope: '送信元MAC学習・ARPテーブル生成・同一L2セグメント内転送とARP解決失敗の検出を再現します。',
    realDifference: '実機のようなARPエージングタイマー、ブロードキャストストーム、Gratuitous ARPや物理CRCエラーは簡略化しています。',
    detail: '送信元MAC学習・ARP解決・L2スイッチ転送を教育用論理モデルで再現しています（ARPエージングや物理エラーは簡略化）。',
  },
  {
    id: 'vlan-trunk-stp',
    topic: 'VLAN / 802.1Q トランク / STP',
    modelScope: 'アクセスポート・トランクポート(allowedVlans)・802.1Qタグ付与/除去・サブインターフェース/SVI・STPルートブリッジ選出とループ遮断を再現します。',
    realDifference: 'Native VLAN不一致の細部、RSTP/MSTPのポート役割遷移タイマー、実BPDUフレーム送受信は省略しています。',
    detail: '802.1Q VLAN/トランク・STPルートブリッジ選出とループ遮断を論理モデルで再現しています（BPDUタイマーやMSTPは省略）。',
  },
  {
    id: 'l3-routing-ttl-ospf-vrrp',
    topic: 'IPv4 / LPMルーティング / TTL / OSPF / VRRP',
    modelScope: '最長一致(LPM)検索、TTL減算によるループ防止、OSPFエリア一致＋Dijkstra最短経路、VRRP稼働中最大優先度MASTER選出とフェイルオーバーを再現します。',
    realDifference: 'OSPFのHello/DeadタイマーやLSAフラッディング、DR/BDR選出、VRRPのAdvertisementタイマーやプリエンプト遅延は省略しています。',
    detail: '最長一致検索とTTL減算を実行します。OSPF(Dijkstra)とVRRP(優先度MASTER選出)は状態モデルであり実プロトコルタイマーは省略しています。',
  },
  {
    id: 'acl-stateful-vs-stateless',
    topic: 'ACL（ステートフル / ステートレス / 暗黙拒否）',
    modelScope: 'ルール順序（上から最初の一致で確定）、末尾の暗黙の拒否、ステートフルFWの往路許可による戻り自動許可、ステートレスACLの往路・復路明示評価を再現します。',
    realDifference: 'TCPシーケンス番号検査、DPI（L7アプリケーション識別）、セッションタイムアウトは簡略化しています。',
    detail: 'ファイアウォールはステートフル（往路許可で戻り通信を自動許可）、ルーターACLはステートレス（往路・復路とも明示許可＋暗黙拒否）として評価します。',
  },
  {
    id: 'services-nat-dns-dhcp-vpn',
    topic: 'NAT・NAPT / DNS / DHCP / IPsec VPN',
    modelScope: 'SNAT/NAPTおよびDNATの往路変換・復路逆変換、UDP/53経由の権威Aレコード解決、DHCP(DORA)論理リース、IPsecピア/PSK/鏡像トラフィックセレクタ一致を再現します。',
    realDifference: 'DNS再帰解決やキャッシュTTL、DHCPリレーエージェント、IKEv2鍵交換・実暗号化(ESP/AH)および外部ネットワークへの実通信は一切行いません。',
    detail: 'NAT/NAPT(往路・復路)、DNS A検索、DHCPリース、IPsecピア/PSK/セレクタ一致を論理モデルで再現しています。実暗号処理や外部実通信は一切行いません。',
  },
]);

const clone = obj => structuredClone(obj);

export function normalizeDeviceType(type) {
  if (type === 'switch') return 'l2-switch';
  return DEVICE_TYPES.includes(type) ? type : 'pc';
}

export function isL2Switch(dev) {
  return dev?.type === 'l2-switch' || dev?.type === 'switch';
}

export function isL3Capable(dev) {
  return ['pc', 'server', 'l3-switch', 'router', 'firewall'].includes(dev?.type);
}

export function createDevice({
  id,
  name,
  type = 'pc',
  x = 120,
  y = 160,
  gateway = '',
  dnsServer = '',
  interfaces = [],
  vlans = [],
  staticRoutes = [],
  acl = null,
  nat = null,
  dhcpServer = null,
  dnsRecords = null,
  ospf = null,
  stp = null,
  ipsec = null,
  listeningPorts = [],
  webTitle = '',
  webBody = '',
  up = true,
}) {
  const normType = normalizeDeviceType(type);
  return {
    id,
    name: name || id,
    type: normType,
    x,
    y,
    up,
    gateway,
    dnsServer,
    interfaces: interfaces.map((iface, idx) => ({
      name: iface.name || `eth${idx}`,
      mac: iface.mac || generateDeterministicMac(id, idx),
      ip: iface.ip || '',
      cidr: iface.cidr ?? (iface.ip ? 24 : 0),
      up: iface.up !== false,
      vlanMode: iface.vlanMode || 'access',
      accessVlan: iface.accessVlan || 1,
      allowedVlans: Array.isArray(iface.allowedVlans) ? [...iface.allowedVlans] : [1],
      subInterfaces: Array.isArray(iface.subInterfaces) ? clone(iface.subInterfaces) : [],
      sviVlanId: iface.sviVlanId ?? null,
      dhcpClient: Boolean(iface.dhcpClient),
      natRole: iface.natRole || null,
      vrrp: iface.vrrp ? clone(iface.vrrp) : null,
      ospfCost: iface.ospfCost ?? 10,
      label: iface.label || '',
    })),
    vlans: Array.isArray(vlans) ? [...vlans] : [],
    staticRoutes: clone(staticRoutes),
    ospfRoutes: [],
    arpTable: [],
    macTable: [],
    acl: acl ? clone(acl) : null,
    nat: nat ? clone(nat) : null,
    dhcpServer: dhcpServer ? clone(dhcpServer) : null,
    dnsRecords: dnsRecords ? clone(dnsRecords) : null,
    ospf: ospf ? clone(ospf) : null,
    stp: stp ? clone(stp) : null,
    ipsec: ipsec ? clone(ipsec) : null,
    listeningPorts: clone(listeningPorts),
    webTitle,
    webBody,
  };
}

export function generateDeterministicMac(deviceId, index = 0) {
  let hash = 0;
  const s = `${deviceId}:${index}`;
  for (let i = 0; i < s.length; i++) {
    hash = ((hash * 31) + s.charCodeAt(i)) >>> 0;
  }
  const b1 = (hash >>> 24) & 0xff;
  const b2 = (hash >>> 16) & 0xff;
  const b3 = (hash >>> 8) & 0xff;
  const b4 = hash & 0xff;
  const hex = n => n.toString(16).padStart(2, '0');
  return `02:41:${hex(b1)}:${hex(b2)}:${hex(b3)}:${hex(b4)}`;
}

export function createNetworkState({
  id = 'network',
  name = 'Virtual Network',
  devices = {},
  links = [],
  ipLedger = [],
  faults = [],
  snapshots = {},
} = {}) {
  const normalizedDevices = {};
  for (const [devId, dev] of Object.entries(devices)) {
    normalizedDevices[devId] = createDevice({ ...dev, id: dev.id || devId });
  }
  const normalizedLinks = links.map((l, idx) => ({
    id: l.id || `link-${idx + 1}`,
    a: { deviceId: l.a.deviceId, ifName: l.a.ifName },
    b: { deviceId: l.b.deviceId, ifName: l.b.ifName },
    up: l.up !== false,
    stpState: l.stpState || 'forwarding',
  }));
  return {
    schemaVersion: NETWORK_STATE_SCHEMA_VERSION,
    id,
    name,
    devices: normalizedDevices,
    links: normalizedLinks,
    ipLedger: clone(ipLedger),
    faults: clone(faults),
    snapshots: clone(snapshots),
  };
}

export function validateNetworkState(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  if (raw.schemaVersion !== undefined && raw.schemaVersion !== NETWORK_STATE_SCHEMA_VERSION) return false;
  if (!raw.devices || typeof raw.devices !== 'object' || Array.isArray(raw.devices)) return false;
  if (!Array.isArray(raw.links)) return false;
  for (const [id, dev] of Object.entries(raw.devices)) {
    if (!dev || typeof dev !== 'object' || !Array.isArray(dev.interfaces)) return false;
    if (dev.id && dev.id !== id) return false;
  }
  for (const link of raw.links) {
    if (!link?.a?.deviceId || !link?.a?.ifName || !link?.b?.deviceId || !link?.b?.ifName) return false;
    if (!Object.hasOwn(raw.devices, link.a.deviceId) || !Object.hasOwn(raw.devices, link.b.deviceId)) return false;
  }
  return true;
}

export function serializeNetworkState(state) {
  return JSON.stringify({
    schemaVersion: NETWORK_STATE_SCHEMA_VERSION,
    id: state.id,
    name: state.name,
    devices: state.devices,
    links: state.links,
    ipLedger: state.ipLedger || [],
    faults: state.faults || [],
  });
}

export function restoreNetworkState(json) {
  let parsed;
  try {
    parsed = typeof json === 'string' ? JSON.parse(json) : json;
  } catch {
    throw new Error('INVALID_NETWORK_STATE');
  }
  if (!validateNetworkState(parsed)) {
    throw new Error('INVALID_NETWORK_STATE');
  }
  return createNetworkState(parsed);
}

/**
 * 設定変更前後の比較（構成エディター・レビュー差分表示用）
 */
export function diffNetworkConfig(beforeState, afterState) {
  const changes = [];
  const allDevIds = new Set([
    ...Object.keys(beforeState?.devices || {}),
    ...Object.keys(afterState?.devices || {}),
  ]);

  for (const id of [...allDevIds].sort()) {
    const b = beforeState?.devices?.[id];
    const a = afterState?.devices?.[id];
    if (!b && a) {
      changes.push({ scope: 'device', id, kind: 'added', summary: `機器 ${a.name} (${id}) を追加` });
      continue;
    }
    if (b && !a) {
      changes.push({ scope: 'device', id, kind: 'removed', summary: `機器 ${b.name} (${id}) を削除` });
      continue;
    }
    if (b.name !== a.name) changes.push({ scope: 'device', id, kind: 'modified', summary: `${id} 名称: ${b.name} → ${a.name}` });
    if ((b.gateway || '') !== (a.gateway || '')) {
      changes.push({ scope: 'device', id, kind: 'modified', summary: `${id} ゲートウェイ: ${b.gateway || '(未設定)'} → ${a.gateway || '(未設定)'}` });
    }
    if ((b.dnsServer || '') !== (a.dnsServer || '')) {
      changes.push({ scope: 'device', id, kind: 'modified', summary: `${id} DNSサーバー: ${b.dnsServer || '(未設定)'} → ${a.dnsServer || '(未設定)'}` });
    }
    for (const aIf of a.interfaces || []) {
      const bIf = (b.interfaces || []).find(i => i.name === aIf.name);
      if (!bIf) {
        changes.push({ scope: 'interface', id: `${id}:${aIf.name}`, kind: 'added', summary: `${id} ${aIf.name} を追加` });
        continue;
      }
      if (bIf.ip !== aIf.ip || bIf.cidr !== aIf.cidr) {
        changes.push({ scope: 'interface', id: `${id}:${aIf.name}`, kind: 'modified', summary: `${id} ${aIf.name} IP: ${bIf.ip || '未設定'}/${bIf.cidr} → ${aIf.ip || '未設定'}/${aIf.cidr}` });
      }
      if (bIf.up !== aIf.up) {
        changes.push({ scope: 'interface', id: `${id}:${aIf.name}`, kind: 'modified', summary: `${id} ${aIf.name} 状態: ${bIf.up ? 'UP' : 'DOWN'} → ${aIf.up ? 'UP' : 'DOWN'}` });
      }
      if (bIf.vlanMode !== aIf.vlanMode || bIf.accessVlan !== aIf.accessVlan ||
        JSON.stringify(bIf.allowedVlans) !== JSON.stringify(aIf.allowedVlans)) {
        changes.push({ scope: 'vlan', id: `${id}:${aIf.name}`, kind: 'modified', summary: `${id} ${aIf.name} VLAN設定を変更` });
      }
      if (JSON.stringify(bIf.subInterfaces) !== JSON.stringify(aIf.subInterfaces)) {
        changes.push({ scope: 'subinterface', id: `${id}:${aIf.name}`, kind: 'modified', summary: `${id} ${aIf.name} サブインターフェース変更` });
      }
      if (JSON.stringify(bIf.vrrp) !== JSON.stringify(aIf.vrrp)) {
        changes.push({ scope: 'vrrp', id: `${id}:${aIf.name}`, kind: 'modified', summary: `${id} ${aIf.name} VRRP設定変更` });
      }
    }
    if (JSON.stringify(b.acl) !== JSON.stringify(a.acl)) {
      changes.push({ scope: 'acl', id, kind: 'modified', summary: `${id} ACLルールを変更` });
    }
    if (JSON.stringify(b.staticRoutes) !== JSON.stringify(a.staticRoutes)) {
      changes.push({ scope: 'route', id, kind: 'modified', summary: `${id} 静的ルートを変更` });
    }
    if (JSON.stringify(b.nat) !== JSON.stringify(a.nat)) {
      changes.push({ scope: 'nat', id, kind: 'modified', summary: `${id} NAT/NAPT設定を変更` });
    }
    if (JSON.stringify(b.dnsRecords) !== JSON.stringify(a.dnsRecords)) {
      changes.push({ scope: 'dns', id, kind: 'modified', summary: `${id} DNSレコードを変更` });
    }
    if (JSON.stringify(b.dhcpServer) !== JSON.stringify(a.dhcpServer)) {
      changes.push({ scope: 'dhcp', id, kind: 'modified', summary: `${id} DHCP設定を変更` });
    }
    if (JSON.stringify(b.ospf?.area) !== JSON.stringify(a.ospf?.area) || Boolean(b.ospf?.enabled) !== Boolean(a.ospf?.enabled)) {
      changes.push({ scope: 'ospf', id, kind: 'modified', summary: `${id} OSPF設定を変更` });
    }
    if (JSON.stringify(b.stp?.bridgePriority) !== JSON.stringify(a.stp?.bridgePriority)) {
      changes.push({ scope: 'stp', id, kind: 'modified', summary: `${id} STP優先度を変更` });
    }
    if (JSON.stringify(b.ipsec) !== JSON.stringify(a.ipsec)) {
      changes.push({ scope: 'ipsec', id, kind: 'modified', summary: `${id} IPsec VPN設定を変更` });
    }
  }

  const beforeLinks = new Map((beforeState?.links || []).map(l => [l.id, l]));
  const afterLinks = new Map((afterState?.links || []).map(l => [l.id, l]));
  for (const [lid, al] of afterLinks) {
    const bl = beforeLinks.get(lid);
    if (!bl) changes.push({ scope: 'link', id: lid, kind: 'added', summary: `ケーブル ${lid} (${al.a.deviceId}⇔${al.b.deviceId}) を接続` });
    else if (bl.up !== al.up) changes.push({ scope: 'link', id: lid, kind: 'modified', summary: `ケーブル ${lid}: ${bl.up ? 'UP' : 'DOWN'} → ${al.up ? 'UP' : 'DOWN'}` });
  }
  for (const [lid] of beforeLinks) {
    if (!afterLinks.has(lid)) changes.push({ scope: 'link', id: lid, kind: 'removed', summary: `ケーブル ${lid} を取り外し` });
  }

  return changes;
}
