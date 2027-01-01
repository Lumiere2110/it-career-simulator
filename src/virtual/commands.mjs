import {
  allows, baseOf, childrenOf, copyPath, descendantsOf, fail, formatMode, join, makeDirectory, movePath, ok,
  parseMode, readFile, removePath, resolveExisting, resolvePath, writeFile,
} from './fs.mjs';
import { compileRegex, matchGlob } from './pattern.mjs';

const usage = subject => fail('INVALID_ARGUMENT', subject);

// 既知の1文字オプションだけを取り出す。-- 以降はオプションとして扱わない。
function readOptions(args, allowed) {
  const options = new Set();
  const rest = [];
  let literal = false;
  for (const arg of args) {
    if (!literal && arg === '--') literal = true;
    else if (!literal && arg.length > 1 && arg.startsWith('-')) {
      for (const flag of arg.slice(1)) {
        if (!allowed.includes(flag)) return { bad: arg };
        options.add(flag);
      }
    } else rest.push(arg);
  }
  return { options, rest };
}

export const splitLines = text => {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
};
const lines = list => list.map(line => line + '\n').join('');

// ファイル指定がなければ標準入力を読む。
function readInputs(state, inputs, stdin) {
  if (inputs.length === 0) return stdin === null ? usage('') : ok({ files: [{ name: null, text: stdin }] });
  const files = [];
  for (const input of inputs) {
    const found = readFile(state, input);
    if (found.code !== 'OK') return found;
    files.push({ name: input, path: found.path, text: found.node.text });
  }
  return ok({ files });
}

const each = (inputs, action) => {
  for (const input of inputs) {
    const result = action(input);
    if (result.code !== 'OK') return result;
  }
  return ok();
};

function ls({ state }, args) {
  const { options, rest, bad } = readOptions(args, 'la');
  if (bad) return usage(bad);
  const render = (name, node) => options.has('l') ? `${formatMode(node)} ${name}` : name;
  const blocks = [];
  const entries = [];
  for (const input of rest.length ? rest : ['.']) {
    const found = resolveExisting(state, input);
    if (found.code !== 'OK') return found;
    if (found.node.type === 'file') {
      blocks.push(lines([render(input, found.node)]));
      entries.push({ path: found.path, type: 'file', mode: found.node.mode });
      continue;
    }
    if (!allows(found.node, 'r')) return fail('PERMISSION_DENIED', input);
    const names = childrenOf(state, found.path).filter(name => options.has('a') || !name.startsWith('.'));
    const body = lines(names.map(name => render(name, state.nodes.get(join(found.path, name)))));
    blocks.push((rest.length > 1 ? input + ':\n' : '') + body);
    for (const name of names) {
      const { type, mode } = state.nodes.get(join(found.path, name));
      entries.push({ path: join(found.path, name), type, mode });
    }
  }
  return ok({ stdout: blocks.join(rest.length > 1 ? '\n' : ''), data: { entries } });
}

function grep({ state, stdin }, args) {
  const { options, rest, bad } = readOptions(args, 'invcr');
  if (bad || rest.length === 0) return usage(bad ?? '');
  const [pattern, ...inputs] = rest;
  const matches = compileRegex(pattern, options.has('i'));
  if (!matches) return usage(pattern);
  let files;
  if (options.has('r')) {
    files = [];
    for (const input of inputs.length ? inputs : ['.']) {
      const found = resolveExisting(state, input);
      if (found.code !== 'OK') return found;
      const paths = found.node.type === 'file' ? [found.path] : descendantsOf(state, found.path);
      for (const path of paths.filter(item => state.nodes.get(item).type === 'file')) {
        const read = readFile(state, path);
        if (read.code !== 'OK') return read;
        const name = input.replace(/\/$/, '') + path.slice(found.path === '/' ? 0 : found.path.length);
        files.push({ name: inputs.length ? name : name.slice(2), text: read.node.text });
      }
    }
  } else {
    const read = readInputs(state, inputs, stdin);
    if (read.code !== 'OK') return read;
    files = read.files;
  }
  const label = files.length > 1 || options.has('r');
  const output = [];
  let count = 0;
  for (const { name, text } of files) {
    const prefix = label ? name + ':' : '';
    const hits = splitLines(text).flatMap((line, i) => matches(line) !== options.has('v') ? [{ line, number: i + 1 }] : []);
    count += hits.length;
    if (options.has('c')) output.push(prefix + hits.length);
    else output.push(...hits.map(hit => prefix + (options.has('n') ? hit.number + ':' : '') + hit.line));
  }
  return ok({ stdout: lines(output), exitCode: count ? 0 : 1, data: { matchCount: count } });
}

