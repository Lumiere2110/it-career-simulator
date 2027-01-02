// Task 12（ネットワーク構成エディター）& Task 15 / Task 2（初心者向けパケット通信・プロトコル可視化）
// Ethernet / ARP / MAC学習 / IP / ルーティング / TTL / VLANタグ / NAT変換 / ACL判定 / TCP接続 / DNS / DHCP を同期表示。
import * as IPv4 from '../network/ipv4.mjs';
import { diffNetworkConfig, EDUCATIONAL_MODEL_LIMITATIONS } from '../network/model.mjs';
import { NetworkSimulator } from '../network/simulator.mjs';

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const SPEED_OPTIONS = [
  { label: '0.5x', ms: 1600 },
  { label: '1x', ms: 850 },
  { label: '2x', ms: 420 },
];

export function createNetworkVisualizer({ bridge, onToast, onChange }) {
  const ui = {
    subTab: 'topology',
    selectedDeviceId: null,
    zoom: 1.0,
    simMode: 'packet', // 'packet' | 'dns' | 'dhcp'
    probe: { srcDeviceId: '', dstIp: '', protocol: 'ICMP', dstPort: 80, hostname: '' },
    lastTrace: null,
    animSteps: [],
    animIndex: -1,
    animPlaying: false,
    autoAdvance: true,
    animSpeedMs: 850,
    animTimer: null,
    matrixProbe: { protocol: 'ICMP', dstPort: null },
    cliHistory: [],
    lastVlsm: null,
    validationError: '',
  };

  function stopAnim() {
    if (ui.animTimer) { clearInterval(ui.animTimer); ui.animTimer = null; }
    ui.animPlaying = false;
  }

  function detectDefaultHostname(sim) {
    for (const dev of Object.values(sim.state.devices)) {
      const keys = Object.keys(dev.dnsRecords || {});
      if (keys.length) return keys[0];
    }
    return 'portal.corp.local';
  }

  function syncDefaults() {
    const sim = bridge.networkSimulator;
    const job = bridge.getNetworkJob();
    const ids = Object.keys(sim.state.devices);
    if (!ui.selectedDeviceId || !sim.state.devices[ui.selectedDeviceId]) ui.selectedDeviceId = ids[0] || null;
    if (!ui.probe.srcDeviceId || !sim.state.devices[ui.probe.srcDeviceId]) {
      const dp = job?.defaultProbe || {};
      ui.probe = {
        srcDeviceId: dp.srcDeviceId || ids[0] || '',
        dstIp: dp.dstIp || '',
        protocol: dp.protocol || 'ICMP',
        dstPort: dp.dstPort ?? 80,
        hostname: detectDefaultHostname(sim),
      };
    }
  }

  function resetForJob() {
    stopAnim();
    ui.selectedDeviceId = null;
    ui.simMode = 'packet';
    ui.probe = { srcDeviceId: '', dstIp: '', protocol: 'ICMP', dstPort: 80, hostname: '' };
    ui.lastTrace = null;
    ui.animSteps = [];
    ui.animIndex = -1;
    ui.lastVlsm = null;
    ui.validationError = '';
    syncDefaults();
  }

  function buildCombinedSteps(trace) {
    if (!trace) return [];
    const fwd = (trace.forwardHops || []).map((h, i) => ({ ...h, dir: '往路', stepLabel: `往路 #${i + 1}` }));
    const ret = (trace.returnHops || []).map((h, i) => ({ ...h, dir: '復路', stepLabel: `復路 #${i + 1}` }));
    return [...fwd, ...ret];
  }

  function summarizeHopCaption(hop) {
    if (!hop) return '';
    if (hop.dhcp) return `【DHCP】${hop.deviceName} が ${hop.dhcp.phase} を処理しました${hop.dhcp.assignedIp ? `（割当IP: ${hop.dhcp.assignedIp}）` : ''}。`;
    if (hop.dns) return `【DNS】${hop.deviceName} が ${hop.dns.query} の名前解決を処理（結果: ${hop.dns.answer || hop.dns.status}）。`;
    if (hop.acl) return `【ACL】${hop.deviceName} がルール ${hop.acl.ruleId || '暗黙拒否'} で ${hop.acl.action === 'permit' ? '通過を許可' : 'パケットを破棄'} しました。`;
    if (hop.nat) return `【NAT】${hop.deviceName} が ${hop.nat.before} を ${hop.nat.after} へ変換しました。`;
    if (hop.arp) return `【ARP】${hop.deviceName} が同一セグメントの宛先MACアドレスを解決しました。`;
    if (hop.macLearning) return `【Ethernet/MAC学習】${hop.deviceName} が ${hop.macLearning.inPort} で送信元MACを学習し ${hop.macLearning.outPort} へ転送しました。`;
    if (hop.vlan) return `【VLAN】${hop.deviceName} が VLAN ${hop.vlan.vlanId}（${hop.vlan.tagged ? '802.1Qタグ付き' : 'アクセス'}）として処理しました。`;
    if (hop.routing) return `【ルーティング】${hop.deviceName} が経路 ${hop.routing.matchedCidr} に一致させ、${hop.routing.outIf} から次ホップへ転送しました。`;
    return `【${hop.layer || 'L3'}】${hop.deviceName}：${hop.decision || hop.detail || hop.action}`;
  }

  function summarizeHopChanges(hop) {
    if (!hop) return '変化なし';
    const parts = [];
    const f = hop.frame || hop.headerAfter || {};
    const hb = hop.headerBefore || {};
    if (hop.nat) parts.push(`NAT変換: ${hop.nat.before} ⇒ ${hop.nat.after}`);
    if ((hb.srcIp && hb.srcIp !== f.srcIp) || (hb.dstIp && hb.dstIp !== f.dstIp)) {
      parts.push(`IP変化: ${hb.srcIp}→${hb.dstIp} ⇒ ${f.srcIp}→${f.dstIp}`);
    }
    if (hop.ttlBefore != null && hop.ttlAfter != null && hop.ttlBefore !== hop.ttlAfter) {
      parts.push(`TTL: ${hop.ttlBefore} → ${hop.ttlAfter}`);
    }
    if (hop.vlan) parts.push(`VLAN: ${hop.vlan.tagAction || `VID ${hop.vlan.vlanId}`}`);
    if (hop.macLearning) parts.push(`MAC学習: ${hop.macLearning.srcMac} (${hop.macLearning.inPort})`);
    if (hop.arp) parts.push(`ARP解決: ${hop.arp.reply || hop.arp.request}`);
    if (hop.acl) parts.push(`ACL(${hop.acl.mode}): ${hop.acl.ruleId || 'default'} → ${hop.acl.action}`);
    if (hop.dns) parts.push(`DNS応答: ${hop.dns.query} → ${hop.dns.answer || hop.dns.status}`);
    if (hop.dhcp) parts.push(`DHCP: ${hop.dhcp.phase}${hop.dhcp.assignedIp ? ` (${hop.dhcp.assignedIp})` : ''}`);
    if (!parts.length && f.dstMac) parts.push(`L2宛先MAC: ${f.dstMac}`);
    return parts.join(' ／ ') || 'ヘッダー変化なし（転送継続）';
  }

  function collectTraceProtocols(steps) {
    const tags = new Set();
    for (const h of steps) {
      if (h.frame?.srcMac || h.macLearning) tags.add('Ethernet');
      if (h.arp) tags.add('ARP');
      if (h.vlan) tags.add('VLAN');
      if (h.frame?.srcIp) tags.add('IPv4');
      if (h.routing) tags.add('ルーティング');
      if (h.nat) tags.add('NAT/NAPT');
      if (h.acl) tags.add('ACL');
      if (h.dns) tags.add('DNS');
      if (h.dhcp) tags.add('DHCP');
      if (h.tcp || h.frame?.protocol === 'TCP' || h.frame?.protocol === 'UDP') tags.add(h.frame?.protocol || 'TCP');
    }
    return [...tags];
  }

  function startPlayLoop(container) {
    stopAnim();
    if (!ui.animSteps.length) return;
    if (ui.animIndex >= ui.animSteps.length - 1) ui.animIndex = 0;
    ui.animPlaying = true;
    render(container);
    ui.animTimer = setInterval(() => {
      if (ui.animIndex >= ui.animSteps.length - 1) {
        stopAnim();
        render(container);
        return;
      }
      ui.animIndex += 1;
      render(container);
    }, ui.animSpeedMs);
  }

  function renderSvg(sim) {
    const devs = Object.values(sim.state.devices);
    const activeHop = ui.animSteps[ui.animIndex] || null;
    const prevHop = ui.animIndex > 0 ? ui.animSteps[ui.animIndex - 1] : null;
    const visitedIds = new Set(ui.animSteps.slice(0, ui.animIndex + 1).map(h => h.deviceId));
    const stopId = ui.lastTrace?.stoppedAtDevice || null;

    const linksSvg = sim.state.links.map(l => {
      const a = sim.getDevice(l.a.deviceId);
      const b = sim.getDevice(l.b.deviceId);
      if (!a || !b) return '';
      const activeEdge = visitedIds.has(a.id) && visitedIds.has(b.id);
      const isCurrentSegment = prevHop && activeHop && (
        (prevHop.deviceId === a.id && activeHop.deviceId === b.id) ||
        (prevHop.deviceId === b.id && activeHop.deviceId === a.id)
      );
      const stroke = l.up === false ? '#c9372c' : l.stpState === 'blocking' ? '#d97706' : isCurrentSegment ? '#2563eb' : activeEdge ? '#1f5fd6' : '#1b7f4b';
      const dash = l.up === false ? '6 4' : l.stpState === 'blocking' ? '4 4' : '';
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      return `
        <line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${stroke}" stroke-width="${isCurrentSegment ? 4.8 : activeEdge ? 3.4 : 2.2}" stroke-dasharray="${dash}" />
        <rect x="${mx - 44}" y="${my - 9}" width="88" height="16" rx="4" fill="#fff" stroke="#d0dce8" />
        <text x="${mx}" y="${my + 2}" text-anchor="middle" font-size="9" fill="${l.up === false ? '#c9372c' : '#475569'}" font-family="Consolas,monospace">${esc(l.up === false ? '✕ DOWN' : l.stpState === 'blocking' ? 'STP BLK' : `${l.a.ifName}-${l.b.ifName}`)}</text>
      `;
    }).join('');

    const icons = { pc: '💻', server: '🖥', 'l2-switch': '🔀', 'l3-switch': '⚡', router: '📡', firewall: '🛡' };
    const nodesSvg = devs.map(d => {
      const isStop = stopId === d.id && ui.animIndex >= ui.animSteps.length - 1 && ui.lastTrace && !ui.lastTrace.delivered;
      const isCurrent = activeHop?.deviceId === d.id;
      const isSel = ui.selectedDeviceId === d.id;
      const ip = sim.getAllInterfaces(d).find(i => i.ip)?.ip || d.type;
      const stroke = isStop ? '#c9372c' : isCurrent ? '#2563eb' : isSel ? '#1f5fd6' : '#94a3b8';
      const fill = isStop ? '#fdeceb' : isCurrent ? '#dbeafe' : isSel ? '#e8f1fe' : '#fff';
      return `
        <g data-svg-dev="${esc(d.id)}" style="cursor:pointer;" tabindex="0" role="button" aria-label="${esc(d.name)}">
          <rect x="${d.x - 58}" y="${d.y - 28}" width="116" height="56" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="${isCurrent || isStop || isSel ? 3 : 1.6}" />
          <text x="${d.x}" y="${d.y - 8}" text-anchor="middle" font-size="11" font-weight="700" fill="#17212e">${icons[d.type] || '⚙'} ${esc(d.id)}</text>
          <text x="${d.x}" y="${d.y + 7}" text-anchor="middle" font-size="9.5" fill="#475569" font-family="Consolas,monospace">${esc(ip)}</text>
          <text x="${d.x}" y="${d.y + 20}" text-anchor="middle" font-size="8.8" fill="${isStop ? '#c9372c' : '#64748b'}">${isStop ? '✕ 破棄' : isCurrent ? '● 処理中' : esc(d.acl ? `ACL:${d.acl.mode}` : d.type)}</text>
        </g>
      `;
    }).join('');

    const packetBadge = activeHop && sim.getDevice(activeHop.deviceId)
      ? (() => {
          const d = sim.getDevice(activeHop.deviceId);
          const color = activeHop.status === 'dropped' ? '#c9372c' : activeHop.status === 'delivered' ? '#1b7f4b' : activeHop.dir === '復路' ? '#0f766e' : '#1f5fd6';
          return `
            <g>
              <circle cx="${d.x + 50}" cy="${d.y - 24}" r="11" fill="${color}" stroke="#fff" stroke-width="2" />
              <text x="${d.x + 50}" y="${d.y - 20.5}" text-anchor="middle" font-size="9" font-weight="700" fill="#fff">${activeHop.status === 'dropped' ? '!' : activeHop.dir === '復路' ? '◀' : '▶'}</text>
            </g>
          `;
        })()
      : '';

    const transitMarker = prevHop && activeHop && prevHop.deviceId !== activeHop.deviceId
      ? (() => {
          const fromDev = sim.getDevice(prevHop.deviceId);
          const toDev = sim.getDevice(activeHop.deviceId);
          if (!fromDev || !toDev) return '';
          const px = (fromDev.x + toDev.x * 2) / 3;
          const py = (fromDev.y + toDev.y * 2) / 3;
          const col = activeHop.status === 'dropped' ? '#c9372c' : activeHop.dir === '復路' ? '#0f766e' : '#2563eb';
          return `<g><circle cx="${px}" cy="${py}" r="8" fill="${col}" stroke="#fff" stroke-width="2" /><text x="${px}" y="${py + 3}" text-anchor="middle" font-size="8" font-weight="700" fill="#fff">✉</text></g>`;
        })()
      : '';

    const vbW = Math.round(760 / ui.zoom);
    const vbH = Math.round(325 / ui.zoom);
    return `<svg class="topo-svg" viewBox="0 0 ${vbW} ${vbH}" role="img" aria-label="ネットワーク構成図">${linksSvg}${nodesSvg}${transitMarker}${packetBadge}</svg>`;
  }

  function renderHeaderDiffPanel(hop) {
    if (!hop) return '';
    const f = hop.frame || hop.headerAfter || {};
    const hb = hop.headerBefore || {};
    const rows = [];

    // 1. Ethernet / MAC
    if (f.srcMac || f.dstMac) {
      rows.push(`<div class="hdr-row"><span class="hdr-tag">Ethernet</span> <code>${esc(f.srcMac || '-')} → ${esc(f.dstMac || '-')}</code> <span style="color:var(--text-sub);">(${esc(f.ethertype || '0x0800')})</span></div>`);
    }
    // 2. VLANタグ
    if (hop.vlan) {
      const tagLabel = hop.vlan.tagAction || (hop.vlan.tagged ? `802.1Qタグあり (VLAN ${hop.vlan.vlanId})` : `VLAN ${hop.vlan.vlanId} (アクセス)`);
      rows.push(`<div class="hdr-row"><span class="hdr-tag">VLAN</span> <strong>${esc(tagLabel)}</strong></div>`);
    }
    // 3. ARP要求と応答
    if (hop.arp) {
      rows.push(`<div class="hdr-row"><span class="hdr-tag">ARP</span> <div><code>${esc(hop.arp.request)}</code><br /><code>${esc(hop.arp.reply)}</code></div></div>`);
    }
    // 4. MACアドレス学習
    if (hop.macLearning) {
      const m = hop.macLearning;
      rows.push(`<div class="hdr-row"><span class="hdr-tag">MAC学習</span> <code>${esc(m.inPort)}</code>で送信元 <code>${esc(m.srcMac)}</code> を学習 → 宛先 <code>${esc(m.dstMac)}</code> を <code>${esc(m.outPort)}</code> へ転送</div>`);
    }
    // 5. IPパケット & TTL変化
    if (f.srcIp || f.dstIp) {
      const ttlChanged = hop.ttlBefore != null && hop.ttlAfter != null && hop.ttlBefore !== hop.ttlAfter;
      const ipChanged = (hb.srcIp && hb.srcIp !== f.srcIp) || (hb.dstIp && hb.dstIp !== f.dstIp);
      rows.push(`
        <div class="hdr-row">
          <span class="hdr-tag">IPv4 / TTL</span>
          <span>
            ${ipChanged ? `<code style="text-decoration:line-through; color:var(--text-sub);">${esc(hb.srcIp)}→${esc(hb.dstIp)}</code> ⇒ ` : ''}
            <code style="${ipChanged ? 'color:var(--brand); font-weight:700;' : ''}">${esc(f.srcIp || '-')} → ${esc(f.dstIp || '-')}</code>
            ${hop.ttlAfter != null ? ` | TTL: ${ttlChanged ? `<strong style="color:${hop.ttlAfter === 0 ? 'var(--err)' : 'var(--warn)'};">${hop.ttlBefore} → ${hop.ttlAfter}</strong>` : `<code>${hop.ttlAfter}</code>`}` : ''}
          </span>
        </div>
      `);
    }
    // 6. ルーティング判断
    if (hop.routing) {
      rows.push(`<div class="hdr-row"><span class="hdr-tag">ルーティング</span> 経路 <code>${esc(hop.routing.matchedCidr)}</code> (${esc(hop.routing.protocol)}) → 次ホップ <code>${esc(hop.routing.nextHop)}</code> (${esc(hop.routing.outIf)})</div>`);
    }
    // 7. NAT変換
    if (hop.nat) {
      rows.push(`<div class="hdr-row"><span class="hdr-tag" style="background:#fef3c7; color:#92400e;">NAT (${esc(hop.nat.type)})</span> <code>${esc(hop.nat.before)}</code> <strong>⇒</strong> <code style="color:var(--brand); font-weight:700;">${esc(hop.nat.after)}</code></div>`);
    }
    // 8. ACL判定
    if (hop.acl) {
      const a = hop.acl;
      rows.push(`<div class="hdr-row"><span class="hdr-tag" style="background:${a.action === 'permit' ? 'var(--ok-bg)' : 'var(--err-bg)'}; color:${a.action === 'permit' ? 'var(--ok)' : 'var(--err)'};">ACL (${esc(a.mode)})</span> <code>${esc(a.ruleId || 'default')}</code> ${a.ruleOrder ? `(#${a.ruleOrder})` : ''} → <strong>${a.action === 'permit' ? '許可' : '破棄'}</strong></div>`);
    }
    // 9. TCP / L4ポート
    if (hop.tcp || f.dstPort) {
      rows.push(`<div class="hdr-row"><span class="hdr-tag">L4 (${esc(f.protocol || 'TCP')})</span> <code>${f.srcPort ?? '-'} → ${f.dstPort ?? '-'}</code>${hop.tcp ? ` <span class="badge badge-info">${esc(hop.tcp.flags)}</span>` : ''}</div>`);
    }
    // 10. DNS
    if (hop.dns) {
      rows.push(`<div class="hdr-row"><span class="hdr-tag">DNS</span> 問い合わせ <code>${esc(hop.dns.query)}</code> (${esc(hop.dns.recordType)}) → <strong>${esc(hop.dns.answer || hop.dns.status)}</strong></div>`);
    }
    // 11. DHCP
    if (hop.dhcp) {
      rows.push(`<div class="hdr-row"><span class="hdr-tag">DHCP</span> フェーズ <strong>${esc(hop.dhcp.phase)}</strong>${hop.dhcp.offeredIp ? ` / 提案IP: <code>${esc(hop.dhcp.offeredIp)}/${hop.dhcp.cidr}</code>` : ''}${hop.dhcp.assignedIp ? ` / 確定IP: <code>${esc(hop.dhcp.assignedIp)}/${hop.dhcp.cidr}</code>` : ''}</div>`);
    }

    return rows.length ? `<div class="hdr-grid">${rows.join('')}</div>` : '';
  }

  function render(container, opts = {}) {
    if (opts.subTab) ui.subTab = opts.subTab;
    if (opts.deviceId) ui.selectedDeviceId = opts.deviceId;
    syncDefaults();

    const sim = bridge.networkSimulator;
    const job = bridge.getNetworkJob();
    const tabs = [
      { id: 'topology', label: '構成図・パケット可視化' },
      { id: 'config', label: '機器・ポート・ACL編集' },
      { id: 'cli', label: 'ネットワークCLI' },
      { id: 'matrix', label: '到達性マトリクス' },
      { id: 'ipam', label: 'IP管理台帳 (VLSM)' },
      { id: 'diff', label: '変更前後比較・実機との差異' },
    ];

    let body = '';
    if (ui.subTab === 'topology') {
      const endpoints = Object.values(sim.state.devices).filter(d => d.type === 'pc' || d.type === 'server');
      const curHop = ui.animSteps[ui.animIndex] || null;
      body = `
        <div class="card" style="display:flex; flex-wrap:wrap; gap:6px; align-items:center;">
          <select class="select" data-sim-mode aria-label="可視化モード">
            <option value="packet" ${ui.simMode === 'packet' ? 'selected' : ''}>ICMP / TCP / UDP</option>
            <option value="dns" ${ui.simMode === 'dns' ? 'selected' : ''}>DNS問い合わせ</option>
            <option value="dhcp" ${ui.simMode === 'dhcp' ? 'selected' : ''}>DHCP (DORA)</option>
          </select>
          <select class="select" data-probe-src aria-label="送信元機器">${endpoints.map(e => `<option value="${esc(e.id)}" ${e.id === ui.probe.srcDeviceId ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select>
          ${ui.simMode === 'packet' ? `
            <input class="input" style="width:128px;" data-probe-dst value="${esc(ui.probe.dstIp)}" placeholder="宛先IP" aria-label="宛先IP" />
            <select class="select" data-probe-proto aria-label="プロトコル">${['ICMP', 'TCP', 'UDP'].map(p => `<option value="${p}" ${ui.probe.protocol === p ? 'selected' : ''}>${p}</option>`).join('')}</select>
            ${ui.probe.protocol !== 'ICMP' ? `<input class="input" type="number" style="width:72px;" data-probe-port value="${esc(ui.probe.dstPort)}" aria-label="宛先ポート" />` : ''}
          ` : ui.simMode === 'dns' ? `
            <input class="input" style="width:185px;" data-probe-host value="${esc(ui.probe.hostname)}" placeholder="ホスト名 (例: portal.corp.local)" aria-label="問い合わせホスト名" />
          ` : '<span style="font-size:12px; color:var(--text-sub);">DISCOVER → OFFER → REQUEST → ACK</span>'}
          <button type="button" class="btn btn-primary btn-xs" data-net-trace-btn>▶ 通信シミュレーション</button>
          <div style="margin-left:auto; display:flex; gap:4px;">
            <button type="button" class="btn btn-secondary btn-xs" data-zoom-out title="縮小">-</button>
            <button type="button" class="btn btn-secondary btn-xs" data-zoom-reset title="等倍">${Math.round(ui.zoom * 100)}%</button>
            <button type="button" class="btn btn-secondary btn-xs" data-zoom-in title="拡大">+</button>
          </div>
        </div>
        ${ui.validationError ? `<div class="inline-error" role="alert">${esc(ui.validationError)}</div>` : ''}

        <div class="topo-viewport">${renderSvg(sim)}</div>

        ${ui.animSteps.length ? `
          <div class="card">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px; margin-bottom:8px;">
              <div>
                <strong>パケット処理ステップ (${ui.animIndex + 1} / ${ui.animSteps.length})</strong>
                <span class="badge ${ui.lastTrace?.delivered ? 'badge-ok' : 'badge-err'}" style="margin-left:6px;">${ui.lastTrace?.delivered ? '通信成立' : '通信失敗'}</span>
              </div>
              <div style="display:flex; gap:5px; flex-wrap:wrap; align-items:center;">
                <label style="font-size:11.5px; display:inline-flex; align-items:center; gap:4px;"><input type="checkbox" data-anim-auto ${ui.autoAdvance ? 'checked' : ''} /> 自動進行</label>
                <button type="button" class="btn btn-secondary btn-xs" data-anim-first ${ui.animIndex <= 0 ? 'disabled' : ''}>⏮ 最初</button>
                <button type="button" class="btn btn-secondary btn-xs" data-anim-prev ${ui.animIndex <= 0 ? 'disabled' : ''}>◀ 戻る</button>
                <button type="button" class="btn btn-primary btn-xs" data-anim-play>${ui.animPlaying ? '⏸ 一時停止' : '▶ 再生'}</button>
                <button type="button" class="btn btn-secondary btn-xs" data-anim-next ${ui.animIndex >= ui.animSteps.length - 1 ? 'disabled' : ''}>次へ ▶</button>
                <select class="select" data-anim-speed aria-label="再生速度" style="padding:3px 6px; font-size:11.5px;">
                  ${SPEED_OPTIONS.map(s => `<option value="${s.ms}" ${ui.animSpeedMs === s.ms ? 'selected' : ''}>速度 ${s.label}</option>`).join('')}
                </select>
              </div>
            </div>

            <div style="display:flex; gap:4px; flex-wrap:wrap; margin-bottom:8px;">
              ${ui.animSteps.map((st, idx) => `<button type="button" class="btn btn-xs ${idx === ui.animIndex ? 'btn-primary' : 'btn-secondary'}" data-anim-jump="${idx}" style="font-size:11px; padding:2px 7px; ${st.status === 'dropped' ? 'border-color:var(--err); color:var(--err);' : ''}">${idx + 1}. ${esc(st.deviceId)}</button>`).join('')}
            </div>

            ${curHop ? `
              <div class="card-muted" style="border-left:4px solid ${curHop.status === 'dropped' ? 'var(--err)' : curHop.status === 'delivered' ? 'var(--ok)' : 'var(--brand)'};">
                <div style="display:flex; flex-wrap:wrap; gap:6px; align-items:center;">
                  <span class="badge badge-info">${esc(curHop.stepLabel)}</span>
                  <strong>${esc(curHop.deviceName)}</strong>
                  <span class="badge badge-neutral">${esc(curHop.layer)}</span>
                  <strong>${esc(curHop.action)}</strong>
                  ${collectTraceProtocols(ui.animSteps).map(p => `<span class="badge badge-neutral" style="font-size:10px;">${esc(p)}</span>`).join('')}
                </div>
                <div style="display:grid; gap:4px; margin-top:7px; font-size:12.5px;">
                  <div data-sync-caption><strong>何が起きたか：</strong>${esc(summarizeHopCaption(curHop))}</div>
                  <div><strong>なぜ起きたか：</strong>${esc(curHop.decision || curHop.detail)}</div>
                  <div><strong>どこが変化したか：</strong>${esc(summarizeHopChanges(curHop))}</div>
                </div>
                ${renderHeaderDiffPanel(curHop)}
              </div>
            ` : ''}

            ${ui.lastTrace && !ui.lastTrace.delivered
              ? `<div class="inline-error" role="alert" style="margin-top:8px;">通信失敗の原因 [${esc(ui.lastTrace.stoppedAtDevice || '-')} / ${esc(ui.lastTrace.layer || '-')}]: ${esc(ui.lastTrace.stoppedReason)}</div>`
              : `<div style="font-size:12px; color:var(--ok); font-weight:600; margin-top:6px;">✓ 往復通信が正常完了しました（往路 ${ui.lastTrace.forwardHops?.length || 0} / 復路 ${ui.lastTrace.returnHops?.length || 0} ステップ）</div>`}
          </div>
        ` : '<div class="card-muted">「通信シミュレーション」を押すと、Ethernet・ARP・MAC学習・IP・ルーティング・TTL・VLANタグ・NAT変換・ACL判定・TCP・DNS・DHCPの処理とヘッダー変化をステップ再生できます。</div>'}
      `;
    } else if (ui.subTab === 'config') {
      const devs = Object.values(sim.state.devices);
      const dev = sim.getDevice(ui.selectedDeviceId) || devs[0];
      body = `
        <div class="app-split" style="min-height:430px;">
          <div class="app-side">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
              <strong style="font-size:11px;">機器一覧</strong>
              <button type="button" class="btn btn-secondary btn-xs" data-add-device>+ 機器配置</button>
            </div>
            ${devs.map(d => `<button type="button" class="side-btn ${d.id === dev?.id ? 'active' : ''}" data-pick-dev="${esc(d.id)}"><span>${esc(d.id)}</span><span class="badge badge-neutral">${esc(d.type)}</span></button>`).join('')}
            <strong style="font-size:11px; margin-top:8px;">ケーブル接続</strong>
            ${sim.state.links.map(l => `
              <div style="background:#fff; border:1px solid var(--border); border-radius:4px; padding:5px; font-size:11px;">
                <code>${esc(l.id)}: ${esc(l.a.deviceId)}⇔${esc(l.b.deviceId)}</code>
                <div style="display:flex; gap:4px; margin-top:4px;">
                  <button type="button" class="btn btn-secondary btn-xs" data-link-toggle="${esc(l.id)}">${l.up ? 'DOWN' : 'UP'}</button>
                  <button type="button" class="btn btn-subtle btn-xs" data-link-del="${esc(l.id)}">取り外し</button>
                </div>
              </div>
            `).join('')}
            <div style="background:#fff; border:1px solid var(--border); border-radius:4px; padding:6px; margin-top:6px; font-size:11px;">
              <strong>＋ 新規ケーブル接続</strong>
              <select class="select" style="width:100%; margin-top:4px;" data-conn-a aria-label="接続元ポート">
                ${devs.flatMap(d => (d.interfaces || []).map(i => `<option value="${esc(d.id)}::${esc(i.name)}">${esc(d.id)}:${esc(i.name)}</option>`)).join('')}
              </select>
              <select class="select" style="width:100%; margin-top:4px;" data-conn-b aria-label="接続先ポート">
                ${devs.flatMap(d => (d.interfaces || []).map(i => `<option value="${esc(d.id)}::${esc(i.name)}">${esc(d.id)}:${esc(i.name)}</option>`)).join('')}
              </select>
              <button type="button" class="btn btn-primary btn-xs" style="width:100%; margin-top:4px;" data-conn-add>ケーブルを接続</button>
            </div>
          </div>
          <div class="app-main">
            ${dev ? `
              <div class="card">
                <h4>機器基本情報・位置・名称変更</h4>
                <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:flex-end;">
                  <label style="font-size:12px;">機器名<br /><input class="input" data-dev-name value="${esc(dev.name)}" /></label>
                  <label style="font-size:12px;">X<br /><input class="input" type="number" style="width:68px;" data-dev-x value="${dev.x}" /></label>
                  <label style="font-size:12px;">Y<br /><input class="input" type="number" style="width:68px;" data-dev-y value="${dev.y}" /></label>
                  ${dev.type !== 'l2-switch' ? `<label style="font-size:12px;">デフォルトGW<br /><input class="input" style="width:125px;" data-dev-gw value="${esc(dev.gateway || '')}" /></label>
                  <label style="font-size:12px;">DNS<br /><input class="input" style="width:125px;" data-dev-dns value="${esc(dev.dnsServer || '')}" /></label>` : ''}
                  <button type="button" class="btn btn-primary btn-xs" data-save-dev>適用</button>
                </div>
              </div>
              <div class="card">
                <h4>インターフェース・ポート・IP・VLAN設定</h4>
                ${(dev.interfaces || []).map((i, idx) => `
                  <div style="display:flex; flex-wrap:wrap; gap:6px; align-items:center; margin-bottom:6px; padding:6px; background:var(--bg-secondary); border-radius:4px;">
                    <code style="min-width:54px;">${esc(i.name)}</code>
                    <select class="select" data-if-up="${idx}"><option value="true" ${i.up !== false ? 'selected' : ''}>UP</option><option value="false" ${i.up === false ? 'selected' : ''}>DOWN</option></select>
                    ${dev.type !== 'l2-switch' ? `<input class="input" style="width:118px;" data-if-ip="${idx}" value="${esc(i.ip || '')}" placeholder="IPv4" />/<input class="input" type="number" style="width:54px;" data-if-cidr="${idx}" value="${i.cidr ?? 24}" />` : `
                      <select class="select" data-if-vmode="${idx}"><option value="access" ${i.vlanMode === 'access' ? 'selected' : ''}>access</option><option value="trunk" ${i.vlanMode === 'trunk' ? 'selected' : ''}>trunk</option></select>
                      <input class="input" type="number" style="width:58px;" data-if-avlan="${idx}" value="${i.accessVlan || 1}" title="Access VLAN" />
                      <input class="input" style="width:80px;" data-if-tvlan="${idx}" value="${esc((i.allowedVlans || [1]).join(','))}" title="Trunk許可VLAN" />
                    `}
                    <button type="button" class="btn btn-primary btn-xs" data-save-if="${idx}">反映</button>
                  </div>
                `).join('')}
              </div>
              ${dev.acl ? `
                <div class="card">
                  <h4>ACL設定（モード: ${esc(dev.acl.mode)} / 暗黙: ${esc(dev.acl.defaultAction || 'deny')}）</h4>
                  <table class="data-table">
                    <thead><tr><th>順</th><th>ID</th><th>動作</th><th>Proto</th><th>送信元→宛先</th><th>Port</th><th>状態</th><th>操作</th></tr></thead>
                    <tbody>
                      ${dev.acl.rules.map((r, ri) => `
                        <tr>
                          <td>#${ri + 1}</td>
                          <td><code>${esc(r.id)}</code></td>
                          <td><span class="badge ${r.action === 'permit' ? 'badge-ok' : 'badge-err'}">${esc(r.action)}</span></td>
                          <td>${esc(r.protocol || 'any')}</td>
                          <td><code>${esc(r.srcCidr || 'any')}→${esc(r.dstCidr || 'any')}</code></td>
                          <td>${r.srcPort ? `s:${r.srcPort} ` : ''}d:${esc(r.dstPort ?? 'any')}</td>
                          <td>${r.enabled !== false ? 'ON' : 'OFF'}</td>
                          <td><button type="button" class="btn btn-secondary btn-xs" data-acl-toggle="${ri}">${r.enabled !== false ? '無効化' : '有効化'}</button></td>
                        </tr>
                      `).join('')}
                    </tbody>
                  </table>
                </div>
              ` : ''}
              ${dev.dnsRecords ? `
                <div class="card">
                  <h4>DNS Aレコード</h4>
                  <div style="display:flex; gap:6px; margin-bottom:6px; flex-wrap:wrap;">
                    <input class="input" data-dns-h placeholder="ホスト名" /><input class="input" data-dns-ip placeholder="IPv4" />
                    <button type="button" class="btn btn-primary btn-xs" data-dns-add>登録</button>
                  </div>
                  <div style="font-family:var(--font-mono); font-size:12px;">${Object.entries(dev.dnsRecords).map(([h, ip]) => `${esc(h)} → ${esc(ip)}`).join('<br />') || '(なし)'}</div>
                </div>
              ` : ''}
              ${dev.dhcpServer ? `
                <div class="card">
                  <h4>DHCPサーバー設定</h4>
                  <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
                    <label><input type="checkbox" data-dhcp-en ${dev.dhcpServer.enabled ? 'checked' : ''} /> DHCP有効</label>
                    <label style="font-size:12px;">配布GW <input class="input" style="width:120px;" data-dhcp-gw value="${esc(dev.dhcpServer.gateway || '')}" /></label>
                    <button type="button" class="btn btn-primary btn-xs" data-dhcp-save>適用</button>
                  </div>
                </div>
              ` : ''}
              ${dev.nat ? `
                <div class="card">
                  <h4>NAT / NAPT</h4>
                  <label><input type="checkbox" data-nat-snat ${dev.nat.snatEnabled ? 'checked' : ''} /> 送信元NAPT有効</label>
                  <button type="button" class="btn btn-primary btn-xs" data-nat-save>適用</button>
                  ${(dev.nat.dnatRules || []).map((dr, di) => `<div style="margin-top:6px;"><code>${esc(dr.id)}</code> ${esc(dr.publicIp)}:${dr.publicPort}→${esc(dr.insideIp)}:${dr.insidePort} <button type="button" class="btn btn-secondary btn-xs" data-dnat-toggle="${di}">${dr.enabled ? '無効化' : '有効化'}</button></div>`).join('')}
                </div>
              ` : ''}
              ${(dev.type === 'router' || dev.type === 'l3-switch' || dev.type === 'firewall') ? `
                <div class="card">
                  <h4>静的ルーティング（Static Routes）</h4>
                  <div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:6px;">
                    <input class="input" style="width:140px;" data-rt-cidr placeholder="宛先CIDR (例: 10.80.2.0/24)" />
                    <input class="input" style="width:130px;" data-rt-nh placeholder="次ホップIP" />
                    <button type="button" class="btn btn-primary btn-xs" data-rt-add>ルート追加</button>
                  </div>
                  <div style="font-family:var(--font-mono); font-size:12px;">${(dev.staticRoutes || []).map((r, ri) => `<div><code>${esc(r.destCidr)}</code> via <code>${esc(r.nextHop)}</code> <button type="button" class="btn btn-subtle btn-xs" data-rt-del="${ri}">削除</button></div>`).join('') || '(登録なし)'}</div>
                </div>
              ` : ''}
              ${dev.ospf ? `
                <div class="card">
                  <h4>OSPF設定（教育用論理モデル）</h4>
                  <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
                    <label><input type="checkbox" data-ospf-en ${dev.ospf.enabled ? 'checked' : ''} /> OSPF有効</label>
                    <label style="font-size:12px;">Area <input class="input" type="number" style="width:70px;" data-ospf-area value="${dev.ospf.area ?? 0}" /></label>
                    <button type="button" class="btn btn-primary btn-xs" data-ospf-save>適用</button>
                  </div>
                </div>
              ` : ''}
              ${dev.stp ? `
                <div class="card">
                  <h4>STP設定（教育用論理モデル）</h4>
                  <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
                    <label style="font-size:12px;">Bridge Priority <input class="input" type="number" step="4096" style="width:92px;" data-stp-prio value="${dev.stp.bridgePriority ?? 32768}" /></label>
                    <button type="button" class="btn btn-primary btn-xs" data-stp-save>適用</button>
                    <span class="badge badge-info">${dev.stp.isRoot ? 'Root Bridge' : `Root: ${esc(dev.stp.rootBridgeId || '-')}`}</span>
                  </div>
                </div>
              ` : ''}
            ` : ''}
          </div>
        </div>
      `;
    } else if (ui.subTab === 'cli') {
      body = `
        <div class="dark-pane" style="min-height:420px; border-radius:6px; overflow:hidden;">
          <div style="flex:1; padding:10px; overflow:auto; white-space:pre-wrap; font-size:12.5px;">${esc(ui.cliHistory.join('\n\n') || 'ネットワーク診断CLI（Claude Code NetworkProvider 共通仕様）\n対応: ping / traceroute / tracert / ip addr / ip route / arp -a / nslookup / dig / show interfaces / show vlan / show acl / show mac')}</div>
          <form style="display:flex; gap:6px; padding:8px; background:#0f151d;" data-net-cli-form>
            <input class="input" style="flex:1; background:#141c26; color:#fff; border-color:#334155;" data-net-cli-input placeholder="例: ping 10.20.2.10 / show acl / ip route" />
            <button type="submit" class="btn btn-primary btn-xs">実行</button>
          </form>
        </div>
      `;
    } else if (ui.subTab === 'matrix') {
      const { endpoints, matrix } = sim.computeReachabilityMatrix(ui.matrixProbe);
      body = `
        <div class="card" style="display:flex; gap:6px; flex-wrap:wrap;">
          <button type="button" class="btn ${ui.matrixProbe.protocol === 'ICMP' ? 'btn-primary' : 'btn-secondary'} btn-xs" data-mx="ICMP:">ICMP</button>
          <button type="button" class="btn ${ui.matrixProbe.dstPort === 80 ? 'btn-primary' : 'btn-secondary'} btn-xs" data-mx="TCP:80">TCP/80</button>
          <button type="button" class="btn ${ui.matrixProbe.dstPort === 443 ? 'btn-primary' : 'btn-secondary'} btn-xs" data-mx="TCP:443">TCP/443</button>
          <button type="button" class="btn ${ui.matrixProbe.dstPort === 53 ? 'btn-primary' : 'btn-secondary'} btn-xs" data-mx="UDP:53">UDP/53 (DNS)</button>
          <button type="button" class="btn ${ui.matrixProbe.dstPort === 5432 ? 'btn-primary' : 'btn-secondary'} btn-xs" data-mx="TCP:5432">TCP/5432 (DB)</button>
        </div>
        <div style="overflow-x:auto;">
          <table class="data-table">
            <thead><tr><th>送信元＼宛先</th>${endpoints.map(e => `<th>${esc(e.id)}</th>`).join('')}</tr></thead>
            <tbody>
              ${matrix.map(row => `<tr><th>${esc(row.srcId)}</th>${row.targets.map(t => t.status === 'self' ? '<td style="text-align:center;">—</td>' : `<td title="${esc(t.reason)}" style="text-align:center; background:${t.status === 'ok' ? 'var(--ok-bg)' : 'var(--err-bg)'}; color:${t.status === 'ok' ? 'var(--ok)' : 'var(--err)'}; font-weight:700;">${t.status === 'ok' ? 'OK' : t.directionFailed === 'return' ? '復路NG' : 'NG'}</td>`).join('')}</tr>`).join('')}
            </tbody>
          </table>
        </div>
      `;
    } else if (ui.subTab === 'ipam') {
      const ledger = sim.state.ipLedger || [];
      body = `
        <div class="card">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px; margin-bottom:8px;">
            <strong>IP管理台帳（親: <code>${esc(job?.vlsmBaseCidr || '192.168.10.0/24')}</code>）</strong>
            <div style="display:flex; gap:6px;">
              <button type="button" class="btn btn-primary btn-xs" data-ipam-validate-btn>VLSM設計を検証</button>
              ${job?.id === 'NE-01' ? '<button type="button" class="btn btn-secondary btn-xs" data-ipam-apply-btn>機器へ反映</button>' : ''}
            </div>
          </div>
          <div style="overflow-x:auto;">
            <table class="data-table">
              <thead><tr><th>部門</th><th>必要台数</th><th>割当CIDR</th><th>GW</th><th>利用可能範囲</th></tr></thead>
              <tbody>
                ${ledger.map((r, i) => {
                  let info = null;
                  try { if (r.cidr) info = IPv4.parseCidr(r.cidr); } catch { info = null; }
                  return `<tr><td>${esc(r.name)}</td><td>${r.requiredHosts || '-'}</td><td><input class="input" style="width:145px;" data-ipam-cidr="${i}" value="${esc(r.cidr || '')}" /></td><td><input class="input" style="width:125px;" data-ipam-gw="${i}" value="${esc(r.gateway || (info ? info.firstHost : ''))}" /></td><td><code>${info ? `${info.firstHost}〜${info.lastHost} (${info.usableHosts}台)` : '—'}</code></td></tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>
          ${ui.lastVlsm ? `<div class="card-muted" style="margin-top:8px; border-left:4px solid ${ui.lastVlsm.valid ? 'var(--ok)' : 'var(--err)'};">${ui.lastVlsm.valid ? '✓ VLSM検証合格（重複なし・容量充足）' : esc(ui.lastVlsm.errors.join(' / '))}</div>` : ''}
        </div>
      `;
    } else {
      const initSnap = bridge.getNetworkProgress().initialSnapshotByJob[job?.id] || job?.initialTopology;
      const diffs = diffNetworkConfig(initSnap, sim.exportConfig());
      let beforeProbe = null;
      let afterProbe = null;
      if (initSnap && job?.defaultProbe?.srcDeviceId && job?.defaultProbe?.dstIp) {
        try {
          beforeProbe = new NetworkSimulator(initSnap).tracePacket(job.defaultProbe);
          afterProbe = sim.tracePacket(job.defaultProbe);
        } catch {
          beforeProbe = null;
        }
      }
      body = `
        ${beforeProbe && afterProbe ? `
          <div class="card">
            <h4>障害発生時（初期状態）と現在の疎通結果比較</h4>
            <table class="data-table">
              <thead><tr><th>時点</th><th>結果</th><th>停止機器 / 理由</th></tr></thead>
              <tbody>
                <tr><td>初期状態（障害発生時）</td><td><span class="badge ${beforeProbe.delivered ? 'badge-ok' : 'badge-err'}">${beforeProbe.delivered ? '疎通成立' : '疎通不可'}</span></td><td>${esc(beforeProbe.delivered ? '正常到達' : `${beforeProbe.stoppedAtDevice || '-'}: ${beforeProbe.stoppedReason || '-'}`)}</td></tr>
                <tr><td>現在の構成</td><td><span class="badge ${afterProbe.delivered ? 'badge-ok' : 'badge-err'}">${afterProbe.delivered ? '疎通成立' : '疎通不可'}</span></td><td>${esc(afterProbe.delivered ? '正常到達（復旧済み）' : `${afterProbe.stoppedAtDevice || '-'}: ${afterProbe.stoppedReason || '-'}`)}</td></tr>
              </tbody>
            </table>
          </div>
        ` : ''}
        <div class="card">
          <h4>設定変更前後の比較（${diffs.length}件の変更）</h4>
          ${diffs.length ? `<ul>${diffs.map(d => `<li><code>[${esc(d.kind)}]</code> ${esc(d.summary)}</li>`).join('')}</ul>` : '<p style="font-size:12.5px; color:var(--text-sub);">初期状態から変更はありません。</p>'}
        </div>
        <div class="card">
          <h4>教育用論理モデルと実機との差異（簡略化範囲の明示）</h4>
          <table class="data-table">
            <thead><tr><th>技術分野</th><th>本シミュレーターで再現する範囲</th><th>実機との差異・簡略化</th></tr></thead>
            <tbody>
              ${EDUCATIONAL_MODEL_LIMITATIONS.map(n => `<tr><td><strong>${esc(n.topic)}</strong></td><td>${esc(n.modelScope || n.detail)}</td><td>${esc(n.realDifference || '実プロトコルタイマー・実暗号処理なし')}</td></tr>`).join('')}
            </tbody>
          </table>
        </div>
      `;
    }

    container.innerHTML = `
      <div style="display:flex; flex-direction:column; height:100%;">
        <div class="net-tabs" role="tablist">${tabs.map(t => `<button type="button" role="tab" aria-selected="${ui.subTab === t.id}" class="net-tab ${ui.subTab === t.id ? 'active' : ''}" data-net-tab="${t.id}">${t.label}</button>`).join('')}</div>
        <div class="app-main" style="flex:1;">${body}</div>
      </div>
    `;

    container.querySelectorAll('[data-net-tab]').forEach(b => b.addEventListener('click', () => { stopAnim(); ui.subTab = b.dataset.netTab; render(container); }));
    container.querySelectorAll('[data-svg-dev]').forEach(g => {
      const openCfg = () => { ui.selectedDeviceId = g.dataset.svgDev; ui.subTab = 'config'; render(container); };
      g.addEventListener('click', openCfg);
      g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openCfg(); } });
    });

    container.querySelector('[data-zoom-in]')?.addEventListener('click', () => { ui.zoom = Math.min(1.6, +(ui.zoom + 0.15).toFixed(2)); render(container); });
    container.querySelector('[data-zoom-out]')?.addEventListener('click', () => { ui.zoom = Math.max(0.65, +(ui.zoom - 0.15).toFixed(2)); render(container); });
    container.querySelector('[data-zoom-reset]')?.addEventListener('click', () => { ui.zoom = 1.0; render(container); });

    container.querySelector('[data-sim-mode]')?.addEventListener('change', e => { stopAnim(); ui.simMode = e.target.value; ui.validationError = ''; render(container); });
    container.querySelector('[data-probe-proto]')?.addEventListener('change', e => { ui.probe.protocol = e.target.value; render(container); });

    container.querySelector('[data-net-trace-btn]')?.addEventListener('click', () => {
      stopAnim();
      ui.validationError = '';
      ui.probe.srcDeviceId = container.querySelector('[data-probe-src]').value;
      if (ui.simMode === 'dns') {
        ui.probe.hostname = container.querySelector('[data-probe-host]')?.value.trim() || '';
        if (!ui.probe.hostname) { ui.validationError = '問い合わせるホスト名を入力してください。'; render(container); return; }
        ui.lastTrace = sim.traceDnsQuery(ui.probe.srcDeviceId, ui.probe.hostname);
      } else if (ui.simMode === 'dhcp') {
        ui.lastTrace = sim.traceDhcpFlow(ui.probe.srcDeviceId);
      } else {
        ui.probe.dstIp = container.querySelector('[data-probe-dst]').value.trim();
        ui.probe.protocol = container.querySelector('[data-probe-proto]').value;
        const pEl = container.querySelector('[data-probe-port]');
        ui.probe.dstPort = pEl ? Number(pEl.value) : null;
        if (!IPv4.isValidIPv4(ui.probe.dstIp)) {
          ui.validationError = `宛先IPアドレス "${ui.probe.dstIp}" の形式が不正です（例: 10.20.2.10）。`;
          render(container);
          return;
        }
        ui.lastTrace = sim.tracePacket(ui.probe);
      }
      ui.animSteps = buildCombinedSteps(ui.lastTrace);
      ui.animIndex = ui.animSteps.length ? 0 : -1;
      if (ui.autoAdvance && ui.animSteps.length > 1) {
        startPlayLoop(container);
      } else {
        render(container);
      }
    });

    container.querySelector('[data-anim-auto]')?.addEventListener('change', e => {
      ui.autoAdvance = e.target.checked;
      if (!ui.autoAdvance) stopAnim();
      render(container);
    });

    container.querySelector('[data-anim-first]')?.addEventListener('click', () => { stopAnim(); ui.animIndex = 0; render(container); });
    container.querySelector('[data-anim-prev]')?.addEventListener('click', () => { stopAnim(); ui.animIndex = Math.max(0, ui.animIndex - 1); render(container); });
    container.querySelector('[data-anim-next]')?.addEventListener('click', () => { stopAnim(); ui.animIndex = Math.min(ui.animSteps.length - 1, ui.animIndex + 1); render(container); });
    container.querySelector('[data-anim-play]')?.addEventListener('click', () => {
      if (ui.animPlaying) { stopAnim(); render(container); return; }
      startPlayLoop(container);
    });
    container.querySelector('[data-anim-speed]')?.addEventListener('change', e => {
      ui.animSpeedMs = Number(e.target.value) || 850;
      if (ui.animPlaying) startPlayLoop(container);
      else render(container);
    });
    container.querySelectorAll('[data-anim-jump]').forEach(b => b.addEventListener('click', () => {
      stopAnim();
      ui.animIndex = Number(b.dataset.animJump);
      render(container);
    }));

    container.querySelectorAll('[data-pick-dev]').forEach(b => b.addEventListener('click', () => { ui.selectedDeviceId = b.dataset.pickDev; render(container); }));
    container.querySelector('[data-add-device]')?.addEventListener('click', () => {
      const id = `PC-EXTRA-${Object.keys(sim.state.devices).length + 1}`;
      sim.addDevice({ id, name: id, type: 'pc', x: 180, y: 260, interfaces: [{ name: 'eth0', ip: '', cidr: 24 }] });
      ui.selectedDeviceId = id;
      onToast?.(`機器 ${id} を配置しました。`, 'ok');
      onChange?.();
    });
    container.querySelectorAll('[data-link-toggle]').forEach(b => b.addEventListener('click', () => {
      const l = sim.state.links.find(x => x.id === b.dataset.linkToggle);
      if (l) { sim.setLinkState(l.id, !l.up); onChange?.(); }
    }));
    container.querySelectorAll('[data-link-del]').forEach(b => b.addEventListener('click', () => {
      sim.disconnectCable(b.dataset.linkDel);
      onChange?.();
    }));
    container.querySelector('[data-conn-add]')?.addEventListener('click', () => {
      const aVal = container.querySelector('[data-conn-a]')?.value || '';
      const bVal = container.querySelector('[data-conn-b]')?.value || '';
      const [aDev, aIf] = aVal.split('::');
      const [bDev, bIf] = bVal.split('::');
      if (!aDev || !bDev || (aDev === bDev && aIf === bIf)) {
        onToast?.('異なる2つのポートを選択してください。', 'warn');
        return;
      }
      try {
        sim.connectCable(aDev, aIf, bDev, bIf);
        onToast?.(`ケーブルを接続しました（${aDev}:${aIf} ⇔ ${bDev}:${bIf}）。`, 'ok');
        onChange?.();
      } catch (err) {
        onToast?.(`ケーブル接続エラー: ${err.message}`, 'warn');
      }
    });
    container.querySelector('[data-rt-add]')?.addEventListener('click', () => {
      const dev = sim.getDevice(ui.selectedDeviceId);
      const destCidr = container.querySelector('[data-rt-cidr]')?.value.trim();
      const nextHop = container.querySelector('[data-rt-nh]')?.value.trim();
      if (!dev || !destCidr || !IPv4.isValidIPv4(nextHop)) {
        onToast?.('有効な宛先CIDRと次ホップIPを入力してください。', 'warn');
        return;
      }
      dev.staticRoutes = [...(dev.staticRoutes || []), { destCidr, nextHop }];
      onToast?.(`静的ルート ${destCidr} via ${nextHop} を追加しました。`, 'ok');
      onChange?.();
    });
    container.querySelectorAll('[data-rt-del]').forEach(b => b.addEventListener('click', () => {
      const dev = sim.getDevice(ui.selectedDeviceId);
      if (dev?.staticRoutes) {
        dev.staticRoutes.splice(Number(b.dataset.rtDel), 1);
        onChange?.();
      }
    }));
    container.querySelector('[data-ospf-save]')?.addEventListener('click', () => {
      const dev = sim.getDevice(ui.selectedDeviceId);
      if (dev?.ospf) {
        dev.ospf.enabled = container.querySelector('[data-ospf-en]').checked;
        dev.ospf.area = Number(container.querySelector('[data-ospf-area]').value) || 0;
        sim.recomputeControlPlane();
        onToast?.(`${dev.id} のOSPF設定を更新しました。`, 'ok');
        onChange?.();
      }
    });
    container.querySelector('[data-stp-save]')?.addEventListener('click', () => {
      const dev = sim.getDevice(ui.selectedDeviceId);
      if (dev?.stp) {
        dev.stp.bridgePriority = Number(container.querySelector('[data-stp-prio]').value) || 32768;
        sim.recomputeControlPlane();
        onToast?.(`${dev.id} のSTP優先度を更新しました。`, 'ok');
        onChange?.();
      }
    });
    container.querySelector('[data-save-dev]')?.addEventListener('click', () => {
      sim.renameDevice(ui.selectedDeviceId, container.querySelector('[data-dev-name]').value);
      sim.moveDevice(ui.selectedDeviceId, Number(container.querySelector('[data-dev-x]').value), Number(container.querySelector('[data-dev-y]').value));
      const gwEl = container.querySelector('[data-dev-gw]');
      const dnsEl = container.querySelector('[data-dev-dns]');
      if (gwEl) sim.updateDevice(ui.selectedDeviceId, { gateway: gwEl.value.trim(), dnsServer: dnsEl.value.trim() });
      onToast?.(`${ui.selectedDeviceId} の設定を更新しました。`, 'ok');
      onChange?.();
    });
    container.querySelectorAll('[data-save-if]').forEach(b => b.addEventListener('click', () => {
      const idx = Number(b.dataset.saveIf);
      const dev = sim.getDevice(ui.selectedDeviceId);
      const iface = dev.interfaces[idx];
      iface.up = container.querySelector(`[data-if-up="${idx}"]`).value === 'true';
      if (dev.type !== 'l2-switch') {
        iface.ip = container.querySelector(`[data-if-ip="${idx}"]`).value.trim();
        iface.cidr = Number(container.querySelector(`[data-if-cidr="${idx}"]`).value);
      } else {
        iface.vlanMode = container.querySelector(`[data-if-vmode="${idx}"]`).value;
        iface.accessVlan = Number(container.querySelector(`[data-if-avlan="${idx}"]`).value) || 1;
        iface.allowedVlans = container.querySelector(`[data-if-tvlan="${idx}"]`).value.split(',').map(v => Number(v.trim())).filter(Boolean);
      }
      sim.recomputeControlPlane();
      onToast?.(`${dev.id} ${iface.name} を反映しました。`, 'ok');
      onChange?.();
    }));
    container.querySelectorAll('[data-acl-toggle]').forEach(b => b.addEventListener('click', () => {
      const r = sim.getDevice(ui.selectedDeviceId).acl.rules[Number(b.dataset.aclToggle)];
      r.enabled = r.enabled === false;
      onChange?.();
    }));
    container.querySelector('[data-dns-add]')?.addEventListener('click', () => {
      const h = container.querySelector('[data-dns-h]').value.trim().toLowerCase();
      const ip = container.querySelector('[data-dns-ip]').value.trim();
      if (h && ip) { sim.getDevice(ui.selectedDeviceId).dnsRecords[h] = ip; onChange?.(); }
    });
    container.querySelector('[data-dhcp-save]')?.addEventListener('click', () => {
      const dev = sim.getDevice(ui.selectedDeviceId);
      if (dev?.dhcpServer) {
        dev.dhcpServer.enabled = container.querySelector('[data-dhcp-en]').checked;
        dev.dhcpServer.gateway = container.querySelector('[data-dhcp-gw]').value.trim();
        sim.recomputeControlPlane();
        onToast?.('DHCP設定を反映しました。', 'ok');
        onChange?.();
      }
    });
    container.querySelector('[data-nat-save]')?.addEventListener('click', () => {
      sim.getDevice(ui.selectedDeviceId).nat.snatEnabled = container.querySelector('[data-nat-snat]').checked;
      onChange?.();
    });
    container.querySelectorAll('[data-dnat-toggle]').forEach(b => b.addEventListener('click', () => {
      const dr = sim.getDevice(ui.selectedDeviceId).nat.dnatRules[Number(b.dataset.dnatToggle)];
      dr.enabled = !dr.enabled;
      onChange?.();
    }));
    container.querySelector('[data-net-cli-form]')?.addEventListener('submit', e => {
      e.preventDefault();
      const inp = container.querySelector('[data-net-cli-input]');
      const line = inp.value.trim();
      if (!line) return;
      const res = bridge.runNetworkCliCommand(line);
      ui.cliHistory.push(`$ ${line}\n${res.stdout || res.code}`);
      inp.value = '';
      render(container);
    });
    container.querySelectorAll('[data-mx]').forEach(b => b.addEventListener('click', () => {
      const [proto, port] = b.dataset.mx.split(':');
      ui.matrixProbe = { protocol: proto, dstPort: port ? Number(port) : null };
      render(container);
    }));
    container.querySelectorAll('[data-ipam-cidr]').forEach(inp => inp.addEventListener('change', () => {
      sim.state.ipLedger[Number(inp.dataset.ipamCidr)].cidr = inp.value.trim();
    }));
    container.querySelectorAll('[data-ipam-gw]').forEach(inp => inp.addEventListener('change', () => {
      sim.state.ipLedger[Number(inp.dataset.ipamGw)].gateway = inp.value.trim();
    }));
    container.querySelector('[data-ipam-validate-btn]')?.addEventListener('click', () => {
      ui.lastVlsm = IPv4.validateVlsmPlan(job?.vlsmBaseCidr || '192.168.10.0/24', sim.state.ipLedger || []);
      render(container);
    });
    container.querySelector('[data-ipam-apply-btn]')?.addEventListener('click', () => {
      ui.lastVlsm = IPv4.validateVlsmPlan(job?.vlsmBaseCidr || '192.168.10.0/24', sim.state.ipLedger || []);
      if (!ui.lastVlsm.valid) { onToast?.('VLSMエラーを修正してください。', 'warn'); render(container); return; }
      for (const d of ui.lastVlsm.details) {
        const gw = d.gateway || d.info.firstHost;
        const hostIp = IPv4.intToIp(IPv4.ipToInt(d.info.firstHost) + 5 <= d.info.broadcastInt - 1 ? IPv4.ipToInt(d.info.firstHost) + 5 : IPv4.ipToInt(d.info.firstHost) + 1);
        const safeHost = hostIp === gw ? d.info.lastHost : hostIp;
        if (d.targetRouterIf) sim.updateInterface('RTR-CORE', d.targetRouterIf, { ip: gw, cidr: d.info.prefix });
        if (d.targetHostId) { sim.updateDevice(d.targetHostId, { gateway: gw }); sim.updateInterface(d.targetHostId, 'eth0', { ip: safeHost, cidr: d.info.prefix }); }
      }
      onToast?.('VLSM設計をRTR-COREと各PCへ反映しました。', 'ok');
      onChange?.();
    });
  }

  return { render, resetForJob, getState: () => ({ ...ui }) };
}
