'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { patchMainSource, VERSION, MARKER, MAX_RELOADS } = require('../lib/patch.cjs');
const { readEntry } = require('../lib/asar.cjs');

const ORIGINAL_HANDLER = [
  '\t\twindow.webContents.on("render-process-gone", (_event, details) => {',
  '\t\t\ttextures.reset().catch((error) => {',
  '\t\t\t\tconsole.error("Shared texture cleanup failed", error);',
  '\t\t\t});',
  '\t\t\tnavigation = void 0;',
  '\t\t\tif (!quitting && !window.isDestroyed() && details.reason !== "clean-exit") reportFatal(/* @__PURE__ */ new Error(`Desktop renderer exited: ${details.reason}`), "renderer");',
  '\t\t});',
].join('\n');
const FIXTURE = 'function createMainWindow() {\n\t\tconst window = makeWindow();\n' + ORIGINAL_HANDLER + '\n\t\treturn window;\n\t}\n';

function makeRuntime(t) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-renderer-autoreload-test-'));
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  process.env.DSH_RENDERER_AUTORELOAD_DIR = stateDir;
  t.after(() => { delete process.env.DSH_RENDERER_AUTORELOAD_DIR; });
  const patched = patchMainSource(FIXTURE);
  const start = patched.indexOf('\t\t' + MARKER);
  const end = patched.indexOf('\n\t\treturn window;');
  const snippet = patched.slice(start, end);
  const listeners = new Map();
  let reloads = 0;
  const timers = [];
  const webContents = {
    on(event, fn) { listeners.set(event, fn); },
    reload() { reloads++; listeners.get('did-finish-load')(); },
    isDestroyed() { return false; },
  };
  const window = { webContents, isDestroyed: () => false };
  const state = {
    window, quitting: false, navigation: { route: '/session' }, fatal: null, textureResets: 0,
    textures: { reset() { state.textureResets++; return Promise.resolve(); } },
    reportFatal(error, source) { state.fatal = { error, source }; },
    setTimeout(fn, ms) { timers.push({ fn, ms }); return timers.length; },
    clearTimeout(id) { if (timers[id - 1]) timers[id - 1].cancelled = true; },
    process, console, Date, JSON, Math, String, Error,
  };
  vm.createContext(state);
  vm.runInContext(snippet, state, { filename: 'patched-renderer-handler.js' });
  function crash(reason = 'crashed', exitCode = 5) { listeners.get('render-process-gone')({}, { reason, exitCode }); }
  function flush() {
    for (;;) {
      const next = timers.find((timer) => !timer.ran && !timer.cancelled);
      if (!next) break;
      next.ran = true;
      next.fn();
    }
  }
  function events() { return fs.readFileSync(path.join(stateDir, 'events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse); }
  function status() { return JSON.parse(fs.readFileSync(path.join(stateDir, 'status.json'), 'utf8')); }
  return { state, stateDir, crash, flush, events, status, timers, reloads: () => reloads, listeners };
}

test('fixture matches the installed rc.5 original and patches to valid JavaScript', () => {
  const asar = 'D:\\DeepSeek Harness\\resources\\app.asar';
  if (!fs.existsSync(asar)) return;
  const { buffer } = readEntry(asar, 'lib/main.js');
  const original = buffer.toString('utf8');
  if (original.includes(MARKER)) return; // already installed; unit tests still use the fixture
  const patched = patchMainSource(original);
  assert.ok(patched.includes(MARKER));
  assert.ok(!patched.includes('new Error(`Desktop renderer exited: ${details.reason}`), "renderer");\n\t\t});'));
  assert.equal((patched.match(/render-process-gone/g) || []).length, (original.match(/render-process-gone/g) || []).length);
  assert.throws(() => patchMainSource(patched), /already patched/);
});

test('a crashed renderer is reloaded natively with only a renderer reload', (t) => {
  const rt = makeRuntime(t);
  rt.crash('crashed', 5);
  assert.equal(rt.state.textureResets, 1);
  assert.equal(rt.state.navigation, undefined);
  assert.equal(rt.reloads(), 0, 'reload is delayed, not synchronous in the crash event');
  assert.equal(rt.timers.at(-1).ms, 300);
  assert.equal(rt.status().state, 'reload-scheduled');
  assert.equal(rt.state.fatal, null);
  rt.flush();
  assert.equal(rt.reloads(), 1);
  assert.equal(rt.state.fatal, null);
  assert.equal(rt.status().state, 'recovered');
  assert.equal(rt.status().lastCrash.reason, 'crashed');
  assert.equal(rt.status().crashesThisRun, 1);
  const ev = rt.events().map((e) => e.event);
  assert.deepEqual(ev, ['protection-armed', 'renderer-gone', 'reload-scheduled', 'reload-requested', 'renderer-ready']);
  assert.equal(rt.listeners.has('render-process-gone'), true);
  assert.equal(rt.listeners.has('did-finish-load'), true);
});

test('clean-exit is left alone', (t) => {
  const rt = makeRuntime(t);
  rt.crash('clean-exit', 0);
  assert.deepEqual(rt.events().map((e) => e.event), ['protection-armed']);
  assert.equal(rt.status().state, 'armed');
  assert.equal(rt.timers.length, 0);
});

test('repeated crashes use capped exponential backoff and stop after the safety limit', (t) => {
  const rt = makeRuntime(t);
  const delays = [];
  for (let i = 1; i <= MAX_RELOADS; i++) {
    rt.crash();
    delays.push(rt.timers.at(-1).ms);
    rt.flush();
    assert.equal(rt.reloads(), i);
    assert.equal(rt.state.fatal, null);
  }
  assert.deepEqual(delays, [300, 600, 1200, 2400, 4800, 5000]);
  rt.crash();
  assert.equal(rt.reloads(), MAX_RELOADS);
  assert.match(rt.state.fatal.error.message, /exited repeatedly: crashed \(7 crashes within 60s\)/);
  assert.equal(rt.state.fatal.source, 'renderer');
  assert.equal(rt.status().state, 'gave-up');
  assert.ok(rt.events().some((e) => e.event === 'reload-gave-up'));
});

test('cancelled pending reload does not call reload', (t) => {
  const rt = makeRuntime(t);
  rt.crash();
  rt.state.quitting = true;
  rt.flush();
  assert.equal(rt.reloads(), 0);
  assert.equal(rt.status().state, 'cancelled');
});

test('distribution version and native patch format version are recorded independently', () => {
  assert.equal(require('../package.json').version, '1.1.0');
  assert.equal(VERSION, '1.0.0');
  assert.equal(MARKER, '/* dsh-renderer-autoreload:1.0.0 */');
});
