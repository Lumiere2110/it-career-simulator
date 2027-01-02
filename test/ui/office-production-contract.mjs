import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

// Run after starting a new game and before beginning the training flow.
// evaluate(expression) returns a JSON-compatible result in the production page.
export async function verifyOfficeDesktopRoundTrip(evaluate) {
  assert.equal(await evaluate('document.activeElement.id'), 'office-canvas');

  const dialogue = await evaluate(`(() => {
    document.querySelector('#office-mentor').click();
    const panel = document.querySelector('#office-dialogue');
    const visible = !panel.classList.contains('hidden');
    const desktopHidden = document.querySelector('#desktop-view').classList.contains('hidden');
    document.querySelector('#office-dialogue-close').click();
    return { visible, desktopHidden, closed: panel.classList.contains('hidden'), focus: document.activeElement.id };
  })()`);
  assert.deepEqual(dialogue, { visible: true, desktopHidden: true, closed: true, focus: 'office-canvas' });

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
  await evaluate('document.querySelector("[data-go-fac=player_desk]").click()');
  await delay(450);
  await input.key('e');
  for (let attempt = 0; attempt < 30; attempt++) {
    if (await evaluate('!document.querySelector("#desktop-view").classList.contains("hidden")')) break;
    await delay(50);
  }
  assert.equal(await evaluate('!document.querySelector("#desktop-view").classList.contains("hidden")'), true);
  await evaluate('document.querySelector("#desktop-to-office").click()');
  assert.equal(await evaluate('document.activeElement.id'), 'office-canvas');
}

