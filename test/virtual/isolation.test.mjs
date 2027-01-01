import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../src/virtual');
const sources = readdirSync(root, { recursive: true }).filter(name => name.endsWith('.mjs'));

test('src/virtual は、ホストの機能を読み込まず、参照もしない', () => {
  assert.ok(sources.length > 10);
  for (const name of sources) {
    const file = join(root, name);
    const code = readFileSync(file, 'utf8');
    for (const [, target] of code.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
      assert.ok(target.startsWith('.') && resolve(dirname(file), target).startsWith(root + sep), `${name}: ${target}`);
    }
    const plain = code.replace(/^\s*\/\/.*$/gm, '');
    // git.mjs の fetch(state, …) は、模擬 Git のサブコマンドの定義。
    const host = /\b(process|require|globalThis|window|document|XMLHttpRequest|WebSocket|Worker|eval|Function|localStorage|indexedDB|setTimeout|Date|Math\.random|import\s*\()\b|(?<![.\w])fetch\((?!state)/;
    assert.equal(host.exec(plain)?.[0], undefined, name);
  }
});
