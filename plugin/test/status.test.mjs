import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { EXPECTED_VERSION, createStatusReader, readArchiveEntry } from '../status.js'

function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

function buildArchive(mainText) {
  const payload = Buffer.from(mainText, 'utf8')
  const header = {
    files: {
      lib: {
        files: {
          'main.js': { size: payload.length, offset: '0' },
        },
      },
    },
  }
  const json = Buffer.from(JSON.stringify(header), 'utf8')
  const aligned = (json.length + 3) & ~3
  const innerPayload = 4 + aligned
  const headerPickleSize = 4 + innerPayload
  const out = Buffer.alloc(16 + aligned + payload.length)
  out.writeUInt32LE(4, 0)
  out.writeUInt32LE(headerPickleSize, 4)
  out.writeUInt32LE(innerPayload, 8)
  out.writeUInt32LE(json.length, 12)
  json.copy(out, 16)
  payload.copy(out, 16 + aligned)
  return out
}

const clock = Date.parse('2026-12-24T04:30:00.000Z')
const patchedMain = '/* dsh-renderer-autoreload:1.0.0 */\nconsole.log("patch fixture")\n'
const originalMain = 'console.log("original fixture")\n'

function patchedMeta() {
  return {
    product: 'dsh-renderer-autoreload',
    version: EXPECTED_VERSION,
    mainEntry: 'lib/main.js',
    originalMainSha256: sha256(originalMain),
    patchedMainSha256: sha256(patchedMain),
    sourceLabel: '0.3.0-rc.5 / lib/main.js',
  }
}

function healthyStatus(overrides = {}) {
  return {
    version: EXPECTED_VERSION,
    engine: 'native-main-process',
    state: 'recovered',
    pid: 16880,
    startedAt: '2026-12-23T19:25:28.917Z',
    updatedAt: '2026-12-23T19:36:55.206Z',
    crashesThisRun: 3,
    recentCrashCount: 1,
    maxReloadsInWindow: 6,
    windowSeconds: 60,
    lastCrash: { at: '2026-12-23T19:36:54.841Z', reason: 'crashed', exitCode: -36861 },
    lastReload: { at: '2026-12-23T19:36:55.142Z', attempt: 1 },
    lastReady: { at: '2026-12-23T19:36:55.206Z' },
    detail: { attempt: 1, elapsedMs: 64 },
    ...overrides,
  }
}

function makeFixture(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-patch-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const asarPath = path.join(dir, 'app.asar')
  const stateDir = path.join(dir, 'state')
  if (options.main !== null) fs.writeFileSync(asarPath, buildArchive(options.main ?? (options.original ? originalMain : patchedMain)))
  if (options.writeState !== false) {
    fs.mkdirSync(stateDir, { recursive: true })
    if (options.meta !== null) fs.writeFileSync(path.join(stateDir, 'installation.json'), JSON.stringify(options.meta ?? patchedMeta()))
    if (options.status !== null) fs.writeFileSync(path.join(stateDir, 'status.json'), JSON.stringify(options.status ?? healthyStatus()))
    if (options.events !== undefined) fs.writeFileSync(path.join(stateDir, 'events.jsonl'), options.events)
  }
  const alivePid = options.alivePid === undefined ? 16880 : options.alivePid
  const reader = createStatusReader({ asarPath, stateDir, now: () => clock, alive: pid => pid === alivePid })
  return { dir, asarPath, stateDir, reader }
}

test('reads a patched, active main process without writing anything', async t => {
  const events = [
    { at: '2026-12-23T19:36:54.841Z', event: 'renderer-gone', pid: 16880, reason: 'crashed', exitCode: -36861, recentCrashes: 1, crashesThisRun: 3 },
    { at: '2026-12-23T19:36:55.206Z', event: 'renderer-ready', pid: 16880, attempt: 1, elapsedMs: 64 },
  ].map(event => JSON.stringify(event)).join('\n') + '\n'
  const { asarPath, stateDir, reader } = makeFixture(t, { events })
  const beforeArchive = sha256(fs.readFileSync(asarPath))
  const beforeState = fs.readdirSync(stateDir).map(name => [name, sha256(fs.readFileSync(path.join(stateDir, name)))])
  const snapshot = await reader.collect()
  assert.equal(snapshot.ok, true)
  assert.equal(snapshot.readOnly, true)
  assert.equal(snapshot.checkedAt, new Date(clock).toISOString())
  assert.equal(snapshot.effective, 'active-protected')
  assert.equal(snapshot.patch.state, 'patched')
  assert.equal(snapshot.patch.installedVersion, '1.0.0')
  assert.equal(snapshot.patch.expectedVersion, EXPECTED_VERSION)
  assert.equal(snapshot.patch.sourceLabel, '0.3.0-rc.5 / lib/main.js')
  assert.equal(snapshot.runtime.present, true)
  assert.equal(snapshot.runtime.active, true)
  assert.equal(snapshot.runtime.activeProcessAlive, true)
  assert.equal(snapshot.runtime.versionMatches, true)
  assert.equal(snapshot.runtime.crashesThisRun, 3)
  assert.equal(snapshot.runtime.recentCrashCount, 1)
  assert.equal(snapshot.runtime.detail.elapsedMs, 64)
  assert.equal(snapshot.recentEvents.length, 2)
  assert.equal(snapshot.recentEvents[0].event, 'renderer-gone')
  assert.equal(snapshot.asar, asarPath)
  assert.equal(snapshot.stateDir, stateDir)
  assert.equal(sha256(fs.readFileSync(asarPath)), beforeArchive)
  assert.deepEqual(fs.readdirSync(stateDir).map(name => [name, sha256(fs.readFileSync(path.join(stateDir, name)))]), beforeState)
})

