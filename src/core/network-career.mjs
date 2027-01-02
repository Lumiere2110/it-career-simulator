import { generateNetworkJob } from '../network/generator.mjs';
import { createNetworkCliProvider } from '../network/cli-adapter.mjs';
import { NetworkSimulator } from '../network/simulator.mjs';
import { diffNetworkConfig, validateNetworkState } from '../network/model.mjs';
import { ALL_NETWORK_CATALOG, ALL_NE_JOBS, PROJECT_NETWORK_SPECS } from '../network/jobs/index.mjs';

const provider = createNetworkCliProvider();
const encoder = new TextEncoder();
const privateKeys = new Set(['__proto__', 'prototype', 'constructor']);

function bounded(root) {
  const pending = [[root, 0]];
  let count = 0;
  while (pending.length) {
    const [value, depth] = pending.pop();
    if (++count > 12000 || depth > 12) return false;
    if (typeof value === 'string' && value.length > 4096) return false;
    if (typeof value === 'number' && !Number.isFinite(value)) return false;
    if (!value || typeof value !== 'object') continue;
    const entries = Object.entries(value);
    if (entries.length > 64) return false;
    for (const [key, child] of entries) {
      if (key.length > 128 || privateKeys.has(key)) return false;
      pending.push([child, depth + 1]);
    }
  }
  return true;
}

function simulation(job, text) {
  if (typeof text !== 'string' || encoder.encode(text).length > 65536) return null;
  try {
    const config = JSON.parse(text);
    if (!bounded(config) || !validateNetworkState(config)) return null;
    const original = job.initialTopology;
    if (config.id !== original.id || Object.keys(config.devices).length !== Object.keys(original.devices).length ||
      !Object.entries(config.devices).every(([id, device]) =>
        Object.hasOwn(original.devices, id) && device.type === original.devices[id].type) ||
      !config.links.every(link => [link.a, link.b].every(endpoint =>
        config.devices[endpoint.deviceId].interfaces.some(iface => iface?.name === endpoint.ifName)))) return null;
    return new NetworkSimulator(config);
  } catch {
    return null;
  }
}

function evaluate(job, text) {
  const sim = simulation(job, text);
  if (!sim) return { code: 'INVALID_TOPOLOGY', passed: false, cases: [], comments: [], hiddenFailures: 0 };
  try {
    const outcome = job.evaluate(sim);
    return {
      code: 'EVALUATED', passed: outcome.passed === true, hiddenFailures: 0,
      cases: outcome.checks.map(check => ({ id: check.id, passed: check.ok === true, label: check.label })),
      comments: outcome.reviewComments?.map(item => item.message) ??
        outcome.checks.filter(check => !check.ok).map(check => check.label + ' — ' + check.detail),
    };
  } catch {
    return { code: 'INVALID_TOPOLOGY', passed: false, cases: [], comments: [], hiddenFailures: 0 };
  }
}

function command(job, text, line) {
  if (typeof line !== 'string' || line.length > 256 || /[^A-Za-z0-9_./ -]/.test(line)) return { code: 'INVALID_INPUT' };
  const [name, ...args] = line.trim().split(/ +/);
  if (name === 'help' && args.length === 0) return { code: 'OK', stdout: Object.values(provider.commands).join('\n') };
  if (!Object.hasOwn(provider.commands, name)) return { code: 'UNSUPPORTED_COMMAND' };
  const sim = simulation(job, text);
  if (!sim) return { code: 'INVALID_TOPOLOGY' };
  try {
    return provider.execute({ name, args, state: { topology: sim.exportConfig() },
      definition: { sourceDeviceId: job.defaultProbe?.srcDeviceId } });
  } catch {
    return { code: 'INVALID_ARGUMENT' };
  }
}

