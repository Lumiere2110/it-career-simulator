import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { catalogText } from '../tools/catalog.mjs';
import { buildCatalog } from './support/catalog.mjs';

test('教材カタログは、ゲームの教材と一致する', async () => {
  const saved = (await readFile(new URL('../docs/CATALOG.md', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
  assert.equal(saved, await catalogText(), 'node tools/catalog.mjs を動かしてください');
});
test('業務の ID は重ならず、前提の業務はすべて存在する', async () => {
  const { tasks } = (await buildCatalog()).practical;
  const ids = tasks.map(task => task.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const task of tasks) for (const id of task.prerequisites) assert.ok(ids.includes(id), `${task.id} → ${id}`);
});
