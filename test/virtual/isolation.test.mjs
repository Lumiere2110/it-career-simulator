import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../src/virtual');
// browser/ は画面と Worker をつなぐ部分。tools/ は開発用。vendor/ は SQLite の配布物。
const sources = readdirSync(root, { recursive: true }).map(name => name.replaceAll(sep, '/'))
  .filter(name => name.endsWith('.mjs') && !/^(browser|tools|db\/vendor)\//.test(name));

test('src/virtual は、ホストの機能を読み込まず、参照もしない', () => {
  assert.ok(sources.length > 10);
  for (const name of sources) {
    const file = join(root, name);
    const code = readFileSync(file, 'utf8');
    for (const [, target] of code.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
      assert.ok(target.startsWith('.') && resolve(dirname(file), target).startsWith(root + sep), `${name}: ${target}`);
    }
    const plain = code.replace(/^\s*\/\/.*$/gm, '').replace('globalThis.sqlite3ApiConfig =', '')
      // 仮想のサービスやコマンドが表示する英文。
      .replace(/(Main|Killed|by|be) process\b/g, '');
    // git.mjs の fetch(state, …) は、模擬 Git のサブコマンドの定義。
    const host = /\b(process|require|globalThis|window|document|XMLHttpRequest|WebSocket|Worker|eval|Function|localStorage|indexedDB|setTimeout|Date|Math\.random|import\s*\()\b|(?<![.\w])fetch\((?!state)/;
    assert.equal(host.exec(plain)?.[0], undefined, name);
  }
});
