// DB 業務の研修。実演の SQL はすべて動き、練習は正しい SQL だけを合格にする。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { STUDY_DB } from '../src/content/study-db.mjs';
import { buildCatalog } from './support/catalog.mjs';

const pack = (await buildCatalog()).practical;

test('実演は、失敗を見せる場面だけが失敗し、ほかはすべて動く', async () => {
  for (const [id, lesson] of Object.entries(STUDY_DB)) {
    const frames = await pack.practice.get(id).frames();
    assert.equal(frames.length, lesson.demo.length, id);
    lesson.demo.forEach((step, i) => { if (step.sql) assert.equal(frames[i].output.some(item => item.failed), step.fails === true, `${id} 実演 ${i + 1}`); });
  }
});

test('練習は、正しい SQL で進み、最初の SQL や空欄では進まない', async () => {
  for (const [id, lesson] of Object.entries(STUDY_DB)) for (const [step, item] of lesson.guided.entries()) {
    if (!item.expect) continue;
    const practice = pack.practice.get(id);
    const at = { ...practice.create(), stage: 'guided', step };
    const answer = async sql => (await practice.act(at, { type: 'operate', name: 'sql', args: [sql] })).events[0].text;
    assert.equal(await answer(item.expect), item.praise, id);
    assert.notEqual(await answer(item.start), item.praise, id);
    assert.notEqual(await answer('SELECT 1'), item.praise, id);
  }
});

test('自由入力の業務は、形の壊れた作業内容を受け取っても、例外を出さずに不合格にする', () => {
  for (const [id, { evaluate }] of pack.sqlWork) for (const text of ['', '{', 'null', '[]', '{"filter":1}', 'x'.repeat(40_000)]) assert.equal(evaluate(text, false).passed, false, id);
});
