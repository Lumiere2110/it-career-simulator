import { MAX_ORDERS, validOrder, withOrders } from './continuous.mjs';
import { assessNetwork, networkCommand, validNetworkObservations } from './network-training.mjs';
import { command, evaluateTerminal, newTerminal, validTerminal } from './terminal.mjs';
import { evaluateWorkspace } from '../programmer/evaluate.mjs';

const phases = ['onboarding', 'common', 'placement', 'specialty', 'work'];
const copy = structuredClone;
const saveLimit = 4 * 1024 * 1024;
const encoder = new TextEncoder();
// 新しい教材では、何度でも出し直せる。控えは、業務ごとに新しい 8 件だけを残す。
const submissionLimit = state => state.programmerCurriculum === 3 ? 9999 : 16;
const terminal = new Set(['approved', 'submitted']);

export function curriculumFor(state, pack) {
  if (state?.programmerCurriculum === 3 && pack.practical) return withOrders(pack.practical, state.orders);
  return state?.programmerCurriculum === 2 ? pack.programmerRevision ?? pack : pack;
}

export function createGame({ mode, pack }) {
  if (!['technical', 'player'].includes(mode)) throw new Error('Invalid mode');
  return {
    packId: pack.id, packVersion: pack.version, revision: 0,
    mode, phase: phases[0], role: null, attempts: {}, artifacts: [],
    ...(pack.practical ? { programmerCurriculum: 3 } : pack.programmerRevision && { programmerCurriculum: 2 }),
    ...(pack.version >= 4 && { trainingTrack: pack.version >= 8 ? 'career' : 'integrated' }),
  };
}

// 前の版の継続業務。受けたことのあるセーブでだけ見せる。
const replaced = /^(?:PG-NEXT-|DBE-NEXT-|GEN-)/;

export function scopedTasks(state, pack) {
  return curriculumFor(state, pack).tasks.filter(task => task.phase === state.phase &&
    (state.programmerCurriculum !== 3 || !replaced.test(task.id) || Object.hasOwn(state.attempts, task.id)) &&
    (task.tracks ? task.tracks.includes(state.trainingTrack) : !task.track || task.track === state.trainingTrack) &&
    (task.role === null || task.role === state.role));
}

export function missingPrerequisites(state, task) {
  const prerequisites = (state.trainingTrack === 'career' && task.careerPrerequisites) ||
    (state.trainingTrack === 'integrated' && task.integratedPrerequisites) ||
    (state.trainingTrack === 'legacy' && task.legacyPrerequisites) || task.prerequisites;
  return prerequisites.filter(id => state.attempts[id]?.status !== 'approved');
}

export function phaseProgress(state, pack) {
  const tasks = scopedTasks(state, pack);
  const pending = tasks.filter(task => state.attempts[task.id]?.status !== 'approved');
  const needsRole = state.phase === 'placement' && !state.role;
  return {
    total: tasks.length,
    pending,
    needsRole,
    canAdvance: state.phase !== 'work' && !needsRole && pending.length === 0,
  };
}

export function available(state, task, pack) {
  return scopedTasks(state, pack).includes(task) &&
    (state.mode === 'technical' || Object.hasOwn(state.attempts, task.id) ||
      missingPrerequisites(state, task).length === 0);
}

// 継続業務を受けられるか。基本業務 15 件が、すべて承認されてから。技術検証モードは、いつでも受けられる。
const basic = /^(?:PG|NE|DBE)-\d\d$/;
export const canTakeOrders = (state, pack) => state.programmerCurriculum === 3 && state.phase === 'work' && Boolean(state.role) &&
  (state.mode === 'technical' || scopedTasks(state, pack).every(task => !basic.test(task.id) || state.attempts[task.id]?.status === 'approved'));

