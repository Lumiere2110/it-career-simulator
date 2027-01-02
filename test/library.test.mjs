// 用語集と技術資料。例が本当に動き、関連する業務と用語が実在することを確かめる。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FIELDS, findTerm, GLOSSARY, searchGlossary } from '../src/content/glossary.mjs';
import { HANDBOOK } from '../src/content/handbook.mjs';
import { createTrialShell, runTrialCode } from '../src/core/library-view.mjs';
import { sqlEnvironment } from '../src/core/sql-task.mjs';
import { buildCatalog } from './support/catalog.mjs';
import { wasmEngine } from './virtual/support/wasm-engine.mjs';

const pack = (await buildCatalog()).practical;
const ids = new Set(pack.tasks.map(task => task.id));

test('用語集は 200 語以上で、どの語にも説明、使う場面、例、関連業務がある', () => {
  assert.ok(GLOSSARY.length >= 200);
  assert.equal(new Set(GLOSSARY.map(item => item.term)).size, GLOSSARY.length);
  for (const item of GLOSSARY) {
    for (const key of ['short', 'scene', 'example']) assert.ok(item[key], `${item.term} ${key}`);
    assert.ok(item.tasks.length && item.tasks.every(id => ids.has(id)), `${item.term} ${item.tasks}`);
  }
  assert.ok(FIELDS.every(field => GLOSSARY.some(item => item.field === field)));
});

test('研修に出てくる用語は、すべて用語集から見つかる', () => {
  for (const { pages } of pack.study.values()) for (const page of pages) if (page.kind === 'term') assert.ok(findTerm(page.term), page.term);
});

test('検索は、語の一致を先に出し、分野と業務で絞れる', () => {
  assert.equal(searchGlossary('ブランチ')[0].term, 'ブランチ');
  assert.ok(searchGlossary('ｉｐ アドレス').some(item => item.term === 'IP アドレス'));
  assert.deepEqual(searchGlossary('存在しない言葉'), []);
  assert.ok(searchGlossary('', { task: 'DBE-11' }).every(item => item.tasks.includes('DBE-11')));
});

test('技術資料は 20 テーマで、例、確認問題、用語、関連業務がそろっている', () => {
  assert.equal(HANDBOOK.length, 20);
  for (const theme of HANDBOOK) {
    assert.ok(theme.lead.length && theme.work && theme.differ && theme.trial, theme.id);
    assert.ok(theme.quiz.options.length === 3 && theme.quiz.options.every(item => item.length === 2 && item[1]), theme.id);
    for (const term of theme.terms) assert.ok(GLOSSARY.some(item => item.term === term), `${theme.id} ${term}`);
    for (const id of theme.tasks) assert.ok(ids.has(id), `${theme.id} ${id}`);
  }
});

test('技術資料の例は、画面と同じ方法で動く', () => {
  for (const { id, trial } of HANDBOOK) {
    if (trial.kind === 'shell') { const run = createTrialShell(trial); for (const line of trial.lines) { const { ok, text } = run(line); if (!/^git merge|^git diff/.test(line)) assert.ok(ok, `${id} ${line} ${text}`); } }
    if (trial.kind === 'code') { const { ok, text } = runTrialCode(trial, trial.code); assert.ok(ok, `${id} ${text}`); }
    if (trial.kind === 'sql') { const { output } = sqlEnvironment(wasmEngine, trial.setup).sql('', trial.sql); assert.equal(output.some(item => item.failed), id === 'design', id); }
  }
  const merge = createTrialShell(HANDBOOK.find(item => item.id === 'review').trial);
  const shown = HANDBOOK.find(item => item.id === 'review').trial.lines.map(merge);
  assert.match(shown.at(-1).text, /<<<<<<< /);
});
