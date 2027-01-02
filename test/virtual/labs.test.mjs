import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linux } from '../../src/virtual/os/kernel.mjs';
import { LABS } from '../../src/virtual/training/labs.mjs';
import { recordsKind } from '../../src/virtual/training/lesson-records.mjs';
import { createLesson } from '../../src/virtual/training/lesson.mjs';

function open(id) {
  const lesson = createLesson({ ...LABS[id], system: linux, kinds: { 'virtual.records': recordsKind } });
  let state = lesson.create();
  return {
    get state() { return state; },
    async do(action, expected = 'OK') {
      const result = await lesson.act(state, action);
      assert.equal(result.code, expected, JSON.stringify(action));
      state = JSON.parse(JSON.stringify(result.state));
      assert.equal(lesson.valid(state), true);
      return result.events.map(event => event.text ?? event.output ?? event.type).join('\n');
    },
    async demo() { let log = ''; while (state.stage === 'demo') log += await this.do({ type: 'next' }); return log; },
    async submit() { await this.do({ type: 'submit' }); return this.do({ type: 'review' }); },
  };
}
const sh = line => ({ type: 'operate', name: 'command', args: [line] });
const record = (type, extra) => ({ type: 'operate', name: 'act', args: [{ type: 'incident.' + type, ...extra }] });

test('CT-09 の演習: 再現、修正、テストの追加まで進み、手抜きは見つかる', async () => {
  const run = open('CT-09-LAB');
  assert.match(await run.demo(), /OK {3}10[^]*400/);
  assert.match(await run.do(sh('echo "18 400" >> cases.txt')), /正しい値/);
  await run.do(sh("sed -i 's/18 400/18 1000/' cases.txt"));
  assert.equal(run.state.step, 1);
  await run.do(sh("sed -i '/^18/d' cases.txt"));
  assert.match(await run.do(sh('ls')), /プログラムのほうを直そう/);
  await run.do(sh('echo "18 1000" >> cases.txt'));
  await run.do(sh('sed -i s/-gt/-ge/ ticket.sh'));
  assert.equal(run.state.stage, 'solo');
  assert.match(await run.submit(), /5000 円の送料/);
  await run.do(sh("sed -i 's/-gt/-ge/' fee.sh"));
  const second = await run.submit();
  assert.match(second, /1件は直っている/);
  assert.match(second, /直す前の fee.sh でも/);
  await run.do(sh("printf '5000 0\\n4999 500\\n0 error\\n' >> cases.txt; bash test.sh"));
  assert.match(await run.submit(), /再発防止のテストまで/);
});

test('CT-10 の演習: 根拠のない原因と、関係のない記録を指摘する', async () => {
  const run = open('CT-10-LAB');
  await run.demo();
  assert.match(await run.do(record('cause', { cause: 'paper', evidence: ['tea'] })), /記録はないね/);
  await run.do(record('cause', { cause: 'cable', evidence: ['lamp', 'move'] }));
  await run.do(record('resolve', { text: '差し直した', recovery: '試し刷り' }));
  await run.do(record('close', { prevention: '手順に加える' }));
  assert.equal(run.state.stage, 'solo');
  await run.do(record('finding', { text: '413 が出ている', evidence: 'error' }));
  await run.do(record('cause', { cause: 'mail-load', evidence: ['mail', 'error'] }));
  const review = await run.submit();
  assert.match(review, /記録を説明できません[^]*関係のない記録/);
  await run.do(record('mitigate', { text: '前の設定に戻した' }));
  await run.do(record('cause', { cause: 'limit', evidence: ['config', 'error', 'text'] }));
  await run.do(record('resolve', { text: '5MB に直した', recovery: '4MB の画像を送れた' }));
  await run.do(record('close', { prevention: '単位を確かめる検査を足す' }));
  assert.match(await run.submit(), /次の対応を決められる/);
});