export function dispatch(state, action, pack) {
  const error = code => ({ code, state, events: [] });
  pack = curriculumFor(state, pack);
  if (action.expectedRevision !== state.revision) return error('REVISION_CONFLICT');
  const next = copy(state);
  const task = pack.tasks.find(item => item.id === action.taskId);
  const attempt = task && next.attempts[task.id];
  const workspace = task && pack.workspace?.get(task.id);
  const networkJob = task && pack.networkJobs?.get(task.id);
  let artifactId;
  let data;
  if (action.type === 'advance') {
    const phaseIndex = phases.indexOf(state.phase);
    if (!phaseProgress(state, pack).canAdvance) {
      return error('PHASE_LOCKED');
    }
    next.phase = phases[phaseIndex + 1];
  } else if (action.type === 'selectRole') {
    if (state.phase !== 'placement' || !pack.roles.some(role => role.id === action.role)) {
      return error('INVALID_ROLE');
    }
    next.role = action.role;
  } else if (action.type === 'setGoal') {
    // 入社のときに聞く希望の職種。配属は、共通研修の後に改めて選ぶ。
    if (!pack.roles.some(role => role.id === action.role)) return error('INVALID_ROLE');
    next.goal = action.role;
  } else if (action.type === 'upgradeCurriculum') {
    // 実際に操作する教材へ切り替える。承認済みの業務はそのまま残し、途中の業務だけを最初からにする。
    const to = action.practical;
    if (state.programmerCurriculum === 3 || state.trainingTrack !== 'career' || !to?.code) return error('INVALID_ACTION');
    next.programmerCurriculum = 3;
    for (const id of [...to.code.keys(), ...to.forms.keys(), ...to.sqlWork.keys()]) {
      const old = next.attempts[id];
      if (!old) continue;
      if (old.status !== 'approved') { delete next.attempts[id]; continue; }
      old.snapshots = [];
      delete old.practice;
      old.workspace = to.tasks.find(item => item.id === id).starter;
      if (to.workspace.has(id)) old.virtualState = to.workspace.get(id).create();
    }
  } else if (action.type === 'takeOrder') {
    // 継続業務を1件受ける。同じ番号（seed）なら、いつも同じ業務になる。
    if (!canTakeOrders(state, pack) || pack.continuous?.roleOf(action.template) !== state.role) return error('ORDER_LOCKED');
    const orders = state.orders ?? [];
    if (orders.some(item => item.template === action.template && item.seed === action.seed)) return error('ORDER_ALREADY_TAKEN');
    if (orders.length >= MAX_ORDERS) return error('ORDER_LIMIT');
    const order = pack.continuous.find(action.template, action.seed);
    if (!order) return error('ORDER_UNAVAILABLE');
    next.orders = [...orders, order];
    data = { taskId: pack.continuous.id(order) };
  } else if (action.type === 'closeOrder') {
    // 受けた継続業務を片付ける。作業の記録と提出物も消える。
    const order = state.orders?.find(item => pack.continuous?.id(item) === action.taskId);
    if (!order) return error('INVALID_ACTION');
    next.orders = state.orders.filter(item => item !== order);
    delete next.attempts[action.taskId];
    next.artifacts = next.artifacts.filter(item => item.taskId !== action.taskId);
  } else if (action.type === 'tour') {
    if (!pack.tour?.some(item => item.id === action.place)) return error('INVALID_ACTION');
    if (state.tour?.includes(action.place)) return { code: 'OK', state, events: [] };
    next.tour = [...(state.tour ?? []), action.place];
  } else if (action.type === 'requestNpcArtifact') {
    const project = pack.projects.find(item => item.id === action.projectId);
    const deliverable = project?.deliverables.find(item => item.id === action.deliverableId);
    if (state.phase !== 'work' || !state.role || !deliverable || deliverable.role === state.role) {
      return error('NPC_ARTIFACT_UNAVAILABLE');
    }
    artifactId = project.id + ':' + deliverable.id;
    if (state.artifacts.some(item => item.id === artifactId)) return error('ARTIFACT_ALREADY_AVAILABLE');
    next.artifacts.push({
      id: artifactId, taskId: deliverable.taskId, projectId: project.id,
      producer: 'npc:' + deliverable.role, revision: state.revision + 1,
      kind: 'workspace', data: deliverable.data,
    });
  } else {
    if (!task || !available(state, task, pack)) return error('TASK_LOCKED');
    if (action.type === 'start' && !attempt) {
      if (task.projectId && state.mode !== 'technical') {
        const project = pack.projects.find(item => item.id === task.projectId);
        if (project.deliverables.some(item => item.role !== state.role &&
          !state.artifacts.some(artifact => artifact.id === project.id + ':' + item.id))) {
          return error('PROJECT_INPUT_REQUIRED');
        }
      }
      next.attempts[task.id] = {
        status: 'working', workspace: task.starter, guidance: 0, dialogue: [],
        snapshots: [], submissions: 0, report: null,
        ...(workspace && { virtualState: workspace.create() }),
      };
    } else if (action.type === 'resume' && attempt?.status === 'paused') {
      attempt.status = 'working';
    } else if (action.type === 'study' && attempt) {
      const pages = pack.study?.get(task.id)?.pages.length ?? 0;
      if (!Number.isInteger(action.page) || action.page < 0 || action.page > pages) return error('INVALID_ACTION');
      attempt.study = action.page;
    } else if (action.type === 'reflect' && attempt?.status === 'approved') {
      const options = pack.study?.get(task.id)?.reflection?.options.length ?? 0;
      if (!Number.isInteger(action.answer) || action.answer < 0 || action.answer >= options) return error('INVALID_ACTION');
      attempt.reflection = action.answer;
    } else if (action.type === 'review' && attempt?.status === 'submitted') {
      attempt.status = attempt.report.passed ? 'approved' : 'revision';
      if (attempt.report.passed && task.projectId) {
        const project = pack.projects.find(item => item.id === task.projectId);
        const deliverable = project.deliverables.find(item => item.taskId === task.id && item.role === state.role);
        artifactId = project.id + ':' + deliverable.id;
        next.artifacts.push({
          id: artifactId, taskId: task.id, projectId: project.id, producer: state.role,
          revision: state.revision + 1, kind: 'workspace', data: deliverable.data,
        });
      }
    } else if (attempt && !terminal.has(attempt.status) && attempt.status !== 'paused') {
      switch (action.type) {
        case 'updatePractice': {
          const practice = pack.practice?.get(task.id);
          if (!practice?.valid(action.practice)) return error('INVALID_PRACTICE');
          attempt.practice = action.practice;
          break;
        }
        case 'writeVirtualFile':
        case 'openVirtualPull':
        case 'requestVirtualReview':
        case 'mergeVirtualPull': {
          if (!workspace) return error('TERMINAL_UNAVAILABLE');
          const operations = {
            writeVirtualFile: () => workspace.writeFile(attempt.virtualState, action.path, action.text),
            openVirtualPull: () => workspace.openPull(attempt.virtualState, action.pull),
            requestVirtualReview: () => workspace.requestReview(attempt.virtualState, action.number),
            mergeVirtualPull: () => workspace.mergePull(attempt.virtualState, action.number),
          };
          const result = operations[action.type]();
          if (result.code !== 'OK') return error(result.code);
          attempt.virtualState = result.state;
          data = result.data;
          break;
        }
        case 'command': {
          if (networkJob) {
            const result = networkJob.command(attempt.workspace, action.line);
            return { code: result.code, state, events: [], data: result };
          }
          if (workspace) {
            const executed = workspace.command(attempt.virtualState, action.line);
            if (executed.code !== 'OK') return error(executed.code);
            attempt.virtualState = executed.state;
            data = executed.data;
            break;
          }
          if (!task.terminalConditions && !task.networkConditions && task.role !== 'programmer') {
            return error('TERMINAL_UNAVAILABLE');
          }
          const observations = attempt.networkObservations ?? [];
          const network = networkCommand(action.line, task.networkConditions && pack.network, observations);
          if (network) {
            if (network.code !== 'OK') return error(network.code);
            data = network.data;
            if (network.observations === observations) return { code: 'OK', state, events: [], data };
            attempt.networkObservations = network.observations;
            break;
          }
          const current = attempt.terminal ?? newTerminal();
          const execution = command(current, attempt.workspace, action.line);
          if (execution.code !== 'OK') return error(execution.code);
          data = execution.data;
          if (execution.state === current) return { code: 'OK', state, events: [], data };
          attempt.terminal = execution.state;
          break;
        }
        case 'pause':
          attempt.status = 'paused';
          break;
        case 'edit':
          if (typeof action.text !== 'string' || encoder.encode(action.text).length > 65536) {
            return error('INVALID_WORKSPACE');
          }
          if (networkJob && !networkJob.validate(action.text)) return error('INVALID_TOPOLOGY');
          attempt.workspace = action.text;
          break;
        case 'hint':
          attempt.guidance = Math.min(attempt.guidance + 1, task.guidance.length);
          break;
        case 'talk':
          if (!task.dialogue.some(choice => choice.id === action.choice)) return error('UNKNOWN_CHOICE');
          if (!attempt.dialogue.includes(action.choice)) attempt.dialogue.push(action.choice);
          break;
        case 'reset':
          attempt.workspace = task.starter;
          if (workspace) attempt.virtualState = workspace.create();
          delete attempt.terminal;
          delete attempt.networkObservations;
          break;
        case 'snapshot':
          if (attempt.snapshots.length >= 8) return error('LIMIT_EXCEEDED');
          attempt.snapshots.push(workspace ? attempt.virtualState : attempt.workspace);
          break;
        case 'restoreSnapshot':
          if (!Number.isInteger(action.index) || !Object.hasOwn(attempt.snapshots, action.index)) {
            return error('UNKNOWN_SNAPSHOT');
          }
          if (workspace) attempt.virtualState = attempt.snapshots[action.index];
          else attempt.workspace = attempt.snapshots[action.index];
          break;
        case 'submit': {
          if (attempt.submissions >= submissionLimit(state)) return error('LIMIT_EXCEEDED');
          attempt.report = checkWorkspace(task, attempt, pack);
          attempt.status = 'submitted';
          attempt.submissions++;
          artifactId = task.id + '-' + attempt.submissions;
          if (state.programmerCurriculum === 3) next.artifacts = next.artifacts.filter(item => item.projectId !== undefined || item.id !== `${task.id}-${attempt.submissions - 8}`);
          next.artifacts.push({
            id: artifactId, taskId: task.id, producer: state.role ?? 'employee',
            revision: state.revision + 1, kind: 'workspace', data: workspace ? attempt.virtualState : attempt.workspace,
          });
          break;
        }
        default:
          return error('INVALID_ACTION');
      }
    } else {
      return error('INVALID_TRANSITION');
    }
  }
  next.revision++;
  if (encoder.encode(saveJson(next)).length > saveLimit) return error('SAVE_LIMIT');
  return {
    code: 'OK', state: next, ...(data && { data }),
    events: [{ type: action.type, revision: next.revision,
      ...(task && { taskId: task.id }), ...(artifactId && { artifactId }) }],
  };
}

