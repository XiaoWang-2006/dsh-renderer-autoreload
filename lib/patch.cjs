'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const VERSION = '1.0.0';
const MARKER = `/* dsh-renderer-autoreload:${VERSION} */`;
const MAX_RELOADS = 6;
const WINDOW_MS = 60000;

function buildReplacement() {
  const lines = [
    '\t\t' + MARKER,
    '\t\t// Native recovery: reload ONLY the crashed renderer from Electron main.',
    '\t\t// No window is clicked, no input is synthesized, and the host is not restarted.',
    '\t\tconst __dshRendererAutoReload = (() => {',
    '\t\t\tconst fs = process.getBuiltinModule("node:fs");',
    '\t\t\tconst path = process.getBuiltinModule("node:path");',
    '\t\t\tconst os = process.getBuiltinModule("node:os");',
    '\t\t\tconst stateDir = process.env.DSH_RENDERER_AUTORELOAD_DIR || path.join(os.homedir(), ".dsh", "renderer-autoreload");',
    '\t\t\tconst journalPath = path.join(stateDir, "events.jsonl");',
    '\t\t\tconst statusPath = path.join(stateDir, "status.json");',
    `\t\t\tconst MAX_RELOADS = ${MAX_RELOADS};`,
    `\t\t\tconst WINDOW_MS = ${WINDOW_MS};`,
    '\t\t\tconst startedAt = new Date().toISOString();',
    '\t\t\tconst attempts = [];',
    '\t\t\tlet crashesThisRun = 0;',
    '\t\t\tlet reloadTimer = null;',
    '\t\t\tlet lastCrash = null;',
    '\t\t\tlet lastReload = null;',
    '\t\t\tlet lastReady = null;',
    '\t\t\tconst ensureDir = () => { try { fs.mkdirSync(stateDir, { recursive: true }); return true; } catch { return false; } };',
    '\t\t\tconst record = (event, data) => {',
    '\t\t\t\ttry {',
    '\t\t\t\t\tif (!ensureDir()) return;',
    '\t\t\t\t\ttry {',
    '\t\t\t\t\t\tif (fs.statSync(journalPath).size > 1048576) {',
    '\t\t\t\t\t\t\tconst old = fs.readFileSync(journalPath);',
    '\t\t\t\t\t\t\tlet tail = old.subarray(Math.max(0, old.length - 524288));',
    '\t\t\t\t\t\t\tconst nl = tail.indexOf(10);',
    '\t\t\t\t\t\t\tfs.writeFileSync(journalPath, nl >= 0 ? tail.subarray(nl + 1) : tail);',
    '\t\t\t\t\t\t}',
    '\t\t\t\t\t} catch {}',
    '\t\t\t\t\tfs.appendFileSync(journalPath, JSON.stringify({ at: new Date().toISOString(), event, pid: process.pid, ...data }) + "\\n");',
    '\t\t\t\t} catch {}',
    '\t\t\t};',
    '\t\t\tconst writeStatus = (state, extra) => {',
    '\t\t\t\ttry {',
    '\t\t\t\t\tif (!ensureDir()) return;',
    '\t\t\t\t\tfs.writeFileSync(statusPath, JSON.stringify({',
    '\t\t\t\t\t\tversion: "1.0.0", engine: "native-main-process", state, pid: process.pid, startedAt, updatedAt: new Date().toISOString(),',
    '\t\t\t\t\t\tcrashesThisRun, recentCrashCount: attempts.length, maxReloadsInWindow: MAX_RELOADS, windowSeconds: WINDOW_MS / 1000,',
    '\t\t\t\t\t\tlastCrash, lastReload, lastReady, detail: extra || null',
    '\t\t\t\t\t}, null, 2) + "\\n");',
    '\t\t\t\t} catch {}',
    '\t\t\t};',
    '\t\t\tconst onGone = (details) => {',
    '\t\t\t\tconst now = Date.now();',
    '\t\t\t\twhile (attempts.length > 0 && now - attempts[0] >= WINDOW_MS) attempts.shift();',
    '\t\t\t\tattempts.push(now);',
    '\t\t\t\tcrashesThisRun += 1;',
    '\t\t\t\tlastCrash = { at: new Date(now).toISOString(), reason: details.reason, exitCode: details.exitCode };',
    '\t\t\t\trecord("renderer-gone", { reason: details.reason, exitCode: details.exitCode, recentCrashes: attempts.length, crashesThisRun });',
    '\t\t\t\tif (attempts.length > MAX_RELOADS) {',
    '\t\t\t\t\tif (reloadTimer !== null) { clearTimeout(reloadTimer); reloadTimer = null; }',
    '\t\t\t\t\trecord("reload-gave-up", { reason: details.reason, exitCode: details.exitCode, recentCrashes: attempts.length });',
    '\t\t\t\t\twriteStatus("gave-up", { reason: details.reason, exitCode: details.exitCode });',
    '\t\t\t\t\treportFatal(new Error("Desktop renderer exited repeatedly: " + details.reason + " (" + attempts.length + " crashes within " + Math.round(WINDOW_MS / 1000) + "s)"), "renderer");',
    '\t\t\t\t\treturn;',
    '\t\t\t\t}',
    '\t\t\t\tif (reloadTimer !== null) clearTimeout(reloadTimer);',
    '\t\t\t\tconst delayMs = Math.min(300 * Math.pow(2, attempts.length - 1), 5000);',
    '\t\t\t\trecord("reload-scheduled", { delayMs, recentCrashes: attempts.length });',
    '\t\t\t\twriteStatus("reload-scheduled", { delayMs, reason: details.reason });',
    '\t\t\t\treloadTimer = setTimeout(() => {',
    '\t\t\t\t\treloadTimer = null;',
    '\t\t\t\t\tif (quitting || window.isDestroyed() || window.webContents.isDestroyed()) {',
    '\t\t\t\t\t\trecord("reload-cancelled", { reason: "window-or-app-closing" });',
    '\t\t\t\t\t\twriteStatus("cancelled", { reason: "window-or-app-closing" });',
    '\t\t\t\t\t\treturn;',
    '\t\t\t\t\t}',
    '\t\t\t\t\tconst at = new Date().toISOString();',
    '\t\t\t\t\tlastReload = { at, attempt: attempts.length };',
    '\t\t\t\t\trecord("reload-requested", { attempt: attempts.length });',
    '\t\t\t\t\twriteStatus("reloading", { attempt: attempts.length });',
    '\t\t\t\t\ttry {',
    '\t\t\t\t\t\twindow.webContents.reload();',
    '\t\t\t\t\t} catch (error) {',
    '\t\t\t\t\t\trecord("reload-failed", { message: String(error && error.stack || error) });',
    '\t\t\t\t\t\twriteStatus("reload-failed", { message: String(error) });',
    '\t\t\t\t\t\treportFatal(error, "renderer");',
    '\t\t\t\t\t}',
    '\t\t\t\t}, delayMs);',
    '\t\t\t};',
    '\t\t\tconst onLoaded = () => {',
    '\t\t\t\tconst now = Date.now();',
    '\t\t\t\tconst at = new Date(now).toISOString();',
    '\t\t\t\tconst recovered = lastReload !== null && (lastReady === null || Date.parse(lastReady.at) < Date.parse(lastReload.at));',
    '\t\t\t\tlastReady = { at };',
    '\t\t\t\tif (recovered) {',
    '\t\t\t\t\tconst elapsedMs = Math.max(0, now - Date.parse(lastReload.at));',
    '\t\t\t\t\trecord("renderer-ready", { attempt: lastReload.attempt, elapsedMs });',
    '\t\t\t\t\twriteStatus("recovered", { attempt: lastReload.attempt, elapsedMs });',
    '\t\t\t\t} else {',
    '\t\t\t\t\trecord("page-loaded", { initial: lastReload === null });',
    '\t\t\t\t\twriteStatus("protected", {});',
    '\t\t\t\t}',
    '\t\t\t};',
    '\t\t\trecord("protection-armed", { version: "1.0.0" });',
    '\t\t\twriteStatus("armed", { version: "1.0.0" });',
    '\t\t\treturn { onGone, onLoaded };',
    '\t\t})();',
    '\t\twindow.webContents.on("did-finish-load", () => { __dshRendererAutoReload.onLoaded(); });',
    '\t\twindow.webContents.on("render-process-gone", (_event, details) => {',
    '\t\t\ttextures.reset().catch((error) => {',
    '\t\t\t\tconsole.error("Shared texture cleanup failed", error);',
    '\t\t\t});',
    '\t\t\tnavigation = void 0;',
    '\t\t\tif (!quitting && !window.isDestroyed() && details.reason !== "clean-exit") __dshRendererAutoReload.onGone(details);',
    '\t\t});',
  ];
  return lines.join('\n');
}

