import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

// Run after starting a new game and before beginning the training flow.
// evaluate(expression) returns a JSON-compatible result in the production page.
export async function verifyOfficeDesktopRoundTrip(evaluate) {
  assert.equal(await evaluate('document.activeElement.id'), 'office-canvas');

  const desktop = await evaluate(`(() => {
    document.querySelector('#office-open-pc').click();
    return {
      visible: !document.querySelector('#desktop-view').classList.contains('hidden'),
      officeHidden: document.querySelector('#office-view').classList.contains('hidden'),
      focusInsideDesktop: document.querySelector('#desktop-view').contains(document.activeElement),
    };
  })()`);
  assert.deepEqual(desktop, { visible: true, officeHidden: true, focusInsideDesktop: true });

  const roundTrip = await evaluate(`(() => {
    const tasks = document.querySelector('[data-win-app="tasks"]');
    const workspace = document.querySelector('#app');
    if (!tasks?.contains(workspace)) throw new Error('Missing production task workspace');
    const canvas = document.querySelector('#office-canvas');
    document.querySelector('#desktop-to-office').click();
    const focusOnReturn = document.activeElement === canvas;
    const desktopHidden = document.querySelector('#desktop-view').classList.contains('hidden');
    document.querySelector('#office-open-pc').click();
    return {
      focusOnReturn,
      desktopHidden,
      sameTaskWindow: document.querySelector('[data-win-app="tasks"]') === tasks,
      sameWorkspace: tasks.contains(workspace),
      sameCanvas: document.querySelector('#office-canvas') === canvas,
    };
  })()`);
  assert.deepEqual(roundTrip, {
    focusOnReturn: true,
    desktopHidden: true,
    sameTaskWindow: true,
    sameWorkspace: true,
    sameCanvas: true,
  });
  await evaluate('document.querySelector("#desktop-to-office").click()');
}

export async function runProductionOfficeContract({ navigate, evaluate }) {
  const server = spawn(process.execPath, [fileURLToPath(new URL('../../serve.mjs', import.meta.url))], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  try {
    const output = await Promise.race([
      once(server.stdout, 'data', { signal: AbortSignal.timeout(5000) }),
      once(server, 'exit').then(([code]) => { throw new Error('Production server exited: ' + code); }),
    ]);
    const url = String(output[0]).trim();
    assert.equal(url, 'http://127.0.0.1:4173/');
    await navigate(url);
    const startGame = `(() => {
      const button = [...document.querySelectorAll('#title-view button')]
        .find(element => element.textContent.trim() === '新規ゲーム');
      if (!button) return false;
      button.click();
      return true;
    })()`;
    let started = false;
    for (let attempt = 0; attempt < 50 && !started; attempt++) {
      started = await evaluate(startGame);
      if (!started) await delay(100);
    }
    assert.ok(started, 'Production title screen did not start a new game');
    await verifyOfficeDesktopRoundTrip(evaluate);
  } finally {
    server.kill();
  }
}
