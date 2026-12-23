import nodeFs from 'node:fs'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'

// Inside the Electron desktop host, `node:fs` is asar-aware and may refuse to
// open the archive itself as a regular file. `original-fs` is Electron's raw
// filesystem module; plain Node (unit tests, CLI probes) falls back to node:fs.
let fs = nodeFs
try {
  fs = createRequire(import.meta.url)('original-fs')
} catch {
  // Not running inside Electron.
}

export const EXPECTED_VERSION = '1.0.0'
export const EXPECTED_MAIN_ENTRY = 'lib/main.js'

const MARKER = /\/\* dsh-renderer-autoreload:([0-9.]+) \*\//
// The original bundled rc.5 main.js hash known to the native patch installer.
const SUPPORTED_ORIGINALS = new Set([
  '70bd4320625b0237c1842e571d10aedfa1cd174e07c5a97555c345916e5ba5ab',
])
const EVENTS_RETURNED = 30
const MAX_EVENT_BYTES = 256 * 1024

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

/** Read one stored file entry from an Electron ASAR archive, read-only. */
export function readArchiveEntry(archivePath, entryPath = EXPECTED_MAIN_ENTRY) {
  const fd = fs.openSync(archivePath, 'r')
  try {
    const head = Buffer.alloc(16)
    if (fs.readSync(fd, head, 0, 16, 0) !== 16) throw new Error('archive header is truncated')
    const outerPayload = head.readUInt32LE(0)
    const headerPickleSize = head.readUInt32LE(4)
    const innerPayload = head.readUInt32LE(8)
    const jsonLength = head.readUInt32LE(12)
    if (outerPayload !== 4) throw new Error('unexpected first pickle size: ' + outerPayload)
    if (headerPickleSize !== innerPayload + 4) throw new Error('unexpected header pickle sizes')
    if (jsonLength > innerPayload - 4) throw new Error('unexpected header JSON length')
    if (jsonLength === 0 || jsonLength > 64 * 1024 * 1024) throw new Error('archive header JSON length is out of range')
    const jsonBuf = Buffer.alloc(jsonLength)
    if (fs.readSync(fd, jsonBuf, 0, jsonLength, 16) !== jsonLength) throw new Error('header JSON is truncated')
    const header = JSON.parse(jsonBuf.toString('utf8'))
    let node = header
    for (const part of entryPath.split('/')) {
      if (!node || !node.files || !Object.prototype.hasOwnProperty.call(node.files, part)) {
        throw new Error('entry not found: ' + entryPath)
      }
      node = node.files[part]
    }
    if (!node || node.unpacked || node.link !== undefined) throw new Error('entry is not stored in the archive: ' + entryPath)
    if (node.offset === undefined || !Number.isFinite(Number(node.size)) || Number(node.size) < 0) {
      throw new Error('entry has invalid offset or size: ' + entryPath)
    }
    const base = 8 + headerPickleSize
    const size = Number(node.size)
    const buf = Buffer.alloc(size)
    if (size > 0 && fs.readSync(fd, buf, 0, size, base + Number(node.offset)) !== size) throw new Error('entry is truncated: ' + entryPath)
    return { buffer: buf, entry: node }
  } finally {
    fs.closeSync(fd)
  }
}

function errorText(error) {
  return String(error && error.message ? error.message : error).slice(0, 500)
}

function positivePid(pid) {
  const n = Number(pid)
  return Number.isInteger(n) && n > 0 ? n : null
}

export function isPidAlive(pid) {
  const n = positivePid(pid)
  if (n === null) return false
  try {
    process.kill(n, 0)
    return true
  } catch {
    return false
  }
}

