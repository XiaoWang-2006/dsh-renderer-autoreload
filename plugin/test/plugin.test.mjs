import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

import { STATUS_ROUTE, apply, inject, name } from '../index.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const fixtureMain = '/* dsh-renderer-autoreload:1.0.0 */\n'
const hash = value => createHash('sha256').update(value).digest('hex')

function buildArchive(text) {
  const payload = Buffer.from(text)
  const json = Buffer.from(JSON.stringify({ files: { lib: { files: { 'main.js': { size: payload.length, offset: '0' } } } } }))
  const aligned = (json.length + 3) & ~3
  const inner = 4 + aligned
  const out = Buffer.alloc(16 + aligned + payload.length)
  out.writeUInt32LE(4, 0)
  out.writeUInt32LE(4 + inner, 4)
  out.writeUInt32LE(inner, 8)
  out.writeUInt32LE(json.length, 12)
  json.copy(out, 16)
  payload.copy(out, 16 + aligned)
  return out
}

function makeFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-patch-plugin-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const asarPath = path.join(dir, 'app.asar')
  const stateDir = path.join(dir, 'state')
  fs.mkdirSync(stateDir)
  fs.writeFileSync(asarPath, buildArchive(fixtureMain))
  fs.writeFileSync(path.join(stateDir, 'installation.json'), JSON.stringify({
    mainEntry: 'lib/main.js', patchedMainSha256: hash(fixtureMain), sourceLabel: 'fixture',
  }))
  fs.writeFileSync(path.join(stateDir, 'status.json'), JSON.stringify({
    version: '1.0.0', engine: 'native-main-process', state: 'protected', pid: process.pid,
    startedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), crashesThisRun: 0,
    recentCrashCount: 0, maxReloadsInWindow: 6, windowSeconds: 60,
  }))
  return { asarPath, stateDir }
}

test('host plugin registers only its exact read-only GET endpoint and a timer', async t => {
  assert.equal(name, 'dsh-renderer-autoreload')
  assert.deepEqual(inject, ['timer', 'webServer'])
  assert.equal(STATUS_ROUTE, '/__dsh-patch/status')
  const fixture = makeFixture(t)
  const intervals = []
  const routes = []
  const cleanups = []
  const ctx = {
    timer: { interval(callback, ms) { intervals.push({ callback, ms }); return () => {} } },
    webServer: { register(route) { routes.push(route); return () => {} } },
    effect(fn) { const cleanup = fn(); if (typeof cleanup === 'function') cleanups.push(cleanup) },
  }
  t.after(() => { for (const cleanup of cleanups) cleanup() })
  apply(ctx, { asarPath: fixture.asarPath, stateDir: fixture.stateDir, pollIntervalMs: 2000 })
  assert.deepEqual(intervals.map(interval => interval.ms), [2000])
  assert.equal(routes.length, 1)
  assert.equal(routes[0].kind, 'exact')
  assert.equal(routes[0].path, STATUS_ROUTE)
  assert.equal(typeof routes[0].resource, 'function')
  const response = await routes[0].resource()
  assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8')
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const snapshot = await response.json()
  assert.equal(snapshot.ok, true)
  assert.equal(snapshot.effective, 'active-protected')
  assert.equal(snapshot.runtime.state, 'protected')
  assert.equal(snapshot.patch.sourceLabel, 'fixture')
  assert.doesNotThrow(() => intervals[0].callback())
})

test('invalid poll interval uses the default instead of an unbounded timer', () => {
  const intervals = []
  const ctx = {
    timer: { interval(callback, ms) { intervals.push(ms); return () => {} } },
    webServer: { register() { return () => {} } },
    effect(fn) { fn() },
  }
  apply(ctx, { asarPath: path.join(ROOT, 'definitely-missing.asar'), stateDir: os.tmpdir(), pollIntervalMs: -5 })
  assert.deepEqual(intervals, [3000])
})