test('archive reader returns the real stored entry and rejects a missing entry', t => {
  const { asarPath } = makeFixture(t)
  const { buffer, entry } = readArchiveEntry(asarPath)
  assert.equal(buffer.toString('utf8'), patchedMain)
  assert.equal(entry.size, Buffer.byteLength(patchedMain))
  assert.throws(() => readArchiveEntry(asarPath, 'lib/missing.js'), /entry not found/)
})

test('patched on disk but old main process is gone means pending restart', async t => {
  const { reader } = makeFixture(t, { alivePid: null })
  const snapshot = await reader.collect()
  assert.equal(snapshot.ok, true)
  assert.equal(snapshot.patch.state, 'patched')
  assert.equal(snapshot.runtime.present, true)
  assert.equal(snapshot.runtime.activeProcessAlive, false)
  assert.equal(snapshot.runtime.active, false)
  assert.equal(snapshot.effective, 'installed-pending-restart')
})

test('a live older runtime version does not count as the installed engine', async t => {
  const { reader } = makeFixture(t, { status: healthyStatus({ version: '0.9.0' }) })
  const snapshot = await reader.collect()
  assert.equal(snapshot.runtime.activeProcessAlive, true)
  assert.equal(snapshot.runtime.versionMatches, false)
  assert.equal(snapshot.runtime.active, false)
  assert.equal(snapshot.effective, 'installed-pending-restart')
})

test('gave-up and reload-failed are both surfaced as active errors', async t => {
  for (const state of ['gave-up', 'reload-failed']) {
    const { reader } = makeFixture(t, { status: healthyStatus({ state }) })
    const snapshot = await reader.collect()
    assert.equal(snapshot.runtime.active, true)
    assert.equal(snapshot.runtime.state, state)
    assert.equal(snapshot.effective, 'active-error')
  }
})

test('original archive with a matching rollback record is not installed', async t => {
  const meta = { originalMainSha256: sha256(originalMain), mainEntry: 'lib/main.js' }
  const { reader } = makeFixture(t, { original: true, meta, status: null })
  const snapshot = await reader.collect()
  assert.equal(snapshot.ok, true)
  assert.equal(snapshot.patch.state, 'original')
  assert.equal(snapshot.patch.installedVersion, null)
  assert.equal(snapshot.runtime.active, false)
  assert.equal(snapshot.runtime.present, false)
  assert.equal(snapshot.effective, 'not-installed')
})

test('unknown original main.js is reported as incompatible, not installable', async t => {
  const { reader } = makeFixture(t, { original: true, meta: null, status: null })
  const snapshot = await reader.collect()
  assert.equal(snapshot.ok, true)
  assert.equal(snapshot.patch.state, 'unknown')
  assert.equal(snapshot.effective, 'incompatible')
})

test('a patch marker with a mismatched installation record is unmanaged', async t => {
  const meta = { ...patchedMeta(), patchedMainSha256: '0'.repeat(64) }
  const { reader } = makeFixture(t, { meta })
  const snapshot = await reader.collect()
  assert.equal(snapshot.patch.state, 'patched-unmanaged')
  assert.equal(snapshot.patch.installedVersion, '1.0.0')
  assert.equal(snapshot.effective, 'incompatible')
})

test('missing archive is a readable error snapshot', async t => {
  const { reader } = makeFixture(t, { main: null, writeState: false })
  const snapshot = await reader.collect()
  assert.equal(snapshot.ok, false)
  assert.equal(snapshot.effective, 'error')
  assert.match(snapshot.error, /app\.asar not found/)
  assert.equal(snapshot.patch, null)
  assert.deepEqual(snapshot.recentEvents, [])
})

test('malformed event lines are ignored and only the latest bounded tail is returned', async t => {
  const lines = []
  for (let i = 0; i < 45; i++) lines.push(JSON.stringify({ at: new Date(clock + i).toISOString(), event: 'page-loaded', pid: 16880, seq: i }))
  lines.splice(10, 0, '{not-json')
  const { reader } = makeFixture(t, { events: lines.join('\n') + '\n{"partial":' })
  const snapshot = await reader.collect()
  assert.equal(snapshot.recentEvents.length, 29)
  assert.equal(snapshot.recentEvents[0].seq, 16)
  assert.equal(snapshot.recentEvents.at(-1).seq, 44)
  assert.equal(snapshot.recentEvents.some(event => event.event === 'unparsed'), false)
})

test('archive inspection cache is invalidated when the archive changes', async t => {
  const { asarPath, reader } = makeFixture(t)
  assert.equal((await reader.collect()).patch.state, 'patched')
  await new Promise(resolve => setTimeout(resolve, 20))
  fs.writeFileSync(asarPath, buildArchive(originalMain))
  const snapshot = await reader.collect()
  assert.equal(snapshot.patch.state, 'original')
  assert.equal(snapshot.patch.installedVersion, null)
  assert.equal(snapshot.effective, 'not-installed')
})
