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

test('千回くらい繰り返すスクリプトは、止めない', () => {
  for (const line of ['for n in $(seq 1 1500); do echo $n >> list; done; wc -l < list', 'for n in $(seq 1 1500); do basename /x/$n.txt .txt; done | tail -n 1', 'n=0; while [ $n -lt 3000 ]; do n=$((n + 1)); done; echo $n']) {
    const { data: { sessionId } } = runtime.createSession('s', 1);
    const { code, data } = runtime.execute(sessionId, 0, line);
    assert.equal(code, 'OK', line);
    assert.match(data.stdout, /^(1500|3000)\n$/);
  }
});
test('何百個もファイルを作っては消しても、操作を断らない。判定に使う記録は残る', () => {
  const tasks = { t: { id: 'all', kind: 'all', conditions: [{ id: 'stay', kind: 'removed_only_within', roots: ['/home/mio/work'] }, { id: 'order', kind: 'happened_before', first: { event: 'groupadd', target: 'one' }, then: { event: 'groupadd', target: 'two' } }] } };
  const long = createRuntime({ scenarios: [{ id: 's', version: 1, cwd: '/home/mio/work', directories: ['/home/mio/work'], files: { '/home/mio/keep': 'x\n' }, system: { users: [{ name: 'mio', uid: 1000, groups: ['sudo'] }] }, tasks }], system: linux });
  const { revision: first, data: { sessionId } } = long.createSession('s', 1);
  let revision = first;
  const run = line => { const done = long.execute(sessionId, revision, line); assert.equal(done.code, 'OK', `${line}: ${done.subject}`); assert.equal(done.data.exitCode, 0, done.data.stderr); revision = done.revision; };
  const unmet = () => long.evaluate(sessionId, 't').data.unmetConditionIds;
  run('sudo groupadd one; sudo groupadd two');
  const churn = mark => { for (let n = 0; n < 1200; n += 1) run(`echo ${n} > ${mark}${n}; rm ${mark}${n}`); };
  churn('a');
  assert.deepEqual(unmet(), []);
  run('rm ~/keep');
  churn('b');
  assert.deepEqual(unmet(), ['stay']);
  const { data: saved } = long.snapshot(sessionId);
  assert.equal(long.restore(saved).code, 'OK');
});
test('大きさの上限に当たったら、理由を示す', () => {
  const { data: { sessionId } } = runtime.createSession('s', 1);
  const { code, subject } = runtime.execute(sessionId, 0, 'cat a a > b');
  assert.equal(code, 'LIMIT_EXCEEDED');
  assert.match(subject, /\/home\/mio\/b が大きすぎます/);
});
