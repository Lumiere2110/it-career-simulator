// ゲーム本体（main.mjs）と同じ順番で、教材を組み立てる。
import { readFile } from 'node:fs/promises';
import { addAdvancedDbe, advancedDbeIds } from '../../src/core/advanced-dbe.mjs';
import { addNetworkCareer } from '../../src/core/network-career.mjs';
import { addPracticalCurriculum } from '../../src/core/practical-curriculum.mjs';
import { addProgrammerRevision, addTrialCurriculum } from '../../src/core/trial-curriculum.mjs';
import { createIntegratedPack, integratedIds } from '../../src/core/virtual-pack.mjs';
import { dbeIds } from '../../src/core/dbe-plans.mjs';
import { wasmEngine } from '../virtual/support/wasm-engine.mjs';

const read = async name => JSON.parse(await readFile(new URL('../../' + name, import.meta.url), 'utf8'));
export async function buildCatalog() {
  const records = new Map(await Promise.all([...integratedIds, ...dbeIds, ...advancedDbeIds].map(async id => [id, {
    task: await read(`src/virtual/training/tasks/${id}.json`), cases: await read(`src/virtual/training/cases/${id}.json`),
  }])));
  const [base, lessons, network, variants, trial, programmer] = await Promise.all(['foundation-pack', 'terminal-lessons', 'network-lessons', 'dbe-variants', 'trial-lessons', 'programmer-curriculum'].map(name => read(`fixtures/${name}.json`)));
  const integrated = addNetworkCareer(createIntegratedPack(base, lessons, network, records, wasmEngine, { dbeEngine: wasmEngine, variants }));
  return addPracticalCurriculum(addProgrammerRevision(addAdvancedDbe(addTrialCurriculum(integrated, trial, wasmEngine), records, wasmEngine), programmer), { records, engine: wasmEngine });
}
