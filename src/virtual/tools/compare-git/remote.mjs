// 模擬リモートとの push・pull・fetch を、本物の Git と「空の裸リポジトリ＋同僚の複製」で比べる開発用の道具。ゲームには含めない。
//   node src/virtual/tools/compare-git/remote.mjs <空の作業ディレクトリ> [シード]
// 手元のファイルだけを使い、ネットワークには接続しない。比べるのは、成功か失敗か、手元とリモートの履歴、ファイル、ahead / behind、status -sb、blame。
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRuntime } from '../../runtime.mjs';

const seconds = 50;
const started = Date.now();
const late = () => Date.now() - started > seconds * 1000;
const root = mkdtempSync(join(process.argv[2], 'remote-'));
let seed = Number(process.argv[3] ?? 1);
const r = n => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
const pick = list => list[r(list.length)];
const direct = 'C:/Program Files/Git/mingw64/bin/git.exe';
const exe = existsSync(direct) ? direct : 'git';
const settings = ['core.autocrlf=false', 'core.quotepath=false', 'merge.renames=false', 'core.abbrev=7', 'gc.auto=0', 'push.default=current', 'push.autoSetupRemote=true', 'pull.rebase=false', 'protocol.file.allow=always'].flatMap(item => ['-c', item]);
const env = { ...process.env, GIT_CONFIG_GLOBAL: join(root, 'none'), GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.test', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.test', GIT_EDITOR: 'true', LC_ALL: 'C' };
const real = (cwd, args, extra = {}) => { try { return { ok: true, out: execFileSync(exe, [...settings, ...args], { cwd, env: { ...env, ...extra }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }; } catch (error) { return { ok: false, out: error.stdout + error.stderr }; } };

let compared = 0;
let bad = 0;
const counts = {};
for (let round = 0; round < 12 && !late() && !bad; round += 1) {
  const place = join(root, 'r' + round);
  mkdirSync(place);
  const [bare, mine, mate] = ['bare', 'mine', 'mate'].map(name => join(place, name));
  const first = { a: '1\n2\n3\n4\n5\n', b: 'x\ny\nz\n' };
  real(place, ['init', '-q', '--bare', '-b', 'main', 'bare']);
  real(place, ['clone', '-q', 'bare', 'mate']);
  real(mate, ['switch', '-q', '-c', 'main']);
  for (const [name, text] of Object.entries(first)) writeFileSync(join(mate, name), text);
  real(mate, ['add', '-A']); real(mate, ['commit', '-q', '-m', 'first']); real(mate, ['push', '-q', 'origin', 'main']);
  real(place, ['clone', '-q', 'bare', 'mine']);
  // 同僚の変更は、教材と同じ git.events で入れる。状態を変えない命令を合図にして、1件ずつ起こす。
  const signals = ['git ls-files', 'git reflog', 'git rev-parse HEAD', 'git tag', 'git stash list', 'git remote'];
  const edits = signals.map((_, n) => ({ name: pick(['a', 'b', 'c' + n]), line: r(5), text: `mate${n}`, branch: pick(['main', 'team']) }));
  const contents = { main: { ...first }, team: { ...first } };
  const events = edits.map(({ name, line, text, branch }, n) => {
    const content = contents[branch];
    const lines = (content[name] ?? '').split('\n'); lines[Math.min(line, Math.max(0, lines.length - 2))] = text;
    content[name] = lines.join('\n') + (content[name] ? '' : '\n');
    return { branch, name, text: content[name], message: text };
  });
  const url = 'https://git.example.test/t.git';
  const runtime = createRuntime({ scenarios: [{ id: 's', version: 1, cwd: '/', remotes: { [url]: { commits: [{ key: 'f', author: 't', message: 'first', files: first }], branches: { main: 'f', team: 'f' } } }, tasks: {},
    gitEvents: events.map(({ branch, name, text, message }, n) => ({ id: 'e' + n, after: signals[n].split(' ')[1], actions: [{ commit: { branch, author: 't', message, files: { [name]: text } } }] })) }] });
  let signal = 0;
  real(bare, ['branch', 'team', 'main']); real(mine, ['fetch', '-q']);
  const id = runtime.createSession('s', 1).data.sessionId;
  let revision = 0;
  const call = (method, ...args) => { const result = runtime[method](id, revision, ...args); revision = result.revision; return result; };
  call('execute', `git clone ${url} /w`); call('execute', 'cd /w');
  for (let step = 0; step < 40 && !late() && !bad; step += 1) {
    const kind = r(20);
    let label; let ours; let theirs;
    const git = (...args) => { label = 'git ' + args.join(' '); ours = call('execute', label); theirs = real(mine, args); };
    if (kind < 5) {
      const name = pick(['a', 'b', 'd']);
      const lines = (existsSync(join(mine, name)) ? readFileSync(join(mine, name), 'utf8') : '1\n2\n').split('\n');
      lines[r(Math.max(1, lines.length - 1))] = 'me' + step;
      writeFileSync(join(mine, name), lines.join('\n')); call('writeFile', name, lines.join('\n'));
      git('add', '-A'); git('commit', '-m', 'mine' + step);
    } else if (kind < 8) git('push'); else if (kind < 10) git(...pick([['fetch'], ['fetch', 'origin', 'team']]));
    else if (kind < 12) git('pull', 'origin', pick(['main', 'team'])); else if (kind === 12) {
      // 既知の差: 統合を含む履歴の付け替えは、日時がないので、コミットを積み直す順番が違うことがある。
      const branch = pick(['main', 'team']);
      real(mine, ['fetch', '-q']); call('execute', 'git fetch');
      if (real(mine, ['log', '--merges', '--format=%H', `origin/${branch}..HEAD`]).out.trim()) continue;
      git('pull', '--rebase', 'origin', branch);
    }
    else if (kind === 13) git('pull', '--ff-only', 'origin', pick(['main', 'team'])); else if (kind === 14) git('switch', pick(['main', 'team', '-'])); else if (kind === 15) git('push', '--force-with-lease');
    else if (kind === 16) git('merge', 'origin/team'); else if (kind === 17) git(pick(['merge', 'rebase']), '--abort'); else if (kind === 18) git('commit', '--amend', '-m', 'am' + step);
    else {
      // 同僚は、自分の枝の先頭に1件積んで送る。自分が先に送っていても、リモートの先頭から続ける。
      const event = events[signal];
      if (!event) continue;
      label = '同僚 ' + event.branch;
      ours = call('execute', signals[signal]); signal += 1;
      real(mate, ['fetch', '-q']); real(mate, ['switch', '-q', '--detach', 'origin/' + event.branch]);
      writeFileSync(join(mate, event.name), event.text); real(mate, ['add', '-A']); real(mate, ['commit', '-q', '-m', event.message]);
      theirs = real(mate, ['push', '-q', 'origin', 'HEAD:' + event.branch]);
    }
    counts[label.split(' ').slice(0, 2).join(' ')] = (counts[label.split(' ').slice(0, 2).join(' ')] ?? 0) + 1;
    const problems = [];
    // 既知の差: 模擬は、pull が失敗すると、受け取った分も元に戻す（失敗した操作は状態を変えない約束のため）。
    if (label.startsWith('git pull') && !theirs.ok) { real(mine, ['fetch', '-q']); call('execute', 'git fetch'); }
    const good = ours.code === 'OK' && !ours.data?.exitCode;
    if (good !== theirs.ok) problems.push(`成否 模擬=${ours.code} 実物=${theirs.ok} ${theirs.out}`);
    const show = args => call('execute', 'git ' + args.join(' ')).data?.stdout ?? '(失敗)';
    for (const args of [['log', '--all', '--format=%s'], ['log', 'origin/main', '--format=%s'], ['log', 'origin/team', '--format=%s'], ['status', '-sb'], ['branch', '--show-current']]) {
      const sort = raw => { const text = raw.replace(/ of \S+/g, ' of URL'); return args[0] === 'log' ? text.split('\n').filter(Boolean).sort().join('\n') : text; };
      const got = real(mine, args);
      if (got.ok && sort(show(args)) !== sort(got.out)) problems.push(`git ${args.join(' ')}\n 模擬 ${JSON.stringify(show(args))}\n 実物 ${JSON.stringify(got.out)}`);
    }
    if (real(mine, ['ls-files', '--error-unmatch', 'a']).ok && real(mine, ['cat-file', '-e', 'HEAD:a']).ok) {
      // 持ち主のコミットを件名で比べる（番号の作り方が違うため）。
      const subjects = real(mine, ['blame', '--line-porcelain', 'HEAD', '--', 'a']).out.split('\n').filter(line => line.startsWith('summary ')).map(line => line.slice(8));
      const names = new Map(call('execute', 'git log --all').data.commits.map(commit => [commit.id, commit.message.split('\n')[0]]));
      const own = call('execute', 'git blame HEAD a').data.lines.map(line => names.get(line.id));
      if (own.join() !== subjects.join()) problems.push(`blame\n 模擬 ${own}\n 実物 ${subjects}`);
    }
    const files = {}; for (const name of readdirSync(mine)) if (name !== '.git' && statSync(join(mine, name)).isFile()) files[name] = readFileSync(join(mine, name), 'utf8');
    const own = {}; for (const node of runtime.inspect(id).data.nodes) if (node.type === 'file') own[node.path.slice(3)] = runtime.readFile(id, node.path).data.text;
    const plain = value => JSON.stringify(Object.entries(value).sort()).replace(/[0-9a-f]{7} \(/g, 'ID (').replace(/>>>>>>> [^\\]*/g, '>>>>>>> ');
    if (plain(files) !== plain(own)) problems.push(`ファイル\n 模擬 ${plain(own)}\n 実物 ${plain(files)}`);
    compared += 1;
    if (problems.length) { bad += 1; console.log(`#${round}.${step} ${label}\n${problems.join('\n')}`); }
  }
}
console.log(`シード ${process.argv[3] ?? 1}: 違い ${bad}、比べた操作 ${compared}`, JSON.stringify(counts));
process.exitCode = bad ? 1 : 0;
