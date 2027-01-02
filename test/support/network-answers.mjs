// ネットワーク業務の正解の構成。ゲームには配信しない。
import { ALL_NETWORK_CATALOG } from '../../src/network/jobs/index.mjs';
import { NetworkSimulator } from '../../src/network/simulator.mjs';

const solves = {
    'NE-03': sim => { sim.getDevice('SRV-DHCP').dhcpServer.enabled = true; sim.getDevice('SRV-DHCP').dhcpServer.gateway = '10.30.1.1'; sim.recomputeControlPlane(); },
    'NE-04': sim => { sim.updateInterface('SW-B', 'gi0/1', { allowedVlans: [10, 20] }); sim.updateInterface('SW-B', 'fa0/1', { accessVlan: 10 }); },
    'NE-05': sim => { sim.getInterface('RTR-ROAS', 'gi0/0').subInterfaces[1].up = true; sim.recomputeControlPlane(); },
    'NE-06': sim => { sim.getDevice('RTR-NAT').nat.snatEnabled = true; },
    'NE-07': sim => { sim.updateDevice('PC-DNS', { dnsServer: '10.70.1.53' }); sim.getDevice('SRV-DNS').dnsRecords['portal.corp.local'] = '10.70.1.80'; },
    'NE-08': sim => { sim.getDevice('RTR-HQ').staticRoutes.push({ destCidr: '10.80.2.0/24', nextHop: '10.80.99.2' }); sim.getDevice('RTR-BR').staticRoutes.push({ destCidr: '10.80.1.0/24', nextHop: '10.80.99.1' }); },
    'NE-10': sim => { sim.getDevice('R3').ospf.area = 0; sim.recomputeControlPlane(); },
    'NE-11': sim => { sim.getInterface('GW-A', 'gi0/0').vrrp.priority = 150; sim.getInterface('GW-B', 'gi0/0').vrrp.virtualIp = '10.110.1.254'; sim.recomputeControlPlane(); },
    'NE-12': sim => { const t = sim.getDevice('FW-BRANCH').ipsec.tunnels[0]; t.psk = 'CorpVpn2027!'; t.remoteCidr = '10.120.1.0/24'; },
    'NE-13': sim => { sim.getDevice('SW-CORE').stp.bridgePriority = 4096; sim.recomputeControlPlane(); },
    'NE-14': sim => { const fw = sim.getDevice('DMZ-FW'); fw.nat.dnatRules[0].enabled = true; fw.acl.rules.find(r => r.id === 'ALLOW-DMZ-HTTP').enabled = true; },
    'NE-15': sim => { sim.getDevice('EXT-DNS').dnsRecords['shop.example.jp'] = '203.0.113.10'; sim.setLinkState('l4', true); const fw = sim.getDevice('DMZ-FW'); fw.nat.dnatRules[0].enabled = true; fw.acl.rules.find(r => r.id === 'ALLOW-SHOP-HTTP').enabled = true; },
  };

Object.assign(solves, {
  'NE-01': sim => {
    const ids = ['PC-SALES', 'PC-DEV', 'PC-ADMIN'];
    const config = [[128, 26, 190, 135], [0, 27, 30, 10], [64, 28, 78, 70]];
    config.forEach(([network, cidr, gateway, host], index) => {
      const ip = n => '192.168.10.' + n;
      Object.assign(sim.state.ipLedger[index], { cidr: ip(network) + '/' + cidr, gateway: ip(gateway) });
      sim.updateInterface('RTR-CORE', 'gi0/' + index, { ip: ip(gateway), cidr });
      sim.updateInterface(ids[index], 'eth0', { ip: ip(host), cidr });
      sim.updateDevice(ids[index], { gateway: ip(gateway) });
    });
  },
  'NE-02': sim => sim.updateDevice('PC-OPS', { gateway: '10.20.1.1' }),
  'NE-09': sim => {
    for (const id of ['EDGE-FW-01', 'RTR-INTERNAL']) {
      for (const rule of sim.getDevice(id).acl.rules) rule.enabled = true;
    }
  },
  'CT-05': sim => sim.updateDevice('PC-TRAIN', { gateway: '192.168.1.1', dnsServer: '192.168.1.53' }),
  'CT-07': sim => {
    for (const rule of sim.getDevice('SEC-FW').acl.rules) if (rule.dstPort !== 443) rule.enabled = false;
  },
  'PJ-01-NET': sim => {
    sim.getDevice('PJ01-DNS').dnsRecords['sales-api.pj01.local'] = '10.201.20.10';
    sim.getDevice('PJ01-FW').acl.rules.find(rule => rule.id === 'PJ01-ALLOW-API').enabled = true;
  },
  'PJ-02-NET': sim => {
    sim.getDevice('PJ02-FW').acl.rules.find(rule => rule.id === 'ALLOW-STAFF-OPS').enabled = true;
  },
  'PJ-03-NET': sim => { sim.getDevice('PJ03-FW-BR').ipsec.tunnels[0].psk = 'CrmSecret2027!'; },
});

export const solutions = Object.fromEntries(ALL_NETWORK_CATALOG.map(job => {
  const simulator = new NetworkSimulator(job.initialTopology);
  solves[job.id](simulator);
  return [job.id, JSON.stringify(simulator.exportConfig())];
}));