test('package metadata and all declared local exports exist', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  assert.equal(manifest.name, 'dsh-renderer-autoreload')
  assert.equal(manifest.type, 'module')
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
  for (const target of Object.values(manifest.exports)) {
    if (target.includes('*')) continue
    assert.equal(fs.existsSync(path.join(ROOT, target)), true, target)
  }
  const zh = JSON.parse(fs.readFileSync(path.join(ROOT, 'locale/zh.json'), 'utf8'))
  const en = JSON.parse(fs.readFileSync(path.join(ROOT, 'locale/en.json'), 'utf8'))
  assert.equal(zh.meta.title, 'DSH Renderer 补丁')
  assert.equal(en.meta.title, 'DSH Renderer Patch')
  assert.equal('detail' in zh.meta, false)
  assert.equal('detail' in en.meta, false)
  assert.equal(fs.statSync(path.join(ROOT, manifest.exports['./icon'])).size < 256 * 1024, true)
  assert.equal(fs.readFileSync(path.join(ROOT, manifest.exports['./icon']), 'utf8').includes('<text'), false)
  const patch = fs.readFileSync(path.join(ROOT, manifest.dsh.bundle.patch), 'utf8')
  assert.match(patch, /id:\s*dsh-renderer-autoreload\b/)
  assert.match(patch, /name:\s*dsh-renderer-autoreload\b/)
})

test('client bundle registers its localized right-sidebar tab and opener without loading Harness packages', () => {
  const source = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')
  new vm.Script(source, { filename: 'client.js' })
  let definition = null
  const sandbox = { window: { __ModuleLoader__: { load(value) { definition = value } } }, console }
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  assert.equal(definition.id, 'dsh-renderer-autoreload')
  class Component { constructor(props) { this.props = props; this.state = {} } }
  const fakeReact = {
    Component,
    createElement: () => null,
    useEffect: () => {},
    useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
  }
  const client = definition.factory(id => {
    assert.equal(id, 'react')
    return fakeReact
  })
  assert.deepEqual(Array.from(client.inject), ['slots', 'locale', 'sidebarRight', 'sidebarRightTabs'])
  const registrations = { locales: [], tabs: [], slots: [], cleanups: [] }
  const ctx = {
    effect(fn) { const cleanup = fn(); if (typeof cleanup === 'function') registrations.cleanups.push(cleanup) },
    locale: { register(...args) { registrations.locales.push(args) }, bind(ns) { return key => `${ns}:${key}` } },
    sidebarRightTabs: { register(options) { registrations.tabs.push(options); return () => {} } },
    slots: {
      inject(name, register) { return register() },
      register(spec) { registrations.slots.push(spec); return () => {} },
    },
    sidebarRight: { openTab() {} },
  }
  client.apply(ctx)
  assert.deepEqual(registrations.locales.map(entry => [entry[0], entry[1]]), [['dshPatch', 'zh'], ['dshPatch', 'en']])
  assert.equal(registrations.tabs.length, 1)
  assert.equal(registrations.tabs[0].id, 'dsh-patch/page')
  assert.equal(registrations.tabs[0].kind, 'dsh-patch')
  assert.equal(registrations.tabs[0].title(), 'dshPatch:label')
  assert.equal(registrations.slots.some(slot => slot.name === 'sidebar.right.pane.tab' && slot.key === 'dsh-patch/page'), true)
  assert.equal(registrations.slots.some(slot => slot.name === 'sidebar.right.pane.tab.title' && slot.key === 'dsh-patch/page'), true)
  assert.equal(registrations.slots.some(slot => slot.name === 'conversation.composer.dock' && slot.id === 'dsh-patch-opener'), true)
  assert.equal(source.includes("require('@deepseek-ai/"), false)
  assert.equal(source.includes('STATUS_URL = \'/__dsh-patch/status\''), true)
  assert.equal(source.includes('preferences[PLUGIN_NAME] === false'), true)
  // The right-sidebar tab supplies a bounded height; the panel itself must
  // scroll so the lower cards and diagnostics remain reachable.
  assert.match(source, /const PANEL_SCROLL_STYLE = \{[\s\S]*?height: '100%'[\s\S]*?minHeight: 0[\s\S]*?overflowY: 'auto'[\s\S]*?overscrollBehavior: 'contain'/)
  assert.match(source, /return h\('div', \{ role: 'region', 'aria-label': t\('title'\), style: \{ \.\.\.PANEL_SCROLL_STYLE, padding: '14px 16px 24px'/)
})
