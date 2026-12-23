import { createStatusReader } from './status.js'

export const name = 'dsh-renderer-autoreload'
export const inject = ['timer', 'webServer']

export const STATUS_ROUTE = '/__dsh-patch/status'
const DEFAULT_POLL_MS = 3000

function pollInterval(config) {
  const requested = Number(config && config.pollIntervalMs)
  if (!Number.isFinite(requested) || requested <= 0) return DEFAULT_POLL_MS
  return Math.min(60000, Math.max(1000, Math.trunc(requested)))
}

function failureSnapshot(error) {
  return {
    ok: false,
    readOnly: true,
    checkedAt: new Date().toISOString(),
    effective: 'error',
    error: String(error && error.message ? error.message : error).slice(0, 500),
    patch: null,
    runtime: { present: false, active: false },
    recentEvents: [],
  }
}

/**
 * Host half of the “DSH Renderer 补丁” plugin: read-only monitor for the native renderer
 * autoreload patch. It never edits the archive, state files, or settings.
 */
export function apply(ctx, config = {}) {
  const reader = createStatusReader({
    asarPath: config && config.asarPath,
    stateDir: config && config.stateDir,
  })
  let latest = null
  let inFlight = null

  async function refresh() {
    if (inFlight) return inFlight
    inFlight = reader.collect()
      .then(snapshot => {
        latest = snapshot
        return snapshot
      })
      .catch(error => {
        latest = failureSnapshot(error)
        return latest
      })
      .finally(() => {
        inFlight = null
      })
    return inFlight
  }

  ctx.effect(() => {
    void refresh()
    const stop = ctx.timer.interval(() => {
      void refresh()
    }, pollInterval(config))
    return stop
  })

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: STATUS_ROUTE,
    resource: async () => {
      const snapshot = latest || await refresh()
      return new Response(JSON.stringify(snapshot), {
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
        },
      })
    },
  }))
}
