// ゲームのサーバーは、決めたファイルだけを配信する。共通部品から新しいファイルを読み込むと、画面が起動しなくなる。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { test } from 'node:test';

const read = path => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');

test('ゲームが配信する部品は、配信されるファイルだけを読み込む', () => {
  const served = new Set(read('serve.mjs').match(/(?<=')[\w./-]+\.mjs(?=')/g).map(path => path.replace(/^\//, '')));
  const own = [...served].filter(path => path.startsWith('src/virtual/'));
  assert.ok(own.length > 10);
  for (const path of own) {
    for (const [, target] of read(path).matchAll(/^(?:import|export)\b[^;]*?from '([^']+)'/gm)) {
      const needed = posix.join(posix.dirname(path), target);
      assert.ok(served.has(needed), `${path} → ${needed}`);
    }
  }
});
