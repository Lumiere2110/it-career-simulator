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

async function verifyOfficeFallback(evaluate) {
  const fallback = await evaluate(`(() => ({
    stageHidden: document.querySelector('#office-stage').classList.contains('hidden'),
    noticeVisible: !document.querySelector('#office-fallback').classList.contains('hidden'),
    facilitiesDisabled: Array.from(document.querySelectorAll('[data-go-fac]')).every(button => button.disabled),
    pcFocused: document.activeElement.id === 'office-open-pc',
  }))()`);
  assert.deepEqual(fallback, {
    stageHidden: true,
    noticeVisible: true,
    facilitiesDisabled: true,
    pcFocused: true,
  });
  const workspaceAvailable = await evaluate(`(() => {
    document.querySelector('#office-open-pc').click();
    return !document.querySelector('#desktop-view').classList.contains('hidden') &&
      Boolean(document.querySelector('[data-win-app="tasks"] #app'));
  })()`);
  assert.equal(workspaceAvailable, true);
}

async function playOffice(evaluate, input) {
  const canvas = await evaluate(`(() => {
    const bounds = document.querySelector('#office-canvas').getBoundingClientRect();
    return { x: Math.floor(bounds.x + bounds.width / 2), y: Math.floor(bounds.y + bounds.height / 2) };
  })()`);
  await input.click(canvas);
  for (let attempt = 0; attempt < 30; attempt++) {
    if (await evaluate('document.pointerLockElement?.id === "office-canvas"')) break;
    await delay(50);
  }
  const locked = await evaluate('document.pointerLockElement?.id === "office-canvas"');
  assert.ok(locked, 'Pointer Lock unavailable: ' + JSON.stringify(await evaluate('({focused: document.hasFocus(), visibility: document.visibilityState, active: document.activeElement.id, hit: document.elementFromPoint(' + canvas.x + ',' + canvas.y + ')?.id})')));
  await input.move({ x: canvas.x + 55, y: canvas.y + 18 });
  await input.hold('s', 300);
  await input.key('Escape');
  for (let attempt = 0; attempt < 30; attempt++) {
    if (await evaluate('document.pointerLockElement === null')) break;
    await delay(50);
  }
  assert.equal(await evaluate('document.pointerLockElement === null'), true);
}

export async function runProductionOfficeContract({ navigate, evaluate, preload, input }) {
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
    const startGame = `(() => {
      const button = [...document.querySelectorAll('#title-view button')]
        .find(element => element.textContent.trim() === '新規ゲーム');
      if (!button) return false;
      button.click();
      return true;
    })()`;
    async function openNewGame() {
      await navigate(url);
      if (process.env.OFFICE_PROFILE || input) await delay(800);
      for (let attempt = 0; attempt < 50; attempt++) {
        if (await evaluate(startGame)) return;
        await delay(100);
      }
      assert.fail('Production title screen did not start a new game');
    }
    await openNewGame();
    assert.equal(await evaluate('Boolean(document.querySelector("#office-canvas").getContext("webgl2"))'), true);
    if (process.env.OFFICE_PROFILE || input) await delay(1000);
    if (input) {
      await evaluate('document.title = "ITCS Office Playtest"');
      for (let attempt = 0; attempt < 30 && !await evaluate('document.hasFocus()'); attempt++) await delay(500);
      await playOffice(evaluate, input);
      await evaluate('document.title = "IT Career Simulator"');
    }
    if (process.env.OFFICE_PROFILE || input) {
      console.log('PRODUCTION_OFFICE_STARTUP:', JSON.stringify(await evaluate(
        'performance.getEntriesByType("measure").filter(entry => entry.name.startsWith("office-")).map(entry => [entry.name, Math.round(entry.duration)])',
      )));
    }
    await verifyOfficeDesktopRoundTrip(evaluate);
    await preload(`(() => {
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (...args) {
        return this.id === 'office-canvas' ? null : getContext.apply(this, args);
      };
    })()`);
    await openNewGame();
    await verifyOfficeFallback(evaluate);
  } finally {
    server.kill();
  }
}
