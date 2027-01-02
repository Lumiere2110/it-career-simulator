// 仮想シェルの出力・終了コードを、本物の bash と GNU のコマンドと比べる開発用の道具。ゲームには含めない。
//   node src/virtual/tools/compare-shell/run.mjs <空の作業ディレクトリ> [シード] [件数] [bash の場所]
// 作業ディレクトリの r<シード> だけを作り直す。その外のファイルは変更しない。
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { corpus, files, random } from './corpus.mjs';
const [work, seed = '1', count = '200', bash = process.platform === 'win32' ? 'C:/Program Files/Git/usr/bin/bash.exe' : '/bin/bash'] = process.argv.slice(2);
const { createRuntime } = await import('../../runtime.mjs');
const { linux } = await import('../../os/kernel.mjs');
const commands = [...(seed === '1' ? corpus : []), ...random(Number(seed), Number(count))];
const dir = join(work, 'r' + seed);
rmSync(dir, { recursive: true, force: true });
mkdirSync(join(dir, 'cmd'), { recursive: true }); mkdirSync(join(dir, 'out'));
mkdirSync(join(dir, 'w'));
commands.forEach((c, n) => writeFileSync(join(dir, 'cmd', String(n)), c + '\n'));
Object.entries(files).map(([p, t]) => { const f = join(dir, 'w', p); mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, t); });
writeFileSync(join(dir, 'go.sh'), `umask 022; cd "$1/w"\nfor ((n=0;n<${commands.length};n++)); do ( . "$1/cmd/$n" ) >"$1/out/$n.out" 2>"$1/out/$n.err" </dev/null; echo $? >"$1/out/$n.code"; done\n`);
execFileSync(bash, ['--noprofile', '--norc', join(dir, 'go.sh').replaceAll('\\', '/'), dir.replaceAll('\\', '/')], { env: { PATH: '/usr/bin:/bin', LC_ALL: 'C.UTF-8', TZ: 'UTC', MSYS: '', SYSTEMROOT: process.env.SYSTEMROOT, HOME: '/w' }, timeout: 280000 });
const vfiles = Object.fromEntries(Object.entries(files).map(([p, t]) => ['/home/trainee/w/' + p, t]));
const rt = createRuntime({ scenarios: [{ id: 'x', version: 1, files: vfiles, cwd: '/home/trainee/w', system: {} }], system: linux });
let { data: { sessionId }, revision } = rt.createSession('x', 1);
let bad = 0;
commands.forEach((c, n) => {
  const real = { out: readFileSync(join(dir, 'out', n + '.out'), 'utf8'), code: Number(readFileSync(join(dir, 'out', n + '.code'), 'utf8')), err: readFileSync(join(dir, 'out', n + '.err'), 'utf8') };
  const r = rt.execute(sessionId, revision, `( ${c}\n)`); revision = r.revision;
  const v = r.data ? { out: r.data.stdout, code: r.data.exitCode, err: r.data.stderr } : { out: '', code: r.code, err: r.subject };
  if (v.out !== real.out || v.code !== real.code || Boolean(v.err) !== Boolean(real.err)) { bad += 1; if (bad <= 25) console.log(`--- ${c}\n本物[${real.code}]: ${JSON.stringify(real.out.slice(0, 300))} ${JSON.stringify(real.err.slice(0, 200))}\n仮想[${v.code}]: ${JSON.stringify(v.out.slice(0, 300))} ${JSON.stringify(v.err?.slice(0, 200))}`); }
});
console.log(`比較 ${commands.length} 件、違い ${bad} 件`);
process.exitCode = bad ? 1 : 0;
