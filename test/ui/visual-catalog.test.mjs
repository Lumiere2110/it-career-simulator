import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { loadVisualCatalog } from '../../src/ui/visual-learning/catalog.mjs';
import { createVisualLessonSession } from '../../src/ui/visual-learning/engine.mjs';

test('the production loader isolates broken, unsafe and missing visual lessons', async () => {
  const valid = JSON.parse(await readFile(new URL('../../assets/ui/visual-lessons/prog-variables-ref.json', import.meta.url)));
  const bodies = {
    'index.json': JSON.stringify({ schemaVersion: 1, lessons: [
      'good.json', 'bad.json', 'danger.json', 'missing.json', '../other.json', 'duplicate.json',
    ] }),
    'good.json': JSON.stringify(valid), 'duplicate.json': JSON.stringify(valid),
    'bad.json': '{', 'danger.json': JSON.stringify(valid).replace('"initialState":{', '"initialState":{"__proto__":{},'),
  };
  const requests = [];
  const fetchFixture = async url => {
    requests.push(url);
    const body = bodies[url.split('/').at(-1)];
    return { ok: body !== undefined, text: async () => body };
  };
  const lessons = await loadVisualCatalog(fetchFixture);
  assert.deepEqual(lessons.map(lesson => lesson.id), [valid.id]);
  assert.equal(requests.some(path => path.includes('..')), false);
  assert.deepEqual(await loadVisualCatalog(async () => { throw new Error('offline'); }), []);
  assert.equal(createVisualLessonSession(lessons[0]).getSnapshot().currentStep.caption, valid.steps[0].caption);
});