export function checkWorkspace(task, attempt, pack, publicOnly = false) {
  const workspace = pack.workspace?.get(task.id);
  if (workspace) return workspace.evaluate(attempt.virtualState, publicOnly);
  const form = pack.forms?.get(task.id);
  if (form) return form.evaluate(attempt.workspace);
  const sql = pack.sql?.get(task.id);
  if (sql) return sql(attempt.workspace, publicOnly);
  const networkJob = pack.networkJobs?.get(task.id);
  if (networkJob) return networkJob.evaluate(attempt.workspace);
  if (task.networkConditions) {
    return assessNetwork(task.networkConditions, attempt.networkObservations ?? []);
  }
  if (task.terminalConditions) {
    return evaluateTerminal(task.terminalConditions, attempt.terminal ?? newTerminal(), attempt.workspace);
  }
  const cases = pack.cases?.[task.id] ?? [];
  return evaluateWorkspace(task, attempt.workspace, publicOnly ? cases.filter(item => item.public) : cases);
}

function saveJson(state) {
  const { packId, packVersion, revision } = state;
  return JSON.stringify({ schemaVersion: 1, packId, packVersion, revision, state });
}

export function serialize(state) {
  const json = saveJson(state);
  if (encoder.encode(json).length > saveLimit) throw new Error('SAVE_LIMIT');
  return json;
}