export function defaultStatusOptions() {
  const home = os.homedir()
  const candidates = []
  const addCandidate = value => {
    if (typeof value !== 'string' || !value) return
    const normalized = path.normalize(value)
    if (!candidates.includes(normalized)) candidates.push(normalized)
  }
  const fromEmbeddedPath = value => {
    if (typeof value !== 'string') return null
    const index = value.toLowerCase().indexOf('.asar')
    return index >= 0 ? value.slice(0, index + 5) : null
  }
  addCandidate(process.env.DSH_DESKTOP_ASAR)
  if (process.env.DSH_NODE_EXECUTABLE) addCandidate(path.join(path.dirname(process.env.DSH_NODE_EXECUTABLE), 'resources', 'app.asar'))
  addCandidate(fromEmbeddedPath(process.env.DSH_INSTALL_DIR))
  for (const argument of process.argv.slice(1)) addCandidate(fromEmbeddedPath(argument))
  addCandidate(path.join(path.dirname(process.execPath), 'resources', 'app.asar'))
  let asarPath = candidates.find(candidate => {
    try {
      return fs.statSync(candidate).isFile()
    } catch {
      return false
    }
  })
  if (!asarPath) asarPath = candidates[0] || path.join(path.dirname(process.execPath), 'resources', 'app.asar')
  return {
    asarPath,
    stateDir: process.env.DSH_RENDERER_AUTORELOAD_DIR || path.join(home, '.dsh', 'renderer-autoreload'),
  }
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function readRecentEvents(file) {
  let text
  try {
    const stat = fs.statSync(file)
    if (!stat.isFile() || stat.size === 0) return []
    const fd = fs.openSync(file, 'r')
    try {
      const size = Math.min(stat.size, MAX_EVENT_BYTES)
      const buf = Buffer.alloc(size)
      fs.readSync(fd, buf, 0, size, stat.size - size)
      text = buf.toString('utf8')
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    return []
  }
  let lines = text.split(/\r?\n/).filter(Boolean)
  if (text.length >= MAX_EVENT_BYTES || !text.startsWith('{')) lines = lines.slice(1)
  const events = []
  for (const line of lines.slice(-EVENTS_RETURNED)) {
    try {
      const event = JSON.parse(line)
      if (event && typeof event === 'object' && typeof event.event === 'string') events.push(event)
    } catch {
      // A concurrent append can leave an incomplete final line; skip it.
    }
  }
  return events.slice(-EVENTS_RETURNED)
}

function plainObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? { ...value } : null
}

function finiteOrNull(value) {
  return Number.isFinite(Number(value)) ? Number(value) : null
}

function normalizeRuntime(raw, expectedVersion, alive) {
  if (!raw || typeof raw !== 'object') return { present: false, active: false }
  const pid = positivePid(raw.pid)
  const activeProcessAlive = pid !== null && alive(pid)
  const versionMatches = raw.version === expectedVersion
  const engineMatches = raw.engine === 'native-main-process'
  return {
    present: true,
    active: activeProcessAlive && versionMatches && engineMatches,
    activeProcessAlive,
    versionMatches,
    engineMatches,
    engine: typeof raw.engine === 'string' ? raw.engine : null,
    version: typeof raw.version === 'string' ? raw.version : null,
    state: typeof raw.state === 'string' ? raw.state : 'unknown',
    pid,
    startedAt: typeof raw.startedAt === 'string' ? raw.startedAt : null,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
    crashesThisRun: Math.max(0, finiteOrNull(raw.crashesThisRun) ?? 0),
    recentCrashCount: Math.max(0, finiteOrNull(raw.recentCrashCount) ?? 0),
    maxReloadsInWindow: Math.max(0, finiteOrNull(raw.maxReloadsInWindow) ?? 0),
    windowSeconds: Math.max(0, finiteOrNull(raw.windowSeconds) ?? 0),
    lastCrash: plainObject(raw.lastCrash),
    lastReload: plainObject(raw.lastReload),
    lastReady: plainObject(raw.lastReady),
    detail: plainObject(raw.detail),
  }
}

function effectiveState(patchState, runtime) {
  if (patchState === 'patched') {
    if (runtime.active) return ['gave-up', 'reload-failed'].includes(runtime.state) ? 'active-error' : 'active-protected'
    return 'installed-pending-restart'
  }
  if (patchState === 'original' || patchState === 'original-supported') return 'not-installed'
  if (patchState === 'unknown' || patchState === 'patched-unmanaged') return 'incompatible'
  return 'error'
}

/**
 * Create a read-only status reader. Nothing in this module writes to disk or
 * changes the archive; it only inspects the archive header and status files.
 */
export function createStatusReader(options = {}) {
  const defaults = defaultStatusOptions()
  const asarPath = path.resolve(options.asarPath || defaults.asarPath)
  const stateDir = path.resolve(options.stateDir || defaults.stateDir)
  const now = typeof options.now === 'function' ? options.now : Date.now
  const alive = typeof options.alive === 'function' ? options.alive : isPidAlive
  const metaPath = path.join(stateDir, 'installation.json')
  const statusPath = path.join(stateDir, 'status.json')
  const eventsPath = path.join(stateDir, 'events.jsonl')
  let archiveCache = null

  function failure(checkedAt, error) {
    return {
      ok: false,
      readOnly: true,
      checkedAt,
      effective: 'error',
      error: errorText(error),
      asar: asarPath,
      stateDir,
      patch: null,
      runtime: { present: false, active: false },
      recentEvents: [],
    }
  }

  function inspectArchive(stat) {
    const key = asarPath + '\u0000' + stat.size + '\u0000' + stat.mtimeMs
    if (archiveCache && archiveCache.key === key) return archiveCache.value
    let value
    try {
      const { buffer, entry } = readArchiveEntry(asarPath, EXPECTED_MAIN_ENTRY)
      const text = buffer.toString('utf8')
      const marker = text.match(MARKER)
      value = {
        readError: null,
        mainSize: entry.size,
        mainSha256: sha256(buffer),
        installedVersion: marker ? marker[1] : null,
      }
    } catch (error) {
      value = { readError: errorText(error), mainSize: null, mainSha256: null, installedVersion: null }
    }
    archiveCache = { key, value }
    return value
  }

  async function collect() {
    const checkedAt = new Date(now()).toISOString()
    try {
      let archiveStat
      try {
        archiveStat = fs.statSync(asarPath)
      } catch (error) {
        return failure(checkedAt, 'app.asar not found: ' + errorText(error))
      }
      const archive = inspectArchive(archiveStat)
      if (archive.readError) return failure(checkedAt, archive.readError)

      const meta = readJson(metaPath)
      const rawStatus = readJson(statusPath)
      const recentEvents = readRecentEvents(eventsPath)
      let patchState
      if (archive.installedVersion) {
        patchState = meta && meta.mainEntry === EXPECTED_MAIN_ENTRY && meta.patchedMainSha256 === archive.mainSha256
          ? 'patched'
          : 'patched-unmanaged'
      } else if (meta && meta.originalMainSha256 === archive.mainSha256) {
        patchState = 'original'
      } else if (SUPPORTED_ORIGINALS.has(archive.mainSha256)) {
        patchState = 'original-supported'
      } else {
        patchState = 'unknown'
      }
      const installedVersion = archive.installedVersion || null
      const runtime = normalizeRuntime(rawStatus, installedVersion || EXPECTED_VERSION, alive)
      return {
        ok: true,
        readOnly: true,
        checkedAt,
        effective: effectiveState(patchState, runtime),
        error: null,
        asar: asarPath,
        stateDir,
        patch: {
          state: patchState,
          installedVersion,
          expectedVersion: EXPECTED_VERSION,
          archiveMtime: new Date(archiveStat.mtimeMs).toISOString(),
          mainSize: archive.mainSize,
          mainSha256: archive.mainSha256 ? archive.mainSha256.slice(0, 16) + '…' : null,
          sourceLabel: meta && typeof meta.sourceLabel === 'string' ? meta.sourceLabel : null,
        },
        runtime,
        recentEvents,
      }
    } catch (error) {
      return failure(checkedAt, error)
    }
  }

  return { collect, asarPath, stateDir, eventsPath, statusPath, metaPath }
}