export async function runProductionOfficeContract({ navigate, evaluate, preload, input, activate }) {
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
    const cold = Boolean(process.env.OFFICE_COLD_START);
    const titleDwell = Number(process.env.OFFICE_TITLE_DWELL_MS ?? 0);
    assert.ok(Number.isFinite(titleDwell) && titleDwell >= 0 && titleDwell <= 5000);
    const startGame = `(() => {
      const button = [...document.querySelectorAll('#title-view button')]
        .find(element => element.textContent.trim() === '新規ゲーム');
      if (!button) return false;
      if (performance.getEntriesByName('qa-title-ready').length === 0) performance.mark('qa-title-ready');
      if (${cold} && performance.now() - performance.getEntriesByName('qa-title-ready')[0].startTime < ${titleDwell}) return false;
      performance.mark('qa-new-game-click');
      button.click();
      return true;
    })()`;
    async function openNewGame() {
      await navigate(url);
      if (process.env.OFFICE_PROFILE || input) await delay(800);
      for (let attempt = 0; attempt < 50; attempt++) {
        if (!cold || await evaluate('document.hasFocus() && !document.hidden')) {
          if (await evaluate(startGame)) return;
        } else if (activate) {
          await activate();
        }
        await delay(100);
      }
      assert.fail('Production title screen did not start a new game');
    }
    if (process.env.OFFICE_PROFILE || cold) {
      await preload('(' + installOfficeWebGLProbe.toString() + ')()');
      if (!input && !cold) {
        // Headless Firefox can expose a visible document without desktop focus.
        // Enable rendering for the timing run only; the headed input test uses real focus.
        await preload('document.hasFocus = () => true');
      }
    }
    await openNewGame();
    if (cold) {
      assert.equal(await evaluate('document.hasFocus() && !document.hidden'), true);
      for (let attempt = 0; attempt < 50; attempt++) {
        const sample = await evaluate('window.readOfficeWebGLProbe?.()');
        if (sample) {
          console.log('OFFICE_COLD_DRAW:', JSON.stringify({
            renderMs: Math.round(sample.renderMs),
            navigationToTitleMs: Math.round(sample.navigationToTitleMs),
            titleToOfficeMs: Math.round(sample.titleToOfficeMs),
            clickToOfficeMs: Math.round(sample.clickToOfficeMs),
            shaderPrepMs: sample.shaderPrepMs,
            shaderPrepSubmitMs: sample.shaderPrepSubmitMs,
            shaderPrepBeforeTitle: sample.shaderPrepBeforeTitle,
            shaderPrepStarted: sample.shaderPrepStarted,
            parallelCompileSupported: sample.parallelCompileSupported,
            bufferUploads: sample.groups.geometry?.byMethod.bufferData?.calls ?? 0,
            drawCalls: sample.groups.draws?.calls ?? 0,
            shadowMs: Math.round(sample.shadowMs),
            colorSubmitMs: Math.round(sample.colorSubmitMs),
            syncWebGLMs: Math.round(Object.values(sample.groups).reduce((total, group) => total + group.ms, 0)),
            slowWebGLMethods: Object.values(sample.groups).flatMap(group => Object.entries(group.byMethod))
              .sort((a, b) => b[1].ms - a[1].ms).slice(0, 4)
              .map(([name, data]) => [name, Math.round(data.ms)]),
          }));
          return;
        }
        await delay(100);
      }
      assert.fail('Fresh browser did not render the office');
    }
    assert.equal(await evaluate('Boolean(document.querySelector("#office-canvas").getContext("webgl2"))'), true);
    if (process.env.OFFICE_PROFILE || input) await delay(1000);
    if (input) {
      await evaluate('document.title = "ITCS Office Playtest"');
      for (let attempt = 0; attempt < 30 && !await evaluate('document.hasFocus()'); attempt++) await delay(500);
      await playOffice(evaluate, input);
      await evaluate('document.title = "IT Career Simulator"');
    }
    if (process.env.OFFICE_PROFILE || input) {
      if (process.env.OFFICE_PROFILE) {
        console.log('PRODUCTION_WEBGL_CALLS:', JSON.stringify(await evaluate('window.readOfficeWebGLProbe?.()')));
      }
      console.log('PRODUCTION_OFFICE_STARTUP:', JSON.stringify(await evaluate(
        'performance.getEntriesByType("measure").filter(entry => entry.name.startsWith("office-")).map(entry => [entry.name, Math.round(entry.duration)])',
      )));
    }
    await verifyOfficeDesktopRoundTrip(evaluate);
    if (process.env.OFFICE_PROFILE_REPEATS) {
      const samples = [];
      for (let i = 0; i < 5; i++) {
        await openNewGame();
        let sample;
        for (let attempt = 0; attempt < 50 && !sample; attempt++) {
          sample = await evaluate('window.readOfficeWebGLProbe?.()');
          if (!sample) await delay(100);
        }
        assert.ok(sample, 'Initial office draw did not finish during the benchmark');
        samples.push({
          renderMs: Math.round(sample.renderMs),
          bufferUploads: sample.groups.geometry?.byMethod.bufferData?.calls ?? 0,
          drawCalls: sample.groups.draws?.calls ?? 0,
        });
      }
      console.log('OFFICE_FIRST_DRAW_SERIES:', JSON.stringify(samples));
    }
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

export function installOfficeWebGLProbe() {
  const calls = [];
  const groups = {
    programs: ['compileShader', 'linkProgram', 'getProgramParameter', 'getShaderParameter', 'getActiveUniform', 'getActiveAttrib', 'getUniformLocation', 'useProgram'],
    textures: ['texImage2D', 'texSubImage2D', 'texStorage2D', 'generateMipmap'],
    geometry: ['bufferData', 'bufferSubData', 'vertexAttribPointer'],
    renderTargets: ['renderbufferStorage', 'framebufferTexture2D', 'framebufferRenderbuffer'],
    draws: ['drawElements', 'drawElementsInstanced', 'drawArrays', 'drawArraysInstanced', 'clear'],
  };
  let first;
  const categories = new Map(Object.entries(groups).flatMap(([group, methods]) => methods.map(name => [name, group])));
  const contextPrototype = WebGL2RenderingContext.prototype;
  const methods = new Set();
  for (let proto = contextPrototype; proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
    for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(proto))) {
      if (name !== 'constructor' && typeof descriptor.value === 'function') methods.add(name);
    }
  }
  for (const name of methods) {
    const original = contextPrototype[name];
    const group = categories.get(name) ?? 'other';
    contextPrototype[name] = function (...args) {
      if (first || this.canvas.id !== 'office-canvas') return original.apply(this, args);
      const start = performance.now();
      try {
        return original.apply(this, args);
      } finally {
        calls.push({ group, name, start, duration: performance.now() - start });
      }
    };
  }
  window.readOfficeWebGLProbe = () => {
    first ??= performance.getEntriesByName('office-first-render').at(-1);
    if (!first) return null;
    const summaries = {};
    for (const { group, name, start, duration } of calls) {
      if (start < first.startTime || start >= first.startTime + first.duration) continue;
      const entry = summaries[group] ??= { calls: 0, ms: 0, byMethod: {} };
      const method = entry.byMethod[name] ??= { calls: 0, ms: 0 };
      entry.calls++;
      entry.ms += duration;
      method.calls++;
      method.ms += duration;
    }
    const duration = name => performance.getEntriesByName(name).at(-1)?.duration ?? 0;
    return {
      renderMs: first.duration,
      navigationToTitleMs: performance.getEntriesByName('qa-title-ready').at(-1)?.startTime ?? 0,
      titleToOfficeMs: first.startTime + first.duration - (performance.getEntriesByName('qa-title-ready').at(-1)?.startTime ?? 0),
      clickToOfficeMs: first.startTime + first.duration - (performance.getEntriesByName('qa-new-game-click').at(-1)?.startTime ?? 0),
      shaderPrepMs: Math.round(duration('office-shader-prep')),
      shaderPrepSubmitMs: Math.round(duration('office-shader-prep-submit')),
      shaderPrepBeforeTitle: (performance.getEntriesByName('office-shader-prep-start').at(-1)?.startTime ?? Infinity) <
        (performance.getEntriesByName('qa-title-ready').at(-1)?.startTime ?? 0),
      shaderPrepStarted: performance.getEntriesByName('office-shader-prep-start').length > 0,
      parallelCompileSupported: performance.getEntriesByName('office-parallel-shader-extension').length > 0,
      shadowMs: duration('office-first-shadow'),
      colorSubmitMs: duration('office-first-color-submit'),
      groups: summaries,
    };
  };
}