function find({ state }, args) {
  const starts = [];
  let i = 0;
  while (i < args.length && !args[i].startsWith('-')) starts.push(args[i++]);
  const tests = [];
  for (; i < args.length; i += 2) {
    const value = args[i + 1];
    if (args[i] === '-name' && value !== undefined) {
      const cells = [...value].map(char => ({ char, quoted: false }));
      tests.push(path => matchGlob(cells, baseOf(path)));
    } else if (args[i] === '-type' && (value === 'f' || value === 'd')) {
      tests.push(path => state.nodes.get(path).type === (value === 'f' ? 'file' : 'directory'));
    } else return usage(args[i]);
  }
  const output = [];
  for (const start of starts.length ? starts : ['.']) {
    const found = resolveExisting(state, start);
    if (found.code !== 'OK') return found;
    const all = found.node.type === 'file' ? [found.path] : [found.path, ...descendantsOf(state, found.path)];
    for (const path of all.filter(item => tests.every(test => test(item)))) {
      const tail = path.slice(found.path === '/' ? 0 : found.path.length);
      output.push(path === found.path ? start : start.replace(/\/$/, '') + tail);
    }
  }
  return ok({ stdout: lines(output), data: { paths: output } });
}

function slice(fromEnd) {
  return ({ state, stdin }, args) => {
    let count = 10;
    let rest = args;
    if (args[0] === '-n') { count = Number(/^\d+$/.test(args[1] ?? '') ? args[1] : NaN); rest = args.slice(2); }
    if (!Number.isSafeInteger(count) || rest.length > 1 || rest[0]?.startsWith('-')) return usage(args[0]);
    const read = readInputs(state, rest, stdin);
    if (read.code !== 'OK') return read;
    const all = splitLines(read.files[0].text);
    return ok({ stdout: lines(fromEnd ? all.slice(Math.max(0, all.length - count)) : all.slice(0, count)) });
  };
}

function sort({ state, stdin }, args) {
  const { options, rest, bad } = readOptions(args, 'rnu');
  if (bad) return usage(bad);
  const read = readInputs(state, rest, stdin);
  if (read.code !== 'OK') return read;
  const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const number = line => Number.parseFloat(line) || 0;
  let all = read.files.flatMap(file => splitLines(file.text));
  all.sort(options.has('n') ? (a, b) => number(a) - number(b) || byText(a, b) : byText);
  if (options.has('u')) {
    const same = options.has('n') ? (a, b) => number(a) === number(b) : (a, b) => a === b;
    all = all.filter((line, i) => i === 0 || !same(all[i - 1], line));
  }
  if (options.has('r')) all.reverse();
  return ok({ stdout: lines(all) });
}

function uniq({ state, stdin }, args) {
  const { options, rest, bad } = readOptions(args, 'c');
  if (bad || rest.length > 1) return usage(bad ?? rest[1]);
  const read = readInputs(state, rest, stdin);
  if (read.code !== 'OK') return read;
  const groups = [];
  for (const line of splitLines(read.files[0].text)) {
    if (groups.at(-1)?.line === line) groups.at(-1).count += 1;
    else groups.push({ line, count: 1 });
  }
  return ok({ stdout: lines(groups.map(g => options.has('c') ? String(g.count).padStart(7) + ' ' + g.line : g.line)) });
}

