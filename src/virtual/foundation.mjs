// src/core/terminal.mjs の command と validTerminal の置き換え。newTerminal と evaluateTerminal は今のものを使う。
//
// 端末の状態は、今の5項目（cwd・index・head・commitNumber・observations）に save を足した形。
// save は仮想ワークスペース全体の保存データ。5項目は save から作る写しなので、今の判定条件がそのまま動く。
// save のない以前の状態は、最初のコマンドで移行する。
// エディターの内容は /lab/workspace.json と同じもの。コマンドで変わると、結果の workspace に新しい内容が入る。
import { createRuntime } from './runtime.mjs';

const FILE = '/lab/workspace.json';
const SCENARIO = { id: 'foundation', version: 1, cwd: '/lab', files: { [FILE]: '' }, git: { root: '/lab' } };
const KEYS = ['cwd', 'index', 'head', 'commitNumber', 'observations'];
const OBSERVED = ['pwd:/', 'pwd:/lab', 'cat:' + FILE, 'git:status'];
const runtime = createRuntime({ scenarios: [SCENARIO] });

const entry = text => text === null ? [] : [{ path: FILE, text }];
const fromOldState = (state, workspace) => JSON.stringify({
  schemaVersion: 1, scenarioId: SCENARIO.id, scenarioVersion: SCENARIO.version, revision: 0,
  state: {
    cwd: state.cwd, directories: ['/', '/lab'], files: entry(workspace), observations: [],
    git: { head: entry(state.head), index: entry(state.index), commitNumber: state.commitNumber },
  },
});

function open(save) {
  const { code, data, revision } = runtime.restore(save);
  return code === 'OK' ? { id: data.sessionId, revision } : null;
}

// 保存データから、今の判定条件が使う写しを作る。
function mirror(save, observations) {
  const { state } = JSON.parse(save);
  const { git, texts } = state;
  const find = tree => { const hit = tree.find(([path]) => path === FILE); return hit ? texts[hit[1]] : null; };
  const headId = git.head.detached ?? git.branches.find(([name]) => name === git.head.branch)?.[1];
  const head = git.commits.find(commit => commit.id === headId);
  return { cwd: state.cwd, index: find(git.index), head: head ? find(head.tree) : null, commitNumber: git.commitNumber, observations, save };
}

function observation(line, data) {
  const words = line.trim().split(/ +/);
  if (words[0] === 'pwd') return 'pwd:' + data.cwd;
  if (words[0] === 'cat') return 'cat:' + data.path;
  return words[0] === 'git' && words[1] === 'status' ? 'git:status' : null;
}

export function command(state, workspace, line) {
  const failed = code => ({ code, data: null, state });
  // この端末にリモートはない。ドライブ名を含む入力も、今の端末と同じく入力の誤りとする。
  if (typeof line !== 'string' || /[:\\]/.test(line)) return failed('INVALID_INPUT');
  if (/^ *git +(push|pull|fetch)\b/.test(line)) return failed('UNSUPPORTED_COMMAND');
  const session = open(state.save ?? fromOldState(state, workspace));
  if (!session) return failed('INVALID_SAVE');
  const { id } = session;
  try {
    let { revision } = session;
    if (runtime.readFile(id, FILE).data?.text !== workspace) {
      const written = runtime.writeFile(id, revision, FILE, workspace);
      if (written.code !== 'OK') return failed(written.code);
      revision = written.revision;
    }
    const result = runtime.execute(id, revision, line);
    if (result.code !== 'OK') return failed(result.code);
    const seen = observation(line, result.data);
    const added = OBSERVED.includes(seen) && !state.observations.includes(seen);
    if (result.revision === revision && !added) return { code: 'OK', data: result.data, state };
    const observations = added ? [...state.observations, seen] : state.observations;
    const next = mirror(runtime.snapshot(id).data, observations);
    // ファイルを消すとエディターは空になる。次のコマンドでは、空のファイルとして作り直す。
    const text = runtime.readFile(id, FILE).data?.text ?? '';
    return { code: 'OK', data: result.data, state: next, ...(text !== workspace && { workspace: text }) };
  } finally {
    runtime.closeSession(id);
  }
}

export function validTerminal(state) {
  if (!state || typeof state !== 'object' || !Array.isArray(state.observations)) return false;
  const { observations, save } = state;
  const keys = save === undefined ? KEYS : [...KEYS, 'save'];
  if (Object.keys(state).sort().join() !== [...keys].sort().join()) return false;
  if (new Set(observations).size !== observations.length || !observations.every(item => OBSERVED.includes(item))) return false;
  const session = open(save ?? fromOldState(state, ''));
  if (!session) return false;
  runtime.closeSession(session.id);
  return save === undefined || JSON.stringify(mirror(save, observations)) === JSON.stringify({ ...Object.fromEntries(KEYS.map(key => [key, state[key]])), save });
}
