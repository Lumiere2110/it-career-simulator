// Task 3 & Task 5: Codex共通基盤 (src/core/game.mjs) および保存契約への本番接続ブリッジ
// 独自の共通進行・保存システムを新設せず、Codexの createGame / dispatch / serialize / restore / checkWorkspace を直接呼び出す。
import { available, checkWorkspace, createGame, dispatch, restore, scopedTasks, serialize } from '../core/game.mjs';
import { diffNetworkConfig } from '../network/model.mjs';
import { NetworkSimulator } from '../network/simulator.mjs';
import { ALL_NETWORK_CATALOG } from '../network/jobs/index.mjs';
import { createNetworkCliProvider } from '../network/cli-adapter.mjs';

const UI_EXTENSION_KEY_PREFIX = 'itcs-ui-ext-slot-';

export function createCoreBridge({ pack, storageAdapter = null }) {
  let gameState = null;
  let activeCodexTaskId = null;
  let activeNetworkJobId = 'NE-01';
  let activeCustomJob = null;
  const networkSimulator = new NetworkSimulator(ALL_NETWORK_CATALOG.find(j => j.id === 'NE-01').initialTopology);
  const networkCli = createNetworkCliProvider();

  // ネットワーク業務固有の状態のみ担当モジュール内で管理（Codex保存スロットと同一スロット番号で連動保存）
  const networkProgress = {
    completedIds: [],
    reviewHistory: {}, // { [jobId]: [{ submissionNumber, passed, timestamp, checks, comments, changedSinceLast }] }
    reportText: {},
    hintsRevealed: {},
    initialSnapshotByJob: {},
    lastSubmittedSnapshotByJob: {},
  };

  let windowLayoutState = { openApps: [], geometry: {} };
  const listeners = new Set();

  function notify(event = {}) {
    for (const fn of listeners) fn(event);
  }

  function startCodexGame(mode = 'technical') {
    gameState = createGame({ mode, pack });
    activeCodexTaskId = scopedTasks(gameState, pack)[0]?.id ?? null;
    notify({ type: 'game.started', mode });
    return gameState;
  }

  function dispatchCodex(type, extra = {}) {
    if (!gameState) return { code: 'NO_GAME', state: null, events: [] };
    const result = dispatch(gameState, { type, expectedRevision: gameState.revision, ...extra }, pack);
    if (result.code === 'OK') {
      gameState = result.state;
      notify({ type: 'codex.dispatch', action: type, result });
    }
    return result;
  }

  function selectCodexTask(taskId) {
    activeCodexTaskId = taskId;
    notify({ type: 'codex.task.selected', taskId });
  }

  function getActiveCodexTask() {
    if (!gameState) return null;
    const tasks = scopedTasks(gameState, pack);
    return tasks.find(t => t.id === activeCodexTaskId) || tasks[0] || null;
  }

  function checkActiveCodexPublic() {
    const task = getActiveCodexTask();
    if (!task || !gameState?.attempts[task.id]) return null;
    return checkWorkspace(task, gameState.attempts[task.id], pack, true);
  }

  // --- ネットワーク担当モジュール領域 ---
  function getNetworkJob(jobId = activeNetworkJobId) {
    if (activeCustomJob && (!jobId || jobId === activeCustomJob.id)) return activeCustomJob;
    return ALL_NETWORK_CATALOG.find(j => j.id === jobId) || ALL_NETWORK_CATALOG[0];
  }

  function selectNetworkJob(jobId, customJob = null) {
    const job = customJob || ALL_NETWORK_CATALOG.find(j => j.id === jobId) || ALL_NETWORK_CATALOG[0];
    if (!job) return null;
    activeCustomJob = customJob || null;
    activeNetworkJobId = job.id;
    networkSimulator.loadState(job.initialTopology);
    networkProgress.initialSnapshotByJob[job.id] = networkSimulator.exportConfig();
    if (!networkProgress.reviewHistory[job.id]) networkProgress.reviewHistory[job.id] = [];
    notify({ type: 'network.job.selected', jobId: job.id });
    return job;
  }

  function runNetworkCliCommand(line) {
    const tokens = String(line || '').trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) return { code: 'INVALID_INPUT', stdout: '' };
    const [name, ...args] = tokens;
    const job = getNetworkJob();
    return networkCli.execute({
      name,
      args,
      state: { topology: networkSimulator.exportConfig() },
      definition: { sourceDeviceId: job?.defaultProbe?.srcDeviceId, topology: networkSimulator.exportConfig() },
    });
  }

  function getResubmissionDiff(jobId = activeNetworkJobId) {
    const prev = networkProgress.lastSubmittedSnapshotByJob[jobId];
    if (!prev) return null;
    return diffNetworkConfig(prev, networkSimulator.exportConfig());
  }

  function submitNetworkJob(reportText = '') {
    const job = getNetworkJob();
    networkProgress.reportText[job.id] = reportText;
    const currentSnap = networkSimulator.exportConfig();
    const prevSubSnap = networkProgress.lastSubmittedSnapshotByJob[job.id] || null;
    const changedSinceLast = prevSubSnap ? diffNetworkConfig(prevSubSnap, currentSnap) : null;

    const evalRes = job.evaluate(networkSimulator, reportText);
    const history = networkProgress.reviewHistory[job.id] || [];
    const entry = {
      submissionNumber: history.length + 1,
      passed: evalRes.passed,
      timestamp: '09:48',
      checks: evalRes.checks,
      comments: evalRes.reviewComments || [],
      changedSinceLast,
    };
    history.unshift(entry);
    networkProgress.reviewHistory[job.id] = history;
    networkProgress.lastSubmittedSnapshotByJob[job.id] = currentSnap;

    if (evalRes.passed && !networkProgress.completedIds.includes(job.id)) {
      networkProgress.completedIds.push(job.id);
    }
    notify({ type: 'network.job.submitted', jobId: job.id, evalRes });
    return evalRes;
  }

  function resetNetworkJob() {
    const job = getNetworkJob();
    networkSimulator.loadState(job.initialTopology);
    notify({ type: 'network.job.reset', jobId: job.id });
  }

  // --- 保存・復元（Codexの serialize/restore 契約を正本とし、UI拡張データのみ付随保存） ---
  function exportSaveBundle() {
    if (!gameState) throw new Error('NO_ACTIVE_GAME');
    return {
      codexSaveJson: serialize(gameState),
      uiExtension: {
        schemaVersion: 1,
        activeCodexTaskId,
        activeNetworkJobId,
        networkStateJson: networkSimulator.serialize(),
        networkProgress: structuredClone(networkProgress),
        windowLayoutState: structuredClone(windowLayoutState),
      },
    };
  }

  function importSaveBundle(bundle) {
    if (!bundle?.codexSaveJson) throw new Error('INVALID_SAVE');
    gameState = restore(bundle.codexSaveJson, pack);
    const ext = bundle.uiExtension;
    if (ext) {
      activeCodexTaskId = ext.activeCodexTaskId ?? null;
      activeNetworkJobId = ext.activeNetworkJobId || 'NE-01';
      activeCustomJob = null;
      if (ext.networkStateJson) networkSimulator.restore(ext.networkStateJson);
      if (ext.networkProgress) Object.assign(networkProgress, structuredClone(ext.networkProgress));
      if (ext.windowLayoutState) windowLayoutState = structuredClone(ext.windowLayoutState);
    }
    notify({ type: 'game.restored' });
    return gameState;
  }

  async function saveToSlot(slotId = '1') {
    const bundle = exportSaveBundle();
    if (storageAdapter) {
      await storageAdapter.putCodex(slotId, bundle.codexSaveJson);
      await storageAdapter.putUiExt(UI_EXTENSION_KEY_PREFIX + slotId, JSON.stringify(bundle.uiExtension));
    }
    return bundle;
  }

  async function loadFromSlot(slotId = '1') {
    if (!storageAdapter) return null;
    const codexSaveJson = await storageAdapter.getCodex(slotId);
    if (!codexSaveJson) return null;
    const extRaw = await storageAdapter.getUiExt(UI_EXTENSION_KEY_PREFIX + slotId);
    const uiExtension = extRaw ? JSON.parse(extRaw) : null;
    return importSaveBundle({ codexSaveJson, uiExtension });
  }

  return {
    pack,
    networkSimulator,
    networkCatalog: ALL_NETWORK_CATALOG,
    subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn); },
    getGameState: () => gameState,
    scopedTasks: () => (gameState ? scopedTasks(gameState, pack) : []),
    isCodexTaskAvailable: task => (gameState ? available(gameState, task, pack) : false),
    startCodexGame,
    dispatchCodex,
    selectCodexTask,
    getActiveCodexTask,
    checkActiveCodexPublic,
    getNetworkJob,
    getActiveNetworkJobId: () => activeNetworkJobId,
    selectNetworkJob,
    runNetworkCliCommand,
    getResubmissionDiff,
    submitNetworkJob,
    resetNetworkJob,
    getNetworkProgress: () => networkProgress,
    setWindowLayoutState: layout => { windowLayoutState = structuredClone(layout); },
    getWindowLayoutState: () => windowLayoutState,
    exportSaveBundle,
    importSaveBundle,
    saveToSlot,
    loadFromSlot,
  };
}

// ブラウザー向け IndexedDB アダプター（Codexの 'it-career-simulator' slots ストアをそのまま使用）
export function createIndexedDbStorage() {
  const openDb = new Promise((resolve, reject) => {
    const req = indexedDB.open('it-career-simulator', 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains('slots')) {
        req.result.createObjectStore('slots');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  async function tx(mode, key, value) {
    const db = await openDb;
    return new Promise((resolve, reject) => {
      const t = db.transaction('slots', mode);
      const store = t.objectStore('slots');
      const r = mode === 'readonly' ? store.get(key) : store.put(value, key);
      t.oncomplete = () => resolve(r.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }

  return {
    putCodex: (slot, json) => tx('readwrite', slot, json),
    getCodex: slot => tx('readonly', slot),
    putUiExt: (key, json) => tx('readwrite', key, json),
    getUiExt: key => tx('readonly', key),
  };
}