export function restore(json, pack) {
  if (typeof json !== 'string' || encoder.encode(json).length > saveLimit) {
    throw new Error('INVALID_SAVE');
  }
  let save;
  try { save = JSON.parse(json); } catch { throw new Error('INVALID_SAVE'); }
  if (save?.schemaVersion !== 1) throw new Error('UNSUPPORTED_SAVE_VERSION');
  const state = save.state;
  const roles = (pack.previousRoles ?? pack.roles).map(item => item.id);
  // Additive training packs preserve existing task IDs and do not rewind completed phases.
  const previousVersions = pack.version === 9 ? [1, 2, 3, 4, 5, 6, 7, 8] : pack.version === 8 ? [1, 2, 3, 4, 5, 6, 7] : pack.version === 7 ? [1, 2, 3, 4, 5, 6] : pack.version === 6 ? [1, 2, 3, 4, 5] : pack.version === 5 ? [1, 2, 3, 4] : pack.version === 4 ? [1, 2, 3] : pack.version === 3 ? [1, 2] : pack.version === 2 ? [1] : [];
  if (pack.id === 'foundation' && previousVersions.includes(save.packVersion) &&
    save.packId === pack.id && state?.packVersion === save.packVersion) {
    save.packVersion = pack.version;
    state.packVersion = pack.version;
    if (pack.version >= 4 && state.trainingTrack === undefined) state.trainingTrack = 'legacy';
  }
  if (save.packId !== pack.id || save.packVersion !== pack.version ||
    state?.packId !== pack.id || state?.packVersion !== pack.version) throw new Error('PACK_MISMATCH');
  if (!Number.isSafeInteger(state.revision) || state.revision < 0 || save.revision !== state.revision ||
    (pack.version >= 4 && !['legacy', 'integrated', 'career'].includes(state.trainingTrack)) ||
    (state.programmerCurriculum !== undefined && !((state.programmerCurriculum === 2 && pack.programmerRevision) || (state.programmerCurriculum === 3 && pack.practical))) ||
    !phases.includes(state.phase) || !['technical', 'player'].includes(state.mode) ||
    (state.role !== null && !roles.includes(state.role)) ||
    !state.attempts || typeof state.attempts !== 'object' || Array.isArray(state.attempts) ||
    !Array.isArray(state.artifacts)) throw new Error('INVALID_SAVE');
  // 業務の中身は、そのセーブが使っている教材の版で確かめる。
  const catalog = pack;
  if (state.orders !== undefined && (state.programmerCurriculum !== 3 || !Array.isArray(state.orders) || state.orders.length > MAX_ORDERS ||
    !state.orders.every(order => validOrder(order) && pack.practical.continuous.roleOf(order.template) === state.role) ||
    new Set(state.orders.map(pack.practical.continuous.id)).size !== state.orders.length)) throw new Error('INVALID_SAVE');
  pack = curriculumFor(state, catalog);
  const tasksById = new Map([...catalog.tasks, ...pack.tasks].map(item => [item.id, item]));
  const whole = (value, limit) => value === undefined || (Number.isInteger(value) && value >= 0 && value < limit);
  if ((state.goal !== undefined && !roles.includes(state.goal)) || (state.tour !== undefined && (!Array.isArray(state.tour) ||
    new Set(state.tour).size !== state.tour.length || !state.tour.every(id => pack.tour?.some(item => item.id === id))))) throw new Error('INVALID_SAVE');
  for (const [id, attempt] of Object.entries(state.attempts)) {
    const workspace = pack.workspace?.get(id);
    const networkJob = pack.networkJobs?.get(id);
    if (!tasksById.has(id) || !attempt || !['working', 'paused', 'submitted', 'revision', 'approved'].includes(attempt.status) ||
      typeof attempt.workspace !== 'string' || !Array.isArray(attempt.snapshots) ||
      attempt.snapshots.length > 8 || attempt.snapshots.some(item => typeof item !== 'string') ||
      (workspace && (!workspace.valid(attempt.virtualState) ||
        !Array.isArray(attempt.snapshots) || !attempt.snapshots.every(snapshot => workspace.valid(snapshot)))) ||
      (!workspace && attempt.virtualState !== undefined) ||
      (networkJob && (!networkJob.validate(attempt.workspace) ||
        !attempt.snapshots.every(snapshot => networkJob.validate(snapshot)))) ||
      (attempt.practice !== undefined && !pack.practice?.get(id)?.valid(attempt.practice)) ||
      !whole(attempt?.study, 64) || !whole(attempt?.reflection, 8) ||
      (attempt.terminal !== undefined && !validTerminal(attempt.terminal)) ||
      (attempt.networkObservations !== undefined &&
        (!tasksById.get(id).networkConditions || !validNetworkObservations(attempt.networkObservations, pack.network))) ||
      !Array.isArray(attempt.dialogue) || attempt.dialogue.some(item => typeof item !== 'string') ||
      !Number.isSafeInteger(attempt.submissions) || attempt.submissions < 0 || attempt.submissions > submissionLimit(state) ||
      !Number.isSafeInteger(attempt.guidance) || attempt.guidance < 0 ||
      (terminal.has(attempt.status) && typeof attempt.report?.passed !== 'boolean')) throw new Error('INVALID_SAVE');
  }
  const artifactIds = new Set();
  for (const artifact of state.artifacts) {
    if (!artifact || typeof artifact !== 'object') throw new Error('INVALID_SAVE');
    const project = pack.projects.find(item => item.id === artifact.projectId);
    const npcSource = project?.deliverables.find(item =>
      artifact.id === project.id + ':' + item.id && artifact.taskId === item.taskId &&
      artifact.producer === 'npc:' + item.role && artifact.data === item.data);
    const playerSource = project?.deliverables.find(item =>
      artifact.id === project.id + ':' + item.id && artifact.taskId === item.taskId &&
      artifact.producer === item.role && artifact.producer === state.role && artifact.data === item.data &&
      state.attempts[item.taskId]?.status === 'approved' && tasksById.get(item.taskId)?.projectId === project.id);
    if ((!npcSource && !playerSource && (!tasksById.has(artifact.taskId) || artifact.projectId !== undefined)) ||
      typeof artifact.id !== 'string' ||
      artifactIds.has(artifact.id) || artifact.kind !== 'workspace' || typeof artifact.data !== 'string' ||
      !Number.isSafeInteger(artifact.revision) || artifact.revision < 1 ||
      artifact.revision > state.revision) throw new Error('INVALID_SAVE');
    artifactIds.add(artifact.id);
  }
  return state;
}
