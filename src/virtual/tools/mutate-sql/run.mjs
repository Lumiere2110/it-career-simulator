// 変異のうち、評価に合格してしまうものを並べる。意味が同じ変異（等価）もあるので、残ったものは人が読んで判断する。
//   node src/virtual/tools/mutate-sql/run.mjs [業務 ID...]
import { readFileSync } from 'node:fs';
import { evaluateSql } from '../../training/evaluate.mjs';
import { databaseExtension } from '../../training/evaluate-database.mjs';
import { submissions } from '../../../../test/virtual/support/submissions.mjs';
import { wasmEngine } from '../../../../test/virtual/support/wasm-engine.mjs';
import { mutationsOf } from './mutate.mjs';

const wanted = process.argv.slice(2);
for (const [id, { right }] of Object.entries(submissions)) {
  if ((wanted.length && !wanted.includes(id)) || id === 'DBE-08') continue;
  const cases = JSON.parse(readFileSync(new URL(`../../training/cases/${id}.json`, import.meta.url)));
  const [answer] = right;
  const steps = typeof answer === 'string' ? [[null, answer]] : Object.entries(answer);
  let total = 0;
  const alive = [];
  for (const [step, sql] of steps) for (const { sql: text, label } of mutationsOf(sql)) {
    total += 1;
    const submission = step ? { ...answer, [step]: text } : text;
    if (evaluateSql({ cases, submission, engine: wasmEngine, extension: databaseExtension }).status === 'passed') alive.push(`${step ?? ''} ${label}`);
  }
  console.log(`${id}: ${total} 件中 ${alive.length} 件が合格`);
  alive.forEach(line => console.log('   ' + line.replace(/\s+/g, ' ')));
}