function wc({ state, stdin }, args) {
  const { options, rest, bad } = readOptions(args, 'lwm');
  if (bad) return usage(bad);
  const read = readInputs(state, rest, stdin);
  if (read.code !== 'OK') return read;
  const shown = options.size ? [...'lwm'].filter(flag => options.has(flag)) : [...'lwm'];
  const rows = read.files.map(({ name, text }) => ({
    name, l: text.split('\n').length - 1, w: text.split(/\s+/).filter(Boolean).length, m: [...text].length,
  }));
  if (rows.length > 1) {
    const sum = key => rows.reduce((total, row) => total + row[key], 0);
    rows.push({ name: 'total', l: sum('l'), w: sum('w'), m: sum('m') });
  }
  return ok({ stdout: lines(rows.map(row => [...shown.map(key => row[key]), row.name ?? []].flat().join(' '))) });
}

const HELP = {
  pwd: 'pwd  今いるディレクトリを表示する',
  ls: 'ls [-l] [-a] [path...]  一覧を表示する',
  cd: 'cd <path>  ディレクトリを移動する',
  mkdir: 'mkdir [-p] <path...>  ディレクトリを作る',
  touch: 'touch <path...>  空のファイルを作る（日時は扱わない）',
  cat: 'cat [path...]  内容を表示する',
  echo: 'echo [-n] [text...]  文字を表示する',
  grep: 'grep [-i] [-n] [-v] [-c] [-r] <pattern> [path...]  一致する行を探す',
  find: 'find [path...] [-name <glob>] [-type f|d]  ファイルを探す',
  cp: 'cp [-r] <source...> <destination>  コピーする',
  mv: 'mv <source...> <destination>  移動・改名する',
  rm: 'rm [-r] [-f] <path...>  削除する（ごみ箱はない）',
  chmod: 'chmod <mode> <path...>  権限を変える（例 644、u+x）',
  head: 'head [-n 行数] [path]  先頭の行を表示する',
  tail: 'tail [-n 行数] [path]  末尾の行を表示する',
  sort: 'sort [-r] [-n] [-u] [path...]  行を並べ替える',
  uniq: 'uniq [-c] [path]  連続する同じ行をまとめる',
  wc: 'wc [-l] [-w] [-m] [path...]  行数・単語数・文字数を数える',
  history: 'history  入力したコマンドを表示する（保存はされない）',
  help: 'help [command]  使い方を表示する。help differences で、実物との違いを読める',
  git: 'git <status|diff|add|commit|log|branch|switch|checkout|restore|merge|fetch|push|pull>',
};

// 実物との違い。ゲーム内の資料として、help differences と画面の両方から読める。
export const DIFFERENCES = {
  shell: {
    title: 'ターミナル',
    items: [
      '使えるのは help に出るコマンドとオプションだけです。変数、;、&&、スクリプトの実行はありません。',
      '1行のどこかで失敗すると、その行の変更をすべて取り消します。実際のシェルでは、失敗する前の変更が残ります。',
      '利用者は1人だけです。日時と所有者はなく、ls -l にも出ません。',
      '実際のターミナルでは rm で消したファイルを簡単には戻せません。ここでは業務を初期化すると、最初の状態に戻ります。',
    ],
  },
  git: {
    title: 'Git',
    items: [
      'コミットの番号は16桁です。実際は40桁の SHA で、日時も記録されます。',
      'stash、rebase、reset、tag、clone、init はありません。リモートは origin だけです。',
      'PR、レビュー、ブランチの保護は Git の機能ではなく、GitHub などのサービスの機能です。',
      '.gitignore はありません。実際の仕事では、パスワードなどのファイルをコミットしないように必ず使います。',
      'ファイル名の変更は、削除と追加として表示します。',
    ],
  },
  sql: {
    title: 'データベース',
    items: [
      '中身は SQLite です。型の検査がゆるく、日付や文字数の誤りも保存できることがあります。PostgreSQL は拒否します。',
      '利用者、権限、同時に動く取引はありません。',
      '1回の実行は約1秒、結果は 1000 行までです。',
      'PostgreSQL と書き方や結果が変わる SQL を実行すると、注意を表示します。ただし、すべての違いは知らせません。',
    ],
  },
  network: {
    title: 'ネットワーク',
    items: ['resolve と tcp-check は教材用のコマンドです。ゲームの中の仮想の相手だけを調べ、実際の通信はしません。実務では nslookup や dig、nc などを使います。'],
  },
};

