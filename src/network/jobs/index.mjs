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

const OVERLAY_TEXT_FIELDS = ['title', 'summary', 'simplificationDisclosure'];
const OVERLAY_ARRAY_FIELDS = ['hints', 'guidedSteps', 'demoSteps', 'techTags'];
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function validateGeminiNetworkCurriculum(externalData) {
  const errors = [];
  const entries = Array.isArray(externalData)
    ? externalData
    : (externalData && typeof externalData === 'object' ? Object.entries(externalData).map(([id, v]) => ({ id, ...(v || {}) })) : null);
  if (!entries) return { valid: false, errors: ['教材データは配列またはIDマップである必要があります'] };
  const knownIds = new Set(ALL_NETWORK_CATALOG.map(j => j.id));
  for (const item of entries) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      errors.push('各教材エントリはオブジェクトである必要があります');
      continue;
    }
    if (typeof item.id !== 'string' || FORBIDDEN_KEYS.has(item.id) || !knownIds.has(item.id)) {
      errors.push(`未知または不正な業務ID: ${String(item.id)}`);
      continue;
    }
    for (const key of OVERLAY_TEXT_FIELDS) {
      if (item[key] !== undefined && (typeof item[key] !== 'string' || !item[key].trim())) {
        errors.push(`${item.id}.${key} は空でない文字列である必要があります`);
      }
    }
    for (const key of OVERLAY_ARRAY_FIELDS) {
      if (item[key] !== undefined && !Array.isArray(item[key])) {
        errors.push(`${item.id}.${key} は配列である必要があります`);
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Geminiの正式教材データ（配列またはIDマップ）を既存の業務ID・評価器を壊さず安全に適用する。
 * 元カタログは破壊せず新しい配列を返す。
 */
export function applyGeminiNetworkCurriculum(externalData, baseCatalog = ALL_NETWORK_CATALOG) {
  const byId = new Map();
  if (Array.isArray(externalData)) {
    for (const item of externalData) {
      if (item && typeof item === 'object' && typeof item.id === 'string' && !FORBIDDEN_KEYS.has(item.id)) byId.set(item.id, item);
    }
  } else if (externalData && typeof externalData === 'object') {
    for (const [id, item] of Object.entries(externalData)) {
      if (item && typeof item === 'object' && !FORBIDDEN_KEYS.has(id)) byId.set(id, item);
    }
  }
  return baseCatalog.map(job => {
    const ext = byId.get(job.id);
    if (!ext) return job;
    const merged = { ...job };
    for (const key of OVERLAY_TEXT_FIELDS) {
      if (typeof ext[key] === 'string' && ext[key].trim()) merged[key] = ext[key].trim();
    }
    for (const key of OVERLAY_ARRAY_FIELDS) {
      if (Array.isArray(ext[key]) && ext[key].length) merged[key] = structuredClone(ext[key]);
    }
    if (ext.formalStatus === 'gemini_official' || ext.official === true) {
      merged.provisional = false;
      merged.formalStatus = 'gemini_official';
    }
    return merged;
  });
}

export {
  PILOT_NETWORK_JOBS,
  ADVANCED_NETWORK_JOBS,
  COMMON_NETWORK_TRAININGS,
  PROJECT_NETWORK_SPECS,
};
