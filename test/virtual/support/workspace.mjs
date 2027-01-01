import assert from 'node:assert/strict';
import { createRuntime } from '../../../src/virtual/runtime.mjs';

// リビジョンを追いかけながらコマンドを打つための補助。
export function openWorkspace(scenario, options = {}) {
  const runtime = createRuntime({ scenarios: [scenario], ...options });
  const created = runtime.createSession(scenario.id, scenario.version);
  let id = created.data.sessionId;
  let { revision } = created;
  const call = (name, ...args) => {
    const result = runtime[name](id, revision, ...args);
    revision = result.revision;
    return result;
  };
  const shell = {
    runtime,
    get id() { return id; },
    // 保存して閉じ、復元したセッションで続ける。
    reopen() {
      const saved = runtime.snapshot(id).data;
      runtime.closeSession(id);
      const restored = runtime.restore(saved);
      assert.equal(restored.code, 'OK');
      id = restored.data.sessionId;
    },
    revision: () => revision,
    call,
    try: line => call('execute', line),
    run(line) {
      const result = call('execute', line);
      assert.equal(result.code, 'OK', `${line} → ${result.code} ${result.subject ?? ''}`);
      return result.data.stdout;
    },
    code: line => call('execute', line).code,
    snapshot: () => runtime.snapshot(id).data,
  };
  return shell;
}
