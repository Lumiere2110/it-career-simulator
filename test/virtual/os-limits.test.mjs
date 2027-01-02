// 1手の中で重い処理をする命令も、決まった量で止まること。止まった行は、状態を何も変えない。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linux } from '../../src/virtual/os/kernel.mjs';
import { createRuntime } from '../../src/virtual/runtime.mjs';

const runtime = createRuntime({ scenarios: [{ id: 's', version: 1, cwd: '/home/mio', files: { '/home/mio/a': ('a'.repeat(200) + '\n').repeat(300) }, system: { users: [{ name: 'mio', uid: 1000, groups: ['sudo'] }] }, tasks: {} }], system: linux });

const HEAVY = [
  'while true; do :; done', 'f() { f; }; f', 'while true; do echo x >> big; done',
  'x=a; while true; do x=$x$x; done', 'x=$(cat a); while true; do y=${x%%*b}; done', 'x=$(cat a); while true; do echo $x > /dev/null; done',
  'x=$(cat a); while true; do case $x in *b) break;; esac; done', 'x=$(cat a); while true; do [ "$x" = "$x$x" ]; done',
  "awk 'BEGIN{s=\"a\";while(1)s=s s}'", "awk '{while(1)gsub(/a/,\"aa\")}' a", "awk 'BEGIN{s=sprintf(\"%99999999d\",1);print length(s)}'",
  "sed 's/a/&&&&&&&&/g;s/a/&&&&&&&&/g;s/a/&&&&&&&&/g;s/a/&&&&&&&&/g' a | wc -c", "printf '%999999999d' 1",
  'while true; do cat a a a > /dev/null; done', 'while true; do sort a > /dev/null; done', 'while true; do find / > /dev/null; done',
  'while true; do tar -czf t.tgz a; done', 'while true; do sha256sum a > /dev/null; done',
];
for (const line of HEAVY) test(`止まる: ${line}`, () => {
  const { data: { sessionId } } = runtime.createSession('s', 1);
  const before = runtime.snapshot(sessionId).data;
  const started = performance.now();
  assert.equal(runtime.execute(sessionId, 0, line).code, 'LIMIT_EXCEEDED');
  assert.equal(runtime.snapshot(sessionId).data, before);
  assert.ok(performance.now() - started < 10_000);
});

test('上限に当たった次の行は、いつもどおり動く。ふつうの大きさのファイルは扱える', () => {
  const { data: { sessionId } } = runtime.createSession('s', 1);
  runtime.execute(sessionId, 0, 'while true; do :; done');
  assert.equal(runtime.execute(sessionId, 0, "grep -E '(a+)+b' a | wc -l; sort a | uniq -c | awk '{print $1}'; sed 's/a/b/g' a | grep -c b").data.stdout, '0\n300\n300\n');
});
