#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { MAIN_ENTRY, readEntry, verifyIntegrity, appendEntry, restoreHeader, hashFile, sha256 } = require('./lib/asar.cjs');
const { VERSION, MARKER, MAX_RELOADS, WINDOW_MS, patchMainSource } = require('./lib/patch.cjs');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ASAR = 'D:\\DeepSeek Harness\\resources\\app.asar';
const SUPPORTED_ORIGINALS = {
  '70bd4320625b0237c1842e571d10aedfa1cd174e07c5a97555c345916e5ba5ab': '0.3.0-rc.5 / lib/main.js',
};

function parseArgs(argv) {
  const opts = { command: 'status', json: false };
  const args = argv.slice();
  if (args[0] && !args[0].startsWith('--')) opts.command = args.shift();
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--json') opts.json = true;
    else if (args[i] === '--asar') opts.asar = args[++i];
    else if (args[i] === '--app-dir') opts.appDir = args[++i];
    else if (args[i] === '--help' || args[i] === '-h') opts.command = 'help';
    else throw new Error('unknown argument: ' + args[i]);
  }
  return opts;
}

function paths(opts) {
  const appDir = opts.appDir || process.env.DSH_DESKTOP_APP_DIR || path.dirname(path.dirname(opts.asar || DEFAULT_ASAR));
  const asar = path.resolve(opts.asar || process.env.DSH_DESKTOP_ASAR || path.join(appDir, 'resources', 'app.asar'));
  const stateDir = path.resolve(process.env.DSH_RENDERER_AUTORELOAD_DIR || path.join(os.homedir(), '.dsh', 'renderer-autoreload'));
  return { asar, stateDir, meta: path.join(stateDir, 'installation.json'), backup: path.join(stateDir, 'main.original.js'), status: path.join(stateDir, 'status.json'), events: path.join(stateDir, 'events.jsonl') };
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function readTail(file, lines = 6) {
  try {
    const all = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).filter(Boolean);
    return all.slice(-lines).map((line) => { try { return JSON.parse(line); } catch { return { event: 'unparsed', raw: line.slice(0, 200) }; } });
  } catch { return []; }
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

function inspectState(p) {
  if (!fs.existsSync(p.asar)) throw new Error('app.asar not found: ' + p.asar);
  const { buffer, entry } = readEntry(p.asar, MAIN_ENTRY);
  const text = buffer.toString('utf8');
  const marker = text.match(/\/\* dsh-renderer-autoreload:([0-9.]+) \*\//);
  const mainSha256 = sha256(buffer);
  const meta = readJson(p.meta);
  const status = readJson(p.status);
  let state;
  if (marker) state = meta && meta.mainEntry === MAIN_ENTRY && meta.patchedMainSha256 === mainSha256 ? 'patched' : 'patched-unmanaged';
  else if (meta && meta.originalMainSha256 === mainSha256) state = 'original';
  else if (SUPPORTED_ORIGINALS[mainSha256]) state = 'original-supported';
  else state = 'unknown';
  const active = !!(status && pidAlive(status.pid));
  return {
    asar: p.asar, mainEntry: MAIN_ENTRY, mainSize: entry.size, mainSha256,
    patchState: state, installedVersion: marker ? marker[1] : null, expectedVersion: VERSION,
    archiveMtime: fs.statSync(p.asar).mtime.toISOString(),
    installation: meta,
    runtime: status ? { activeProcessAlive: active, ...status } : null,
    recentEvents: readTail(p.events),
  };
}

function printStatus(info, opts) {
  if (opts.json) { console.log(JSON.stringify(info, null, 2)); return; }
  const stateText = {
    patched: `已安装 v${info.installedVersion}，主进程模块已就位`,
    'patched-unmanaged': '存在补丁标记，但与安装记录不匹配（可能被其他方式修改）',
    original: '当前为原版 main.js（补丁未安装，或已回滚）',
    'original-supported': '当前为受支持的原版 main.js（补丁未安装）',
    unknown: '未知/已更新的 main.js，本工具不会擅自修改',
  }[info.patchState];
  console.log('程序 asar : ' + info.asar);
  console.log('main.js   : ' + info.mainSize + ' bytes  sha256=' + info.mainSha256.slice(0, 16) + '…');
  console.log('补丁状态  : ' + stateText);
  const rt = info.runtime;
  if (!rt) {
    console.log('运行状态  : 尚无原生恢复模块的运行记录（重启 DSH 后生效）');
  } else {
    console.log(`运行状态  : engine=${rt.engine} v${rt.version} pid=${rt.pid} alive=${rt.activeProcessAlive} state=${rt.state} updated=${rt.updatedAt}`);
    console.log(`近期统计  : 本次主进程以来崩溃 ${rt.crashesThisRun} 次；60 秒窗口内 ${rt.recentCrashCount}/${rt.maxReloadsInWindow}；上次恢复 ${rt.lastReload ? JSON.stringify(rt.lastReload) : '无'}；上次就绪 ${rt.lastReady ? rt.lastReady.at : '无'}`);
  }
  if (info.patchState === 'patched' && (!rt || rt.version !== info.installedVersion || !rt.activeProcessAlive)) {
    console.log('提示      : 磁盘补丁已就位，但当前运行的主进程还没加载它；退出并重新打开 DSH 一次即可。');
  }
  if (info.patchState === 'patched' && rt && rt.version === info.installedVersion && rt.activeProcessAlive) {
    console.log('提示      : 原生自动恢复模块正在当前主进程中运行；无需任何模拟点击。');
  }
  if (info.recentEvents.length) {
    console.log('近期事件  :');
    for (const e of info.recentEvents.slice(-5)) console.log('  ' + e.at + '  ' + e.event + (e.reason ? '  ' + e.reason : '') + (e.elapsedMs !== undefined ? '  ' + e.elapsedMs + 'ms' : ''));
  }
}

async function install(p, opts) {
  const { buffer: current, entry } = readEntry(p.asar, MAIN_ENTRY);
  const text = current.toString('utf8');
  const existing = inspectState(p);
  if (existing.patchState === 'patched') return { changed: false, message: `v${existing.installedVersion} 已经安装，无需重复写入。`, info: existing };
  if (existing.patchState === 'patched-unmanaged') throw new Error('现有补丁标记与安装记录不一致；为避免破坏未知补丁，停止安装。');
  if (!SUPPORTED_ORIGINALS[existing.mainSha256]) {
    throw new Error('此 main.js 不在已验证版本列表中（sha256=' + existing.mainSha256 + '）。DSH 可能已升级，需要先适配/测试新版本，未修改任何文件。');
  }
  if (Buffer.byteLength(text, 'utf8') !== current.length) throw new Error('main.js is not valid UTF-8');
  const patchedText = patchMainSource(text);
  const patched = Buffer.from(patchedText, 'utf8');
  fs.mkdirSync(p.stateDir, { recursive: true });
  const archiveBefore = await hashFile(p.asar);
  // Back up the exact original bytes before touching the archive.
  fs.writeFileSync(p.backup, current);
  if (sha256(fs.readFileSync(p.backup)) !== existing.mainSha256) throw new Error('original main.js backup verification failed');
  // The desktop app keeps app.asar open on Windows, which makes renaming a rebuilt archive
  // fail with EPERM. Patch in place instead: append the new main.js and redirect only its
  // directory entry. See lib/asar.cjs:appendEntry for the transaction/rollback details.
  const result = await appendEntry({
    sourcePath: p.asar, entryPath: MAIN_ENTRY, replacement: patched,
    expectedSourceSha256: archiveBefore, expectedOriginalSha256: existing.mainSha256, stateDir: p.stateDir,
  });
  const verified = readEntry(p.asar, MAIN_ENTRY);
  if (!verified.buffer.equals(patched)) throw new Error('post-install main.js verification failed');
  const meta = {
    product: 'dsh-renderer-autoreload', version: VERSION, mainEntry: MAIN_ENTRY,
    originalMainSha256: existing.mainSha256, originalMainSize: current.length, originalArchiveSha256: archiveBefore,
    originalArchiveSize: result.originalSize, originalMainOffset: String(entry.offset),
    patchedMainSha256: sha256(patched), patchedMainSize: patched.length, patchedMainOffset: result.newEntryOffset,
    patchedArchiveSize: result.archiveSize, patchedArchiveSha256: result.archiveSha256, installMode: result.mode,
    sourceLabel: SUPPORTED_ORIGINALS[existing.mainSha256], installedAt: new Date().toISOString(), asar: p.asar,
  };
  fs.writeFileSync(p.meta, JSON.stringify(meta, null, 2) + '\n');
  const info = inspectState(p);
  return { changed: true, message: `已安装到 app.asar（原地追加，不需替换正在使用的归档）；改写后的 main.js 完整性校验通过。`, info };
}

async function rollback(p, opts) {
  const info = inspectState(p);
  const meta = info.installation;
  if (info.patchState === 'original' || info.patchState === 'original-supported') {
    return { changed: false, message: '当前 app.asar 已是原版 main.js，无需回滚。', info };
  }
  if (!meta || info.patchState !== 'patched') throw new Error('无法安全回滚：当前 main.js 与安装记录不匹配。');
  if (info.mainSha256 !== meta.patchedMainSha256) throw new Error('无法安全回滚：当前 main.js 不是本工具安装的那一份。');
  if (!fs.existsSync(p.backup)) throw new Error('缺少原始 main.js 备份：' + p.backup);
  const original = fs.readFileSync(p.backup);
  if (sha256(original) !== meta.originalMainSha256) throw new Error('原始 main.js 备份校验失败');
  const before = await hashFile(p.asar);
  const result = await restoreHeader({
    sourcePath: p.asar, stateDir: p.stateDir, expectedPatchedMainSha256: meta.patchedMainSha256,
    expectedOriginalMainSha256: meta.originalMainSha256, expectedOriginalArchiveSha256: meta.originalArchiveSha256,
  });
  const verify = readEntry(p.asar, MAIN_ENTRY);
  if (sha256(verify.buffer) !== meta.originalMainSha256) throw new Error('post-rollback verification failed');
  fs.writeFileSync(p.meta, JSON.stringify({ ...meta, rolledBackAt: new Date().toISOString(), rollbackArchiveSha256: result.archiveSha256, rollbackArchiveSize: result.archiveSize }, null, 2) + '\n');
  try { fs.unlinkSync(p.status); } catch {}
  try { fs.unlinkSync(p.events); } catch {}
  const after = inspectState(p);
  return { changed: true, message: '已回滚为原版 main.js；重启后不再自动恢复 renderer。', info: after };
}

function help() {
  console.log([
    'DSH Renderer Autoreload v' + VERSION,
    '用法: node apply.mjs <status|install|rollback|doctor> [--json] [--asar <path>]',
    '  status    查看 asar 是否为补丁版、当前主进程是否已加载、最近恢复事件',
    '  install   校验 rc.5 原版 main.js 后安装原生 reload 补丁（需要重启 DSH 一次才生效）',
    '  rollback  从备份恢复原版 main.js',
    '  doctor    检查归档完整性、安装记录和运行状态',
  ].join('\n'));
}

async function doctor(p) {
  const verification = verifyIntegrity(p.asar);
  const info = inspectState(p);
  const ok = verification.checked > 0 && verification.failures.length === 0;
  if (!ok) process.exitCode = 1;
  return { integrityOk: ok, checked: verification.checked, failures: verification.failures, info };
}

const opts = parseArgs(process.argv.slice(2));
if (opts.command === 'help') { help(); process.exit(0); }
const p = paths(opts);
try {
  if (opts.command === 'status') {
    const info = inspectState(p);
    printStatus(info, opts);
  } else if (opts.command === 'install') {
    const result = await install(p, opts);
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else { console.log(result.message); console.log(''); printStatus(result.info, opts); }
  } else if (opts.command === 'rollback') {
    const result = await rollback(p, opts);
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else { console.log(result.message); console.log(''); printStatus(result.info, opts); }
  } else if (opts.command === 'doctor') {
    const result = await doctor(p);
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else { console.log('归档完整性: ' + (result.integrityOk ? '通过' : '失败') + '（校验 ' + result.checked + ' 个条目）'); for (const f of result.failures.slice(0, 10)) console.log('  ' + f); console.log(''); printStatus(result.info, opts); }
  } else throw new Error('unknown command: ' + opts.command);
} catch (error) {
  if (opts.json) console.log(JSON.stringify({ ok: false, error: error.message, code: error.code || null }, null, 2));
  else console.error('错误: ' + error.message);
  process.exitCode = 1;
}
