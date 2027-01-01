const root = '/lab';
const file = '/lab/workspace.json';
const directories = new Set(['/', root]);
const invalidCharacter = /[^A-Za-z0-9_./ -]/;

export function newTerminal() {
  return { cwd: root, index: null, head: null, commitNumber: 0, observations: [] };
}

function resolvePath(cwd, input) {
  if (input.startsWith('//')) return { code: 'INVALID_ARGUMENT' };
  const parts = input.split('/').filter(Boolean);
  let current = input.startsWith('/') ? '/' : cwd;
  for (const part of parts) {
    if (!directories.has(current)) return { code: current === file ? 'NOT_DIRECTORY' : 'NOT_FOUND' };
    if (part === '..') current = '/';
    else if (part !== '.') current = current === '/' ? '/' + part : current + '/' + part;
  }
  if (current !== file && !directories.has(current)) return { code: 'NOT_FOUND' };
  if (input.endsWith('/') && current === file) return { code: 'NOT_DIRECTORY' };
  return { path: current };
}

function change(before, after, addition = 'added') {
  if (before === after) return 'none';
  if (before === null) return addition;
  if (after === null) return 'deleted';
  return 'modified';
}

function status(state, workspace) {
  const indexChange = change(state.head, state.index);
  const workTreeChange = change(state.index, workspace, state.head === null ? 'untracked' : 'added');
  return { entries: indexChange === 'none' && workTreeChange === 'none'
    ? [] : [{ path: file, indexChange, workTreeChange }] };
}

function observe(state, key) {
  if (state.observations.includes(key)) return state;
  return { ...state, observations: [...state.observations, key] };
}

export function command(state, workspace, line) {
  function result(code, data = null, next = state) { return { code, data, state: next }; }
  if (typeof line !== 'string' || line.length > 256 || !line.trim() || invalidCharacter.test(line)) {
    return result('INVALID_INPUT');
  }
  const [verb, ...args] = line.trim().split(/ +/);
  if (verb === 'pwd') return args.length ? result('INVALID_ARGUMENT')
    : result('OK', { cwd: state.cwd }, observe(state, 'pwd:' + state.cwd));
  if (verb === 'cd' || verb === 'cat') {
    if (args.length !== 1) return result('INVALID_ARGUMENT');
    const target = resolvePath(state.cwd, args[0]);
    if (target.code) return result(target.code);
    if (verb === 'cd') return directories.has(target.path)
      ? result('OK', { cwd: target.path }, state.cwd === target.path ? state : { ...state, cwd: target.path })
      : result('NOT_DIRECTORY');
    return target.path === file ? result('OK', { path: file, text: workspace }, observe(state, 'cat:' + file))
      : result('IS_DIRECTORY');
  }
  if (verb !== 'git' || !['status', 'add', 'commit'].includes(args[0])) return result('UNSUPPORTED_COMMAND');
  if (state.cwd !== root) return result('NOT_IN_REPOSITORY');
  if (args[0] === 'status') return args.length === 1
    ? result('OK', status(state, workspace), observe(state, 'git:status')) : result('INVALID_ARGUMENT');
  if (args[0] === 'add') {
    if (args.length !== 2) return result('INVALID_ARGUMENT');
    const target = resolvePath(state.cwd, args[1]);
    if (target.code) return result(target.code);
    if (target.path === '/') return result('OUTSIDE_REPOSITORY');
    if (target.path !== file) return result('IS_DIRECTORY');
    return result('OK', { path: file }, state.index === workspace ? state : { ...state, index: workspace });
  }
  if (args.length !== 3 || args[1] !== '-m' || !/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(args[2])) {
    return result('INVALID_ARGUMENT');
  }
  if (state.index === state.head) return result('NOTHING_STAGED');
  const commitNumber = state.commitNumber + 1;
  if (!Number.isSafeInteger(commitNumber)) return result('LIMIT_EXCEEDED');
  return result('OK', { commitNumber }, { ...state, head: state.index, commitNumber });
}

export function validTerminal(state) {
  const observations = new Set(['pwd:/', 'pwd:/lab', 'cat:' + file, 'git:status']);
  if (!state || Object.keys(state).length !== 5 || !directories.has(state.cwd) ||
    !Number.isSafeInteger(state.commitNumber) || state.commitNumber < 0 ||
    !Array.isArray(state.observations) || state.observations.length > observations.size ||
    new Set(state.observations).size !== state.observations.length ||
    !state.observations.every(item => observations.has(item))) return false;
  const validText = text => text === null ||
    (typeof text === 'string' && new TextEncoder().encode(text).length <= 65536);
  return validText(state.index) && validText(state.head) &&
    (state.commitNumber === 0 ? state.head === null : state.head !== null && state.index !== null);
}

export function evaluateTerminal(conditions, state, workspace) {
  const cases = Object.entries(conditions).map(([id, expected]) => {
    if (id === 'observedAll') return { id, passed: expected.every(item => state.observations.includes(item)) };
    let actual;
    switch (id) {
      case 'cwd': actual = state.cwd; break;
      case 'observed': actual = state.observations.includes(expected) && expected; break;
      case 'staged': actual = state.index !== null && state.index !== state.head; break;
      case 'workspace': actual = workspace; break;
      case 'head': actual = state.head; break;
      case 'clean': actual = status(state, workspace).entries.length === 0; break;
    }
    return { id, passed: actual === expected };
  });
  return { passed: cases.length > 0 && cases.every(item => item.passed), code: 'EVALUATED', cases, hiddenFailures: 0 };
}
