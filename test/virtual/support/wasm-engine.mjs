// ブラウザーと同じ SQLite WASM を、Node.js で使う。
import { readFileSync } from 'node:fs';
import { createWasmEngine, ENGINE_LIMITS } from '../../../src/virtual/db/engine-wasm.mjs';

const wasm = readFileSync(new URL('../../../src/virtual/db/vendor/sqlite3.wasm', import.meta.url));
export const loadEngine = (limits = {}) => createWasmEngine({ wasm, now: () => performance.now(), limits: { ...ENGINE_LIMITS, ...limits } });
export const wasmEngine = await loadEngine();
