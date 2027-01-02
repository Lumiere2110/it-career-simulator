// CI/CD の模擬。ビルド・検査・配置の順番と記録を扱い、外部のサーバーには何も送らない。
//
//   const delivery = createDelivery(definition, { runners });
//   let state = delivery.create();
//   ({ state } = delivery.run(state, { commit, branch, files }));     // ビルドから検査まで
//   ({ state } = delivery.approve(state, { release: 1, environment: 'production', by: 'npc:lead' }));
//   ({ state } = delivery.deploy(state, { release: 1, environment: 'production' }));
//   ({ state } = delivery.rollback(state, { environment: 'production' }));
//
// definition = { id, stages: [{ id, title, kind, runner, needs, config, produces }], environments: [{ id, title, branch, requires, approval, check }] }
//   needs: 先に成功すべき stage。requires: 先に正常に配置すべき環境。approval: 承認できる人の一覧。check: 配置の後の確認（runner と config）。
// runner = (input) => { passed, log: [文], artifacts: { 名前: 文字列 } }
//   input = { files, artifacts, config, environment, settings }。プログラムの実行環境（Codex 担当）は、runner として外から渡す。
// 状態は JSON で表せる値だけ。時刻は持たず、順番は番号で表す。
import { ok, fail } from '../fs.mjs';

export const DELIVERY_LIMITS = { runs: 50, log: 200, line: 500, artifact: 256 * 1024 };
const copy = value => structuredClone(value);
const isName = value => typeof value === 'string' && value.length > 0 && value.length <= 200;

// 内容が同じなら同じになる番号（改ざんを防ぐものではない）。
export function digest(value) {
  const text = JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : 1)) : item);
  let [a, b] = [0x811c9dc5, 0x1b873593];
  for (let i = 0; i < text.length; i += 1) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193) >>> 0;
    b = Math.imul(b ^ text.charCodeAt(i), 0x85ebca6b) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