// 1件のネットワーク業務を、共通の業務と同じ形で使えるようにする。
export const networkEntry = job => ({
  validate: text => simulation(job, text) !== null,
  evaluate: text => evaluate(job, text),
  command: (text, line) => command(job, text, line),
  probe: job.defaultProbe,
  diff(text) {
    const sim = simulation(job, text);
    return sim ? diffNetworkConfig(new NetworkSimulator(job.initialTopology).state, sim.state) : [];
  },
  diagnostic(text, type, hostname) {
    const sim = simulation(job, text);
    if (!sim) return { code: 'INVALID_TOPOLOGY' };
    const devices = Object.values(sim.state.devices);
    try {
      if (type === 'dhcp') {
        const client = devices.find(device => device.interfaces.some(iface => iface.dhcpClient));
        return client ? { code: 'OK', data: sim.traceDhcpFlow(client.id) } : { code: 'NO_DHCP_CLIENT' };
      }
      const source = job.defaultProbe?.srcDeviceId ?? devices.find(device => device.type === 'pc')?.id;
      if (!source || typeof hostname !== 'string' || !/^[a-z0-9.-]{1,253}$/i.test(hostname)) return { code: 'INVALID_ARGUMENT' };
      return { code: 'OK', data: sim.traceDnsQuery(source, hostname.toLowerCase()) };
    } catch { return { code: 'INVALID_TOPOLOGY' }; }
  },
  trace(text) {
    const sim = simulation(job, text);
    if (!sim || !job.defaultProbe) return { code: 'INVALID_TOPOLOGY' };
    try { return { code: 'OK', data: sim.tracePacket(job.defaultProbe) }; }
    catch { return { code: 'INVALID_TOPOLOGY' }; }
  },
});
export const networkTask = job => ({
  evaluator: 'virtual.network',
  instructions: [job.summary, job.simplificationDisclosure, '暫定教材。JSONで仮想構成を編集し、設定を適用してから診断・提出します。'].filter(Boolean).join('\n'),
  starter: JSON.stringify(job.initialTopology, null, 2),
  guidance: [...(job.demoSteps ?? []).map(step => ({ mode: 'demonstration', text: step.caption })),
    ...(job.guidedSteps ?? []).map(step => ({ mode: 'pair', text: step.text }))],
  dialogue: [],
});

export function addNetworkCareer(pack) {
  const jobs = [...ALL_NETWORK_CATALOG, ...[
    [301, 'gateway_wrong'], [509, 'dhcp_fault'], [812, 'compound_fault'],
  ].map(([seed, faultType]) => generateNetworkJob({ seed, faultType }))];
  const networkJobs = new Map(jobs.map(job => [job.id, networkEntry(job)]));
  const tasks = jobs.map(job => {
    const index = ALL_NE_JOBS.indexOf(job);
    const prerequisites = job.phase === 'common' ? [job.id === 'CT-05' ? 'TR-NET-03' : 'CT-05']
      : index > 0 ? [ALL_NE_JOBS[index - 1].id] : (job.projectId || job.generated) ? ['NE-15'] : [];
    return {
      id: job.id, role: job.phase === 'common' ? null : 'network-engineer', phase: job.phase,
      projectId: job.projectId, title: job.title, prerequisites,
      ...networkTask(job),
    };
  });
  const projects = PROJECT_NETWORK_SPECS.map(job => {
    const existing = pack.projects.find(project => project.id === job.projectId);
    const deliverables = [...(existing?.deliverables ?? [])];
    for (const [role, title] of [['programmer', 'アプリ接続資料'], ['database-engineer', 'DB 接続資料']]) {
      if (!deliverables.some(item => item.role === role)) {
        deliverables.push({ id: job.projectId + '-' + role, taskId: job.projectId + '-' + role + '-NPC',
          role, title, data: JSON.stringify({ projectId: job.projectId, role, simulated: true }) });
      }
    }
    deliverables.push(job.codexDeliverable);
    return { id: job.projectId, title: job.title.split('：').at(-1), deliverables };
  });
  return {
    ...pack, version: 7, networkJobs, projects,
    roles: [...pack.roles, { id: 'network-engineer', name: 'ネットワークエンジニア' }],
    tasks: [...pack.tasks, ...tasks],
  };
}