function findOriginalHandler(source) {
  const open = '\t\twindow.webContents.on("render-process-gone", (_event, details) => {\n';
  const start = source.indexOf(open);
  if (start < 0) throw new Error('Original main-window render-process-gone handler was not found');
  if (source.indexOf(open, start + 1) >= 0) throw new Error('Original handler prefix is ambiguous');
  const anchor = 'reportFatal(/* @__PURE__ */ new Error(`Desktop renderer exited: ${details.reason}`), "renderer");';
  const at = source.indexOf(anchor, start);
  if (at < 0) throw new Error('Original reportFatal call was not found');
  const tail = '\n\t\t});';
  const close = source.indexOf(tail, at);
  if (close < 0) throw new Error('Original handler end was not found');
  const end = close + tail.length;
  return { start, end, text: source.slice(start, end) };
}

function patchMainSource(source) {
  if (typeof source !== 'string') throw new TypeError('source must be a string');
  if (source.includes(MARKER)) throw new Error('main.js is already patched with ' + VERSION);
  const original = findOriginalHandler(source);
  const patched = source.slice(0, original.start) + buildReplacement() + source.slice(original.end);
  if (!patched.includes(MARKER)) throw new Error('marker missing after patch');
  if (patched.includes('new Error(`Desktop renderer exited: ${details.reason}`), "renderer");') &&
      patched.includes('\t\t\tif (!quitting && !window.isDestroyed() && details.reason !== "clean-exit") reportFatal(')) {
    throw new Error('original fatal handler still present');
  }
  // The bundled desktop main is ESM. Parse the exact patched text as an .mjs
  // module without executing it (vm.Script does not accept import statements).
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-renderer-autoreload-syntax-'));
  const tmpFile = path.join(tmpDir, 'main.mjs');
  try {
    fs.writeFileSync(tmpFile, patched, 'utf8');
    const check = spawnSync(process.execPath, ['--check', tmpFile], { encoding: 'utf8', windowsHide: true });
    if (check.status !== 0) throw new Error('patched main.js failed syntax validation: ' + String(check.stderr || check.stdout).trim());
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  return patched;
}

module.exports = { VERSION, MARKER, MAX_RELOADS, WINDOW_MS, patchMainSource, findOriginalHandler };
