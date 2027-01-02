// 仮想 Linux の展開と、文字コードを扱うコマンド。期待値は本物の bash と GNU のコマンドの出力（tools/compare-shell で照合）。
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { linux } from '../../src/virtual/os/kernel.mjs';
import { createRuntime } from '../../src/virtual/runtime.mjs';

const scenario = { id: 's', version: 1, cwd: '/home/mio', files: { '/home/mio/f.txt': 'x\ny\nz\n', '/home/mio/win.txt': 'a\r\nb\r\n' }, system: { users: [{ name: 'mio', uid: 1000, groups: [] }] }, tasks: {} };
const runtime = createRuntime({ scenarios: [scenario], system: linux });
const run = line => { const { data: { sessionId } } = runtime.createSession('s', 1); const { code, data } = runtime.execute(sessionId, 0, line); runtime.closeSession(sessionId); return { code, ...data }; };
const out = line => run(line).stdout;

test('波かっこ: 一覧と連番。広げない形と引用符の中は、そのまま', () => {
  assert.equal(out('echo {1..3} {a,b}{1,2} {01..10..3} {e..c} f{,.bak}'), '1 2 3 a1 a2 b1 b2 01 04 07 10 e d c f f.bak\n');
  assert.equal(out('echo {a} {} {1..$x} "{a,b}" \'{a,b}\''), '{a} {} {1..} {a,b} {a,b}\n');
  assert.equal(out('mkdir -p p/{src,doc}/{a,b}; find p -type d | wc -l'), '7\n');
  assert.equal(out('cp f.txt{,.bak}; cat f.txt.bak | wc -l'), '3\n');
});
test('変数の加工と、べき乗', () => {
  assert.equal(out('x=a.b.c; echo ${x//./-} ${x/./-} ${x:2} ${x:0:3} ${x^^}'), 'a-b-c a-b.c b.c a.b A.B.C\n');
  assert.equal(out('echo $((2**10)) $((2**3**2))'), '1024 512\n');
});
test('使えない書き方と、この環境にないコマンドは、そう知らせる', () => {
  assert.match(run('x=a; echo ${x/%a/b}').stderr, /使えません/);
  const absent = run('docker ps');
  assert.match(absent.stderr, /この研修環境では使えません（実際の Linux にはあります）/);
  assert.equal(absent.exitCode, 127);
  assert.match(run('nosuch').stderr, /command not found/);
  assert.match(run('iconv -f SHIFT_JIS f.txt').stderr, /扱えません/);
});
test('改行と文字コードを見分ける', () => {
  assert.equal(out('file win.txt f.txt'), 'win.txt: ASCII text, with CRLF line terminators\nf.txt:   ASCII text\n');
  assert.equal(out('cat -A win.txt'), 'a^M$\nb^M$\n');
  assert.equal(out("sed -i 's/\\r$//' win.txt; file win.txt"), 'win.txt: ASCII text\n');
  assert.equal(out('printf "あ\\n" | od -A n -t x1'), ' e3 81 82 0a\n');
});
test('広がりすぎる展開は、止まって、後の操作もできる', () => {
  for (const line of ['echo {1..99999999}', `echo ${'{a,b}'.repeat(30)}`, `echo ${'{'.repeat(2000)}`, `x=${'a'.repeat(5000)}; echo \${x//a*b/c}`]) {
    const start = performance.now();
    run(line);
    assert.ok(performance.now() - start < 3000, line.slice(0, 30));
  }
  assert.equal(out('echo ok'), 'ok\n');
});
