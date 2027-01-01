import { PILOT_NETWORK_JOBS } from './pilot-jobs.mjs';
import { ADVANCED_NETWORK_JOBS } from './advanced-jobs.mjs';
import { COMMON_NETWORK_TRAININGS } from './common-training.mjs';
import { PROJECT_NETWORK_SPECS } from './project-network.mjs';

const NE_ORDER = [
  'NE-01', 'NE-02', 'NE-03', 'NE-04', 'NE-05',
  'NE-06', 'NE-07', 'NE-08', 'NE-09', 'NE-10',
  'NE-11', 'NE-12', 'NE-13', 'NE-14', 'NE-15',
];

const allNeMap = new Map([...PILOT_NETWORK_JOBS, ...ADVANCED_NETWORK_JOBS].map(j => [j.id, j]));
export const ALL_NE_JOBS = NE_ORDER.map(id => allNeMap.get(id)).filter(Boolean);

export const ALL_NETWORK_CATALOG = [
  ...COMMON_NETWORK_TRAININGS,
  ...ALL_NE_JOBS,
  ...PROJECT_NETWORK_SPECS,
];

export {
  PILOT_NETWORK_JOBS,
  ADVANCED_NETWORK_JOBS,
  COMMON_NETWORK_TRAININGS,
  PROJECT_NETWORK_SPECS,
};