const differencesText = () => Object.values(DIFFERENCES)
  .map(({ title, items }) => `${title}\n${items.map(item => '- ' + item).join('\n')}\n`).join('\n');

export const commands = {
  pwd: ({ state }, args) => args.length ? usage(args[0]) : ok({ stdout: state.cwd + '\n', data: { cwd: state.cwd } }),
  ls,
  cd({ state }, args) {
    if (args.length !== 1) return usage(args[1] ?? '');
    const found = resolveExisting(state, args[0], 'directory');
    if (found.code !== 'OK') return found;
    if (!allows(found.node, 'x')) return fail('PERMISSION_DENIED', args[0]);
    state.cwd = found.path;
    return ok({ data: { cwd: found.path } });
  },
  mkdir({ state }, args) {
    const { options, rest, bad } = readOptions(args, 'p');
    if (bad || rest.length === 0) return usage(bad ?? '');
    return each(rest, input => makeDirectory(state, input, { parents: options.has('p') }));
  },
  touch({ state }, args) {
    const { rest, bad } = readOptions(args, '');
    if (bad || rest.length === 0) return usage(bad ?? '');
    return each(rest, input => {
      const found = resolvePath(state, input);
      return found.code !== 'OK' || found.node ? found : writeFile(state, input, '');
    });
  },
  cat({ state, stdin }, args) {
    const { rest, bad } = readOptions(args, '');
    if (bad) return usage(bad);
    const read = readInputs(state, rest, stdin);
    if (read.code !== 'OK') return read;
    const text = read.files.map(file => file.text).join('');
    return ok({ stdout: text, data: rest.length === 1 ? { path: read.files[0].path, text } : { text } });
  },
  echo(_, args) {
    const bare = args[0] === '-n';
    return ok({ stdout: (bare ? args.slice(1) : args).join(' ') + (bare ? '' : '\n') });
  },
  grep,
  find,
  cp({ state }, args) {
    const { options, rest, bad } = readOptions(args, 'r');
    if (bad || rest.length < 2) return usage(bad ?? '');
    const destination = rest.pop();
    if (rest.length > 1) {
      const found = resolveExisting(state, destination, 'directory');
      if (found.code !== 'OK') return found;
    }
    return each(rest, source => copyPath(state, source, destination, { recursive: options.has('r') }));
  },
  mv({ state }, args) {
    const { rest, bad } = readOptions(args, '');
    if (bad || rest.length < 2) return usage(bad ?? '');
    const destination = rest.pop();
    if (rest.length > 1) {
      const found = resolveExisting(state, destination, 'directory');
      if (found.code !== 'OK') return found;
    }
    return each(rest, source => movePath(state, source, destination));
  },
  rm({ state }, args) {
    const { options, rest, bad } = readOptions(args, 'rf');
    if (bad || (rest.length === 0 && !options.has('f'))) return usage(bad ?? '');
    return each(rest, input => removePath(state, input, { recursive: options.has('r'), force: options.has('f') }));
  },
  chmod({ state }, args) {
    const [text, ...inputs] = args;
    if (inputs.length === 0) return usage(text ?? '');
    return each(inputs, input => {
      const found = resolveExisting(state, input);
      if (found.code !== 'OK') return found;
      const mode = parseMode(text, found.node.mode);
      if (mode === null) return usage(text);
      state.nodes.set(found.path, { ...found.node, mode });
      return ok();
    });
  },
  head: slice(false),
  tail: slice(true),
  sort,
  uniq,
  wc,
  history: ({ history }, args) => args.length ? usage(args[0])
    : ok({ stdout: lines(history.map((line, i) => String(i + 1).padStart(5) + '  ' + line)) }),
  help({ network }, args) {
    if (args.length === 1 && args[0] === 'differences') return ok({ stdout: differencesText() });
    const all = { ...HELP, ...network.commands };
    if (args.length > 1 || (args.length && !Object.hasOwn(all, args[0]))) return usage(args[0]);
    return ok({ stdout: lines(args.length ? [all[args[0]]] : Object.values(all)) });
  },
};
