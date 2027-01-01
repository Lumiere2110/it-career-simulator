// Pure IPv4 / CIDR / Subnet Mask / VLSM utility module (zero host I/O)

export function isValidIPv4(ip) {
  if (typeof ip !== 'string') return false;
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return false;
  return parts.every(p => /^(0|[1-9]\d{0,2})$/.test(p) && Number(p) <= 255);
}

export function ipToInt(ip) {
  if (!isValidIPv4(ip)) throw new Error(`Invalid IPv4: ${ip}`);
  const [a, b, c, d] = ip.trim().split('.').map(Number);
  return (((a << 24) | (b << 16) | (c << 8) | d) >>> 0);
}

export function intToIp(num) {
  const n = num >>> 0;
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

export function cidrToMaskInt(cidr) {
  const c = Number(cidr);
  if (!Number.isInteger(c) || c < 0 || c > 32) throw new Error(`Invalid CIDR: ${cidr}`);
  return c === 0 ? 0 : (0xffffffff << (32 - c)) >>> 0;
}

export function cidrToMask(cidr) {
  return intToIp(cidrToMaskInt(cidr));
}

export function maskToCidr(mask) {
  if (!isValidIPv4(mask)) throw new Error(`Invalid subnet mask: ${mask}`);
  const n = ipToInt(mask);
  let seenZero = false;
  let bits = 0;
  for (let i = 31; i >= 0; i--) {
    const bit = (n >>> i) & 1;
    if (bit === 1) {
      if (seenZero) throw new Error(`Non-contiguous subnet mask: ${mask}`);
      bits++;
    } else {
      seenZero = true;
    }
  }
  return bits;
}

export function parseCidr(cidrStr) {
  if (typeof cidrStr !== 'string' || !cidrStr.includes('/')) {
    throw new Error(`Invalid CIDR string: ${cidrStr}`);
  }
  const [ipPart, prefixPart] = cidrStr.trim().split('/');
  const prefix = Number(prefixPart);
  if (!isValidIPv4(ipPart) || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) {
    throw new Error(`Invalid CIDR string: ${cidrStr}`);
  }
  const maskInt = cidrToMaskInt(prefix);
  const ipInt = ipToInt(ipPart);
  const networkInt = (ipInt & maskInt) >>> 0;
  const broadcastInt = (networkInt | (~maskInt >>> 0)) >>> 0;
  const totalAddresses = prefix === 32 ? 1 : 2 ** (32 - prefix);
  const usableHosts = prefix >= 31 ? (prefix === 32 ? 1 : 2) : Math.max(0, totalAddresses - 2);
  const firstHostInt = prefix >= 31 ? networkInt : (networkInt + 1) >>> 0;
  const lastHostInt = prefix >= 31 ? broadcastInt : (broadcastInt - 1) >>> 0;

  return {
    input: cidrStr.trim(),
    ip: ipPart,
    ipInt,
    prefix,
    mask: intToIp(maskInt),
    maskInt,
    network: intToIp(networkInt),
    networkInt,
    broadcast: intToIp(broadcastInt),
    broadcastInt,
    firstHost: intToIp(firstHostInt),
    lastHost: intToIp(lastHostInt),
    totalAddresses,
    usableHosts,
    canonical: `${intToIp(networkInt)}/${prefix}`,
  };
}

export function isIpInCidr(ip, cidrStr) {
  if (!isValidIPv4(ip)) return false;
  try {
    const info = parseCidr(cidrStr);
    return ((ipToInt(ip) & info.maskInt) >>> 0) === info.networkInt;
  } catch {
    return false;
  }
}

export function isSameSubnet(ipA, cidrA, ipB, cidrB) {
  if (!isValidIPv4(ipA) || !isValidIPv4(ipB)) return false;
  const maskA = cidrToMaskInt(cidrA);
  const maskB = cidrToMaskInt(cidrB);
  return (
    ((ipToInt(ipA) & maskA) >>> 0) === ((ipToInt(ipB) & maskA) >>> 0) &&
    ((ipToInt(ipA) & maskB) >>> 0) === ((ipToInt(ipB) & maskB) >>> 0)
  );
}

export function subnetsOverlap(cidrA, cidrB) {
  const a = parseCidr(cidrA);
  const b = parseCidr(cidrB);
  return a.networkInt <= b.broadcastInt && b.networkInt <= a.broadcastInt;
}

export function isSubnetWithin(childCidr, parentCidr) {
  const c = parseCidr(childCidr);
  const p = parseCidr(parentCidr);
  return c.networkInt >= p.networkInt && c.broadcastInt <= p.broadcastInt;
}

export function isPrivateIp(ip) {
  return (
    isIpInCidr(ip, '10.0.0.0/8') ||
    isIpInCidr(ip, '172.16.0.0/12') ||
    isIpInCidr(ip, '192.168.0.0/16')
  );
}

export function isValidUsableHostInCidr(ip, cidrStr) {
  if (!isValidIPv4(ip)) return false;
  try {
    const info = parseCidr(cidrStr);
    const val = ipToInt(ip);
    if (info.prefix >= 31) return val >= info.networkInt && val <= info.broadcastInt;
    return val > info.networkInt && val < info.broadcastInt;
  } catch {
    return false;
  }
}

/**
 * VLSM サブネット設計の検証（複数の正しい割り当て順・GW位置を許容）
 * @param {string} baseCidr 例: "192.168.10.0/24"
 * @param {Array<{id:string, name:string, requiredHosts:number, cidr:string, gateway?:string}>} allocations
 */
export function validateVlsmPlan(baseCidr, allocations) {
  const errors = [];
  const details = [];
  let baseInfo;
  try {
    baseInfo = parseCidr(baseCidr);
  } catch {
    return { valid: false, errors: [`親ネットワーク ${baseCidr} が不正です`], details: [] };
  }

  for (const item of allocations) {
    if (!item?.cidr || !String(item.cidr).includes('/')) {
      errors.push(`${item?.name ?? '不明'}: CIDR形式で入力してください（例: 192.168.10.0/26）。`);
      continue;
    }
    let info;
    try {
      info = parseCidr(item.cidr);
    } catch {
      errors.push(`${item.name}: CIDR形式 "${item.cidr}" が不正です。`);
      continue;
    }

    if (info.ip !== info.network) {
      errors.push(`${item.name}: ネットワークアドレスを指定してください（"${item.cidr}" → "${info.canonical}"）。`);
    }
    if (!isSubnetWithin(info.canonical, baseInfo.canonical)) {
      errors.push(`${item.name}: ${info.canonical} は親ネットワーク ${baseInfo.canonical} の範囲外です。`);
    }
    if (info.usableHosts < item.requiredHosts) {
      errors.push(`${item.name}: 必要ホスト数 ${item.requiredHosts} に対し /${info.prefix} の利用可能数は ${info.usableHosts} 台で不足しています。`);
    }
    if (item.gateway) {
      if (!isValidUsableHostInCidr(item.gateway, info.canonical)) {
        errors.push(`${item.name}: ゲートウェイ ${item.gateway} は ${info.canonical} の利用可能ホスト範囲外です。`);
      }
    }
    details.push({ ...item, info });
  }

  for (let i = 0; i < details.length; i++) {
    for (let j = i + 1; j < details.length; j++) {
      if (subnetsOverlap(details[i].info.canonical, details[j].info.canonical)) {
        errors.push(`アドレス範囲重複: ${details[i].name} (${details[i].info.canonical}) と ${details[j].name} (${details[j].info.canonical}) が重複しています。`);
      }
    }
  }

  return {
    valid: errors.length === 0 && details.length === allocations.length,
    errors,
    details,
  };
}