export function createDelivery(definition, { runners }) {
  const { stages, environments = [] } = definition;
  const stageIds = stages.map(stage => stage.id);
  for (const [i, stage] of stages.entries()) {
    if (!runners[stage.runner]) throw new Error(`unknown runner: ${stage.runner}`);
    if ((stage.needs ?? []).some(id => !stageIds.slice(0, i).includes(id))) throw new Error(`a stage must come after its needs: ${stage.id}`);
  }
  for (const { id, check, requires } of environments) {
    if (check && !runners[check.runner]) throw new Error(`unknown runner: ${check.runner}`);
    if (requires && !environments.some(item => item.id === requires)) throw new Error(`unknown environment for ${id}: ${requires}`);
  }

  function start(runner, input) {
    try {
      const { passed, log = [], artifacts = {} } = runners[runner](copy(input));
      const big = Object.entries(artifacts).find(([, text]) => typeof text !== 'string' || text.length > DELIVERY_LIMITS.artifact);
      const lines = log.slice(0, DELIVERY_LIMITS.log).map(line => String(line).slice(0, DELIVERY_LIMITS.line));
      return big ? { passed: false, log: [...lines, `成果物 ${big[0]} が大きすぎるか、文字列ではありません。`], artifacts: {} } : { passed: passed === true, log: lines, artifacts };
    } catch (error) {
      return { passed: false, log: [`実行環境の誤り: ${String(error?.message ?? error).slice(0, 300)}`], artifacts: {} };
    }
  }
  const change = (state, apply) => { const next = copy(state); const result = apply(next); return result.code === 'OK' ? { ...result, state: next } : { ...result, state }; };
  const environmentOf = id => environments.find(item => item.id === id);
  const currentOf = (state, id) => state.deployments.findLast(item => item.environment === id) ?? null;
  // 正常に動いた、今とは別の、いちばん新しいリリース。
  const previousOf = (state, id) => { const now = currentOf(state, id); return state.deployments.findLast(item => item.environment === id && item.status === 'healthy' && item.release !== now?.release) ?? null; };
  const releaseOf = (state, id) => state.releases.find(item => item.id === id);

  function place(state, environment, release, kind) {
    const { check } = environment;
    const result = check ? start(check.runner, { files: {}, artifacts: release.artifacts, config: check.config ?? {}, environment: environment.id, settings: environment.settings ?? {} }) : { passed: true, log: [] };
    const deployment = { id: state.deployments.length + 1, environment: environment.id, release: release.id, kind, status: result.passed ? 'healthy' : 'failed', log: result.log };
    state.deployments.push(deployment);
    return ok({ data: copy(deployment) });
  }

  return {
    create: () => ({ version: 1, pipeline: definition.id, runs: [], releases: [], approvals: [], deployments: [] }),

    // 先の stage が失敗したら、それを必要とする stage は skipped になる。すべて成功するとリリースができる。
    run: (state, { commit, branch, files }) => change(state, next => {
      if (!isName(commit) || !isName(branch) || !files || Object.values(files).some(text => typeof text !== 'string')) return fail('INVALID_ARGUMENT');
      if (next.runs.length >= DELIVERY_LIMITS.runs) return fail('LIMIT_EXCEEDED');
      const artifacts = {};
      const results = [];
      for (const { id, runner, config = {}, needs = [] } of stages) {
        const blocked = needs.find(name => results.find(item => item.id === name).status !== 'passed');
        if (blocked) { results.push({ id, status: 'skipped', log: [`${blocked} が成功していないため、動かしませんでした。`], artifacts: [] }); continue; }
        const result = start(runner, { files, artifacts, config, environment: null, settings: {} });
        if (result.passed) Object.assign(artifacts, result.artifacts);
        results.push({ id, status: result.passed ? 'passed' : 'failed', log: result.log, artifacts: Object.keys(result.artifacts) });
      }
      const passed = results.every(item => item.status === 'passed');
      const run = { id: next.runs.length + 1, commit, branch, source: digest(files), status: passed ? 'passed' : 'failed', stages: results, release: null };
      if (passed) {
        // 環境ごとに作り直さず、検査を通ったものをそのまま配る。
        run.release = next.releases.length + 1;
        next.releases.push({ id: run.release, run: run.id, commit, branch, artifacts, digest: digest(artifacts) });
      }
      next.runs.push(run);
      return ok({ data: copy(run) });
    }),

    approve: (state, { release, environment, by }) => change(state, next => {
      const target = environmentOf(environment);
      if (!target || !releaseOf(next, release)) return fail('NOT_FOUND');
      if (!target.approval?.includes(by)) return fail('PERMISSION_DENIED');
      if (next.approvals.some(item => item.release === release && item.environment === environment)) return fail('ALREADY_EXISTS');
      next.approvals.push({ release, environment, by });
      return ok({ data: null });
    }),

    // 配置の後の確認に失敗しても、新しい版が置かれたままになる。rollback で戻す。
    deploy: (state, { release: id, environment }) => change(state, next => {
      const [target, release] = [environmentOf(environment), releaseOf(next, id)];
      if (!target || !release) return fail('NOT_FOUND');
      if (target.branch && release.branch !== target.branch) return fail('WRONG_BRANCH', release.branch);
      if (target.requires && !next.deployments.some(item => item.environment === target.requires && item.release === id && item.status === 'healthy')) return fail('NOT_VERIFIED', target.requires);
      if (target.approval && !next.approvals.some(item => item.release === id && item.environment === environment)) return fail('APPROVAL_REQUIRED', environment);
      return place(next, target, release, 'deploy');
    }),

    // 直前に正常だった版へ戻す。作り直さず、そのときの成果物を使う。
    rollback: (state, { environment }) => change(state, next => {
      const target = environmentOf(environment);
      const previous = target && previousOf(next, environment);
      if (!target) return fail('NOT_FOUND');
      return previous ? place(next, target, releaseOf(next, previous.release), 'rollback') : fail('NO_PREVIOUS_RELEASE');
    }),

    // 画面の表示用。
    overview: state => ({
      runs: copy(state.runs), releases: state.releases.map(({ artifacts, ...release }) => ({ ...release, artifacts: Object.keys(artifacts) })), approvals: copy(state.approvals),
      environments: environments.map(({ id, title, approval = null, requires = null }) => ({ id, title, approval, requires, current: copy(currentOf(state, id)), rollbackTo: previousOf(state, id)?.release ?? null, history: copy(state.deployments.filter(item => item.environment === id)) })),
    }),

    // 保存データの検査。記録どうしのつながりと、成果物の内容が変わっていないことを確かめる。
    valid(state) {
      try {
        const numbered = list => Array.isArray(list) && list.every((item, i) => item.id === i + 1);
        return state.version === 1 && state.pipeline === definition.id && numbered(state.runs) && numbered(state.releases) && numbered(state.deployments) && state.runs.length <= DELIVERY_LIMITS.runs
          && state.runs.every(run => run.stages.map(item => item.id).join() === stageIds.join() && (run.status === 'passed') === run.stages.every(item => item.status === 'passed') && (run.status === 'passed') === (run.release !== null))
          && state.releases.every(release => state.runs[release.run - 1]?.release === release.id && digest(release.artifacts) === release.digest)
          && state.approvals.every(item => releaseOf(state, item.release) && environmentOf(item.environment)?.approval?.includes(item.by))
          && state.deployments.every(item => releaseOf(state, item.release) && environmentOf(item.environment) && ['healthy', 'failed'].includes(item.status));
      } catch { return false; }
    },
  };
}
