// Task 12（ネットワーク構成エディター）& Task 15（パケット通信のステップ可視化）
import * as IPv4 from '../network/ipv4.mjs';
import { diffNetworkConfig, EDUCATIONAL_MODEL_LIMITATIONS } from '../network/model.mjs';

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function createNetworkVisualizer({ bridge, onToast, onChange }) {
  const ui = {
    subTab: 'topology',
    selectedDeviceId: null,
    zoom: 1.0,
    probe: { srcDeviceId: '', dstIp: '', protocol: 'ICMP', dstPort: 80 },
    lastTrace: null,
    animSteps: [],
    animIndex: -1,
    animPlaying: false,
    animTimer: null,
    matrixProbe: { protocol: 'ICMP', dstPort: null },
    cliHistory: [],
    lastVlsm: null,
  };

  function stopAnim() {
    if (ui.animTimer) { clearInterval(ui.animTimer); ui.animTimer = null; }
    ui.animPlaying = false;
  }

  function syncDefaults() {
    const sim = bridge.networkSimulator;
    const job = bridge.getNetworkJob();
    const ids = Object.keys(sim.state.devices);
    if (!ui.selectedDeviceId || !sim.state.devices[ui.selectedDeviceId]) ui.selectedDeviceId = ids[0] || null;
    if (!ui.probe.srcDeviceId || !sim.state.devices[ui.probe.srcDeviceId]) {
      const dp = job?.defaultProbe || {};
      ui.probe = { srcDeviceId: dp.srcDeviceId || ids[0] || '', dstIp: dp.dstIp || '', protocol: dp.protocol || 'ICMP', dstPort: dp.dstPort ?? 80 };
    }
  }

  function resetForJob() {
    stopAnim();
    ui.selectedDeviceId = null;
    ui.probe = { srcDeviceId: '', dstIp: '', protocol: 'ICMP', dstPort: 80 };
    ui.lastTrace = null;
    ui.animSteps = [];
    ui.animIndex = -1;
    ui.lastVlsm = null;
    syncDefaults();
  }

  function buildCombinedSteps(trace) {
    if (!trace) return [];
    const fwd = (trace.forwardHops || []).map((h, i) => ({ ...h, dir: '往路', stepLabel: `往路 #${i + 1}` }));
    const ret = (trace.returnHops || []).map((h, i) => ({ ...h, dir: '復路', stepLabel: `復路 #${i + 1}` }));
    return [...fwd, ...ret];
  }

  function renderSvg(sim) {
    const devs = Object.values(sim.state.devices);
    const activeHop = ui.animSteps[ui.animIndex] || null;
    const visitedIds = new Set(ui.animSteps.slice(0, ui.animIndex + 1).map(h => h.deviceId));
    const stopId = ui.lastTrace?.stoppedAtDevice || null;

    const linksSvg = sim.state.links.map(l => {
      const a = sim.getDevice(l.a.deviceId);
      const b = sim.getDevice(l.b.deviceId);
      if (!a || !b) return '';
      const activeEdge = visitedIds.has(a.id) && visitedIds.has(b.id);
      const stroke = l.up === false ? '#c9372c' : l.stpState === 'blocking' ? '#d97706' : activeEdge ? '#1f5fd6' : '#1b7f4b';
      const dash = l.up === false ? '6 4' : l.stpState === 'blocking' ? '4 4' : '';
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      return `
        <line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${stroke}" stroke-width="${activeEdge ? 3.8 : 2.3}" stroke-dasharray="${dash}" />
        <rect x="${mx - 42}" y="${my - 9}" width="84" height="16" rx="4" fill="#fff" stroke="#d0dce8" />
        <text x="${mx}" y="${my + 2}" text-anchor="middle" font-size="9" fill="${l.up === false ? '#c9372c' : '#475569'}" font-family="Consolas,monospace">${esc(l.up === false ? '✕ DOWN' : l.stpState === 'blocking' ? 'STP BLK' : `${l.a.ifName}-${l.b.ifName}`)}</text>
      `;
    }).join('');

    const icons = { pc: '💻', server: '🖥', 'l2-switch': '🔀', 'l3-switch': '⚡', router: '📡', firewall: '🛡' };
    const nodesSvg = devs.map(d => {
      const isStop = stopId === d.id && ui.animIndex >= ui.animSteps.length - 1;
      const isCurrent = activeHop?.deviceId === d.id;
      const isSel = ui.selectedDeviceId === d.id;
      const ip = sim.getAllInterfaces(d).find(i => i.ip)?.ip || d.type;
      const stroke = isStop ? '#c9372c' : isCurrent ? '#2563eb' : isSel ? '#1f5fd6' : '#94a3b8';
      const fill = isStop ? '#fdeceb' : isCurrent ? '#dbeafe' : isSel ? '#e8f1fe' : '#fff';
      return `
        <g data-svg-dev="${esc(d.id)}" style="cursor:pointer;">
          <rect x="${d.x - 58}" y="${d.y - 28}" width="116" height="56" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="${isCurrent || isStop || isSel ? 3 : 1.6}" />
          <text x="${d.x}" y="${d.y - 8}" text-anchor="middle" font-size="11" font-weight="700" fill="#17212e">${icons[d.type] || '⚙'} ${esc(d.id)}</text>
          <text x="${d.x}" y="${d.y + 7}" text-anchor="middle" font-size="9.5" fill="#475569" font-family="Consolas,monospace">${esc(ip)}</text>
          <text x="${d.x}" y="${d.y + 20}" text-anchor="middle" font-size="8.8" fill="${isStop ? '#c9372c' : '#64748b'}">${isStop ? '✕ パケット破棄' : isCurrent ? '● パケット通過中' : esc(d.acl ? `ACL:${d.acl.mode}` : d.type)}</text>
        </g>
      `;
    }).join('');

    const packetBadge = activeHop && sim.getDevice(activeHop.deviceId)
      ? (() => {
          const d = sim.getDevice(activeHop.deviceId);
          return `<circle cx="${d.x + 48}" cy="${d.y - 22}" r="9" fill="${activeHop.status === 'dropped' ? '#c9372c' : '#1f5fd6'}" stroke="#fff" stroke-width="2" />`;
        })()
      : '';

    const vbW = Math.round(760 / ui.zoom);
    const vbH = Math.round(325 / ui.zoom);
    return `<svg class="topo-svg" viewBox="0 0 ${vbW} ${vbH}">${linksSvg}${nodesSvg}${packetBadge}</svg>`;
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
      { id: 'diff', label: '変更前後比較・仕様' },
    ];

    let body = '';
    if (ui.subTab === 'topology') {
      const endpoints = Object.values(sim.state.devices).filter(d => d.type === 'pc' || d.type === 'server');
      const curHop = ui.animSteps[ui.animIndex] || null;
      body = `
        <div class="card" style="display:flex; flex-wrap:wrap; gap:8px; align-items:center;">
          <select class="select" data-probe-src>${endpoints.map(e => `<option value="${esc(e.id)}" ${e.id === ui.probe.srcDeviceId ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select>
          <input class="input" style="width:130px;" data-probe-dst value="${esc(ui.probe.dstIp)}" placeholder="宛先IP" />
          <select class="select" data-probe-proto>${['ICMP', 'TCP', 'UDP'].map(p => `<option value="${p}" ${ui.probe.protocol === p ? 'selected' : ''}>${p}</option>`).join('')}</select>
          ${ui.probe.protocol !== 'ICMP' ? `<input class="input" type="number" style="width:76px;" data-probe-port value="${esc(ui.probe.dstPort)}" />` : ''}
          <button type="button" class="btn btn-primary btn-xs" data-net-trace-btn>▶ 通信シミュレーション</button>
          <div style="margin-left:auto; display:flex; gap:4px;">
            <button type="button" class="btn btn-secondary btn-xs" data-zoom-out>縮小 -</button>
            <button type="button" class="btn btn-secondary btn-xs" data-zoom-reset>${Math.round(ui.zoom * 100)}%</button>
            <button type="button" class="btn btn-secondary btn-xs" data-zoom-in>拡大 +</button>
          </div>
        </div>

        <div class="topo-viewport">${renderSvg(sim)}</div>

        ${ui.animSteps.length ? `
          <div class="card">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px; margin-bottom:8px;">
              <strong>パケット可視化アニメーション (${ui.animIndex + 1} / ${ui.animSteps.length})</strong>
              <div style="display:flex; gap:5px;">
                <button type="button" class="btn btn-secondary btn-xs" data-anim-prev ${ui.animIndex <= 0 ? 'disabled' : ''}>◀ 戻る</button>
                <button type="button" class="btn btn-primary btn-xs" data-anim-play>${ui.animPlaying ? '停止' : '再生'}</button>
                <button type="button" class="btn btn-secondary btn-xs" data-anim-next ${ui.animIndex >= ui.animSteps.length - 1 ? 'disabled' : ''}>ステップ送り ▶</button>
              </div>
            </div>
            ${curHop ? `
              <div class="card-muted" style="border-left:4px solid ${curHop.status === 'dropped' ? 'var(--err)' : curHop.status === 'delivered' ? 'var(--ok)' : 'var(--brand)'};">
                <div><span class="badge badge-info">${esc(curHop.stepLabel)}</span> <strong>${esc(curHop.deviceName)}</strong> — <span class="badge badge-neutral">${esc(curHop.layer)}</span> <strong>${esc(curHop.action)}</strong></div>
                <div style="font-size:12.5px; margin-top:4px;">${esc(curHop.detail)}</div>
                ${curHop.frame ? `<div style="font-family:var(--font-mono); font-size:11px; color:var(--text-sub); margin-top:4px;">IP: ${esc(curHop.frame.srcIp)} → ${esc(curHop.frame.dstIp)} | Proto: ${esc(curHop.frame.protocol)}${curHop.frame.dstPort ? '/' + curHop.frame.dstPort : ''}${curHop.frame.srcMac ? ` | MAC: ${esc(curHop.frame.srcMac)} → ${esc(curHop.frame.dstMac)}` : ''}${curHop.frame.vlanId ? ` | VLAN ${curHop.frame.vlanId}` : ''}</div>` : ''}
              </div>
            ` : ''}
            ${ui.lastTrace && !ui.lastTrace.delivered ? `<div style="color:var(--err); font-size:12.5px; font-weight:700;">停止理由: ${esc(ui.lastTrace.stoppedReason)}</div>` : ''}
          </div>
        ` : '<div class="card-muted">「通信シミュレーション」を押すと、送信元/宛先・MAC・IP・ポート・ARP・ルーティング・VLAN・NAT・ACL・破棄理由・戻り通信をステップ再生できます。</div>'}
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
                    <thead><tr><th>ID</th><th>動作</th><th>Proto</th><th>送信元→宛先</th><th>Port</th><th>状態</th><th>操作</th></tr></thead>
                    <tbody>
                      ${dev.acl.rules.map((r, ri) => `
                        <tr>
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
                  <div style="display:flex; gap:6px; margin-bottom:6px;">
                    <input class="input" data-dns-h placeholder="ホスト名" /><input class="input" data-dns-ip placeholder="IPv4" />
                    <button type="button" class="btn btn-primary btn-xs" data-dns-add>登録</button>
                  </div>
                  <div style="font-family:var(--font-mono); font-size:12px;">${Object.entries(dev.dnsRecords).map(([h, ip]) => `${esc(h)} → ${esc(ip)}`).join('<br />') || '(なし)'}</div>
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
        <table class="data-table">
          <thead><tr><th>送信元＼宛先</th>${endpoints.map(e => `<th>${esc(e.id)}</th>`).join('')}</tr></thead>
          <tbody>
            ${matrix.map(row => `<tr><th>${esc(row.srcId)}</th>${row.targets.map(t => t.status === 'self' ? '<td style="text-align:center;">—</td>' : `<td title="${esc(t.reason)}" style="text-align:center; background:${t.status === 'ok' ? 'var(--ok-bg)' : 'var(--err-bg)'}; color:${t.status === 'ok' ? 'var(--ok)' : 'var(--err)'}; font-weight:700;">${t.status === 'ok' ? 'OK' : t.directionFailed === 'return' ? '復路NG' : 'NG'}</td>`).join('')}</tr>`).join('')}
          </tbody>
        </table>
      `;
    } else if (ui.subTab === 'ipam') {
      const ledger = sim.state.ipLedger || [];
      body = `
        <div class="card">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
            <strong>IP管理台帳（親: <code>${esc(job?.vlsmBaseCidr || '192.168.10.0/24')}</code>）</strong>
            <div style="display:flex; gap:6px;">
              <button type="button" class="btn btn-primary btn-xs" data-ipam-validate-btn>VLSM設計を検証</button>
              ${job?.id === 'NE-01' ? '<button type="button" class="btn btn-secondary btn-xs" data-ipam-apply-btn>機器へ反映</button>' : ''}
            </div>
          </div>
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
          ${ui.lastVlsm ? `<div class="card-muted" style="margin-top:8px; border-left:4px solid ${ui.lastVlsm.valid ? 'var(--ok)' : 'var(--err)'};">${ui.lastVlsm.valid ? '✓ VLSM検証合格（重複なし・容量充足）' : esc(ui.lastVlsm.errors.join(' / '))}</div>` : ''}
        </div>
      `;
    } else {
      const initSnap = bridge.getNetworkProgress().initialSnapshotByJob[job?.id] || job?.initialTopology;
      const diffs = diffNetworkConfig(initSnap, sim.exportConfig());
      body = `
        <div class="card">
          <h4>設定変更前後の比較（${diffs.length}件の変更）</h4>
          ${diffs.length ? `<ul>${diffs.map(d => `<li><code>[${esc(d.kind)}]</code> ${esc(d.summary)}</li>`).join('')}</ul>` : '<p style="font-size:12.5px; color:var(--text-sub);">初期状態から変更はありません。</p>'}
        </div>
        <div class="card">
          <h4>仮想機器モデルと実機との差異（教育用簡略化の明示）</h4>
          ${EDUCATIONAL_MODEL_LIMITATIONS.map(n => `<div class="card-muted"><strong>${esc(n.topic)}</strong><div style="font-size:12px;">${esc(n.detail)}</div></div>`).join('')}
        </div>
      `;
    }

    container.innerHTML = `
      <div style="display:flex; flex-direction:column; height:100%;">
        <div class="net-tabs">${tabs.map(t => `<button type="button" class="net-tab ${ui.subTab === t.id ? 'active' : ''}" data-net-tab="${t.id}">${t.label}</button>`).join('')}</div>
        <div class="app-main" style="flex:1;">${body}</div>
      </div>
    `;

    container.querySelectorAll('[data-net-tab]').forEach(b => b.addEventListener('click', () => { ui.subTab = b.dataset.netTab; render(container); }));
    container.querySelectorAll('[data-svg-dev]').forEach(g => g.addEventListener('click', () => { ui.selectedDeviceId = g.dataset.svgDev; ui.subTab = 'config'; render(container); }));

    container.querySelector('[data-zoom-in]')?.addEventListener('click', () => { ui.zoom = Math.min(1.6, +(ui.zoom + 0.15).toFixed(2)); render(container); });
    container.querySelector('[data-zoom-out]')?.addEventListener('click', () => { ui.zoom = Math.max(0.65, +(ui.zoom - 0.15).toFixed(2)); render(container); });
    container.querySelector('[data-zoom-reset]')?.addEventListener('click', () => { ui.zoom = 1.0; render(container); });

    container.querySelector('[data-probe-proto]')?.addEventListener('change', e => { ui.probe.protocol = e.target.value; render(container); });
    container.querySelector('[data-net-trace-btn]')?.addEventListener('click', () => {
      stopAnim();
      ui.probe.srcDeviceId = container.querySelector('[data-probe-src]').value;
      ui.probe.dstIp = container.querySelector('[data-probe-dst]').value.trim();
      ui.probe.protocol = container.querySelector('[data-probe-proto]').value;
      const pEl = container.querySelector('[data-probe-port]');
      ui.probe.dstPort = pEl ? Number(pEl.value) : null;
      ui.lastTrace = sim.tracePacket(ui.probe);
      ui.animSteps = buildCombinedSteps(ui.lastTrace);
      ui.animIndex = ui.animSteps.length ? 0 : -1;
      render(container);
    });

    container.querySelector('[data-anim-prev]')?.addEventListener('click', () => { stopAnim(); ui.animIndex = Math.max(0, ui.animIndex - 1); render(container); });
    container.querySelector('[data-anim-next]')?.addEventListener('click', () => { stopAnim(); ui.animIndex = Math.min(ui.animSteps.length - 1, ui.animIndex + 1); render(container); });
    container.querySelector('[data-anim-play]')?.addEventListener('click', () => {
      if (ui.animPlaying) { stopAnim(); render(container); return; }
      if (ui.animIndex >= ui.animSteps.length - 1) ui.animIndex = 0;
      ui.animPlaying = true;
      render(container);
      ui.animTimer = setInterval(() => {
        if (ui.animIndex >= ui.animSteps.length - 1) { stopAnim(); render(container); return; }
        ui.animIndex += 1;
        render(container);
      }, 900);
    });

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

  return { render, resetForJob };
}
