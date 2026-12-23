window.__ModuleLoader__.load({
  id: 'dsh-renderer-autoreload',
  factory(require) {
    const React = require('react')
    const { useEffect, useState } = React
    const h = React.createElement
    const NS = 'dshPatch'
    const TAB_ID = 'dsh-patch/page'
    const TAB_KIND = 'dsh-patch'
    const PLUGIN_NAME = 'dsh-renderer-autoreload'
    const STATUS_URL = '/__dsh-patch/status'
    const TAB_PREFERENCES_URL = '/__custom-plugins-hub/tab-preferences'
    const REFRESH_MS = 2500

    const DICTS = {
      zh: {
        label: 'Renderer 补丁', title: 'DSH Renderer 补丁', subtitle: '自动恢复守护 · 只读状态',
        guideDescription: '查看 DSH Renderer 补丁是否已生效，以及最近自动恢复次数和事件',
        loading: '正在读取 DSH Renderer 补丁状态…', unavailable: 'DSH Renderer 补丁面板暂时不可用', stale: '连接暂时中断，显示的是上一份状态。',
        st_recovered: '已恢复，继续守护', st_protected: '保护中', st_armed: '已就绪', st_reloading: '正在自动重载',
        st_reload_scheduled: '等待自动重载', st_cancelled: '重载已取消，继续守护', st_gave_up: '已停止自动恢复',
        st_reload_failed: '自动重载失败', st_pending: '已安装，等待重启 DSH', st_not_installed: '尚未安装原生补丁',
        st_incompatible: '需要适配新版本', st_error: '状态读取失败', st_unknown: '状态未知',
        sd_recovered: '上一次 renderer 崩溃已由原生模块自动重载恢复。', sd_protected: '原生守护模块运行在当前主进程中，renderer 正常。',
        sd_armed: '原生守护模块已经注入，正在等待页面加载。', sd_reloading: '检测到崩溃，主进程正在请求重新加载页面。',
        sd_reload_scheduled: '检测到 renderer 退出，将按退避时间自动重载。', sd_cancelled: '应用或窗口正在关闭，本次自动重载已取消。',
        sd_error: '自动恢复没能完成。请完全退出并重开 DSH；若频繁出现，请检查系统稳定性。',
        sd_pending: '补丁已写入磁盘，但当前主进程还没加载它。请完全退出并重新打开 DSH 一次。',
        sd_not_installed: '主程序当前是原版 main.js，renderer 崩溃时不会自动重载。需要运行原生补丁安装工具。',
        sd_incompatible: '主程序与补丁安装记录不匹配，可能 DSH 已更新。先不要重复安装，需要适配并测试新版本。',
        sd_read_error: '无法读取补丁状态。请展开下方“诊断位置”检查路径与错误信息。', sd_unknown: '当前运行状态无法识别。',
        metricRecovered: '本次运行已恢复', metricWindow: '最近窗口 崩溃 / 上限', metricLatency: '上次恢复耗时',
        detailTitle: '运行详情', detailBaseline: '适配基线', detailVersion: '补丁版本', detailEngine: '恢复引擎',
        detailPid: '主进程 PID', detailStarted: '守护开始', detailUpdated: '最近更新', detailLastCrash: '上次崩溃',
        eventsTitle: '最近事件', noEvents: '暂无事件记录。',
        'ev_protection-armed': '原生保护已就绪', 'ev_page-loaded': '页面已加载', 'ev_renderer-gone': 'renderer 崩溃',
        'ev_renderer-ready': '自动重载完成', 'ev_reload-gave-up': '停止自动恢复', 'ev_reload-failed': '重载失败',
        'ev_reload-cancelled': '重载已取消', exitCode: '退出码', attempt: '第', attemptUnit: '次', crashesUnit: '次崩溃',
        initialLoad: '首次加载',
        noteTitle: '只读说明', note: '这里不会修改主程序文件。停用或卸载本插件只会隐藏面板；已写入的原生补丁仍会继续自动恢复 renderer。',
        diagnostics: '诊断位置', archivePath: '程序归档', stateDir: '状态目录', checkedAt: '最近检查', autoRefresh: '每 2.5 秒自动刷新',
      },
      en: {
        label: 'Renderer Patch', title: 'DSH Renderer Patch', subtitle: 'Autoreload guard · read-only',
        guideDescription: 'See whether the DSH Renderer patch is active, plus recent recoveries and events',
        loading: 'Reading DSH Renderer patch status…', unavailable: 'DSH Renderer patch panel is temporarily unavailable', stale: 'Connection interrupted; showing the last status.',
        st_recovered: 'Recovered, guarding again', st_protected: 'Protected', st_armed: 'Armed', st_reloading: 'Reloading automatically',
        st_reload_scheduled: 'Waiting to reload', st_cancelled: 'Reload cancelled; still guarding', st_gave_up: 'Autoreload stopped',
        st_reload_failed: 'Automatic reload failed', st_pending: 'Installed; restart DSH', st_not_installed: 'Native patch not installed',
        st_incompatible: 'Adaptation needed', st_error: 'Cannot read status', st_unknown: 'Unknown status',
        sd_recovered: 'The last renderer crash was recovered by an automatic reload from the native module.', sd_protected: 'The native guard is running in this main process and the renderer is healthy.',
        sd_armed: 'The native guard is injected and waiting for the page to load.', sd_reloading: 'A crash was detected and the main process is requesting a page reload.',
        sd_reload_scheduled: 'A renderer exit was detected; it will reload after the backoff delay.', sd_cancelled: 'The app or window is closing, so this automatic reload was cancelled.',
        sd_error: 'Automatic recovery did not finish. Fully quit and reopen DSH; if this repeats, check system stability.',
        sd_pending: 'The patch is on disk, but this main process has not loaded it yet. Fully quit and reopen DSH once.',
        sd_not_installed: 'The bundled main.js is unpatched, so renderer crashes will not reload automatically. Run the native patch installer first.',
        sd_incompatible: 'The app does not match the patch installation record; DSH may have updated. Do not reinstall blindly: adapt and test the new version first.',
        sd_read_error: 'Cannot read patch status. Expand “Diagnostics” below to check the paths and error.', sd_unknown: 'The current runtime state is not recognized.',
        metricRecovered: 'Recovered this run', metricWindow: 'Window crashes / limit', metricLatency: 'Last recovery time',
        detailTitle: 'Runtime details', detailBaseline: 'Supported build', detailVersion: 'Patch version', detailEngine: 'Recovery engine',
        detailPid: 'Main-process PID', detailStarted: 'Guard started', detailUpdated: 'Last updated', detailLastCrash: 'Last crash',
        eventsTitle: 'Recent events', noEvents: 'No events recorded yet.',
        'ev_protection-armed': 'Native guard armed', 'ev_page-loaded': 'Page loaded', 'ev_renderer-gone': 'Renderer crashed',
        'ev_renderer-ready': 'Automatic reload completed', 'ev_reload-gave-up': 'Autoreload stopped', 'ev_reload-failed': 'Reload failed',
        'ev_reload-cancelled': 'Reload cancelled', exitCode: 'exit', attempt: '#', attemptUnit: '', crashesUnit: 'crashes',
        initialLoad: 'initial load',
        noteTitle: 'Read-only note', note: 'This panel never edits app files. Disabling or removing the plugin only hides the panel; the installed native patch keeps recovering the renderer.',
        diagnostics: 'Diagnostics', archivePath: 'Program archive', stateDir: 'State directory', checkedAt: 'Last checked', autoRefresh: 'Refreshes every 2.5 seconds',
      },
    }

    const pad = (value, length = 2) => String(value).padStart(length, '0')
    function validDate(value) {
      const date = value ? new Date(value) : null
      return date && Number.isFinite(date.getTime()) ? date : null
    }
    function timeOnly(value) {
      const date = validDate(value)
      return date ? `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}` : '—'
    }
    function dateTime(value) {
      const date = validDate(value)
      return date ? `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` : '—'
    }
    function toneColor(tone) {
      if (tone === 'success') return 'var(--dsw-alias-state-success-primary)'
      if (tone === 'warn') return 'var(--dsw-alias-state-warn-primary)'
      if (tone === 'error') return 'var(--dsw-alias-state-error-primary)'
      return 'var(--dsw-alias-label-tertiary)'
    }
    function statusPresentation(snapshot, t) {
      const runtime = snapshot.runtime || {}
      const raw = runtime.state || 'unknown'
      if (snapshot.effective === 'active-protected') {
        if (raw === 'recovered') return { tone: 'success', label: t('st_recovered'), description: t('sd_recovered') }
        if (raw === 'reloading' || raw === 'reload-scheduled') return { tone: 'warn', label: t(raw === 'reloading' ? 'st_reloading' : 'st_reload_scheduled'), description: t(raw === 'reloading' ? 'sd_reloading' : 'sd_reload_scheduled') }
        if (raw === 'cancelled') return { tone: 'neutral', label: t('st_cancelled'), description: t('sd_cancelled') }
        if (raw === 'armed') return { tone: 'success', label: t('st_armed'), description: t('sd_armed') }
        if (raw === 'protected') return { tone: 'success', label: t('st_protected'), description: t('sd_protected') }
        return { tone: 'success', label: t('st_protected'), description: t('sd_protected') }
      }
      if (snapshot.effective === 'active-error') {
        if (raw === 'gave-up') return { tone: 'error', label: t('st_gave_up'), description: t('sd_error') }
        return { tone: 'error', label: t('st_reload_failed'), description: t('sd_error') }
      }
      if (snapshot.effective === 'installed-pending-restart') return { tone: 'warn', label: t('st_pending'), description: t('sd_pending') }
      if (snapshot.effective === 'not-installed') return { tone: 'warn', label: t('st_not_installed'), description: t('sd_not_installed') }
      if (snapshot.effective === 'incompatible') return { tone: 'error', label: t('st_incompatible'), description: t('sd_incompatible') }
      if (snapshot.effective === 'error' || snapshot.ok === false) return { tone: 'error', label: t('st_error'), description: t('sd_read_error') }
      return { tone: 'neutral', label: t('st_unknown'), description: t('sd_unknown') }
    }
    function eventDetail(event, t) {
      if (event.event === 'renderer-gone') {
        return `${event.reason || 'unknown'}${event.exitCode !== undefined && event.exitCode !== null ? ` · ${t('exitCode')} ${event.exitCode}` : ''}`
      }
      if (event.event === 'renderer-ready') {
        const duration = Number.isFinite(Number(event.elapsedMs)) ? `${event.elapsedMs} ms` : '—'
        return `${duration}${event.attempt !== undefined ? ` · ${t('attempt')} ${event.attempt} ${t('attemptUnit')}`.trimEnd() : ''}`
      }
      if (event.event === 'protection-armed') return event.version ? `v${event.version}` : ''
      if (event.event === 'reload-gave-up') return event.recentCrashes !== undefined ? `${event.recentCrashes} ${t('crashesUnit')}` : ''
      if (event.event === 'reload-failed') return String(event.message || '').slice(0, 120)
      if (event.event === 'reload-cancelled') return String(event.reason || '')
      if (event.event === 'page-loaded') return event.initial ? t('initialLoad') : ''
      return ''
    }
    function row(label, value) {
      return h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '12px', padding: '5px 0' } },
        h('span', { style: { color: 'var(--dsw-alias-label-secondary)', flex: 'none' } }, label),
        h('span', { style: { textAlign: 'right', minWidth: 0, overflowWrap: 'anywhere', fontVariantNumeric: 'tabular-nums' } }, value))
    }
    function Metric(props) {
      return h('div', { style: { minWidth: 0, padding: '10px 9px', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '10px', background: 'var(--dsw-alias-bg-layer-1)' } },
        h('div', { style: { fontSize: '19px', fontWeight: 700, lineHeight: '26px', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } }, props.value),
        h('div', { style: { fontSize: '10.5px', lineHeight: '15px', color: 'var(--dsw-alias-label-secondary)', marginTop: '2px' } }, props.label))
    }

    const NOTABLE_EVENTS = new Set(['protection-armed', 'page-loaded', 'renderer-gone', 'renderer-ready', 'reload-gave-up', 'reload-failed', 'reload-cancelled'])
    // The right sidebar slot gives its tab a bounded height. Make this pane
    // the scroll container itself so the event list and diagnostics stay
    // reachable instead of overflowing past the window edge.
    const PANEL_SCROLL_STYLE = {
      height: '100%',
      minHeight: 0,
      overflowY: 'auto',
      overflowX: 'hidden',
      overscrollBehavior: 'contain',
      boxSizing: 'border-box',
      maxWidth: '100%',
    }

    function PatchPanel(props) {
      const { t, locale } = props
      const [snapshot, setSnapshot] = useState(null)
      const [stale, setStale] = useState(false)
      const [failed, setFailed] = useState(false)
      useEffect(() => {
        let cancelled = false
        let timer = null
        async function load() {
          try {
            const response = await fetch(STATUS_URL, { credentials: 'same-origin', cache: 'no-store' })
            const data = await response.json()
            if (!cancelled) {
              setSnapshot(data)
              setFailed(!response.ok)
              setStale(false)
            }
          } catch {
            if (!cancelled) {
              setFailed(true)
              setStale(true)
            }
          } finally {
            if (!cancelled) timer = setTimeout(load, REFRESH_MS)
          }
        }
        load()
        return () => {
          cancelled = true
          if (timer !== null) clearTimeout(timer)
        }
      }, [locale])

      if (!snapshot) {
        return h('div', { role: 'status', style: { ...PANEL_SCROLL_STYLE, padding: '16px', color: failed ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-label-secondary)' } }, t(failed ? 'unavailable' : 'loading'))
      }
      const runtime = snapshot.runtime || { present: false, active: false }
      const patch = snapshot.patch || {}
      const live = runtime.active === true
      const status = statusPresentation(snapshot, t)
      const color = toneColor(status.tone)
      const card = { marginTop: '10px', padding: '11px 12px', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '10px', background: 'var(--dsw-alias-bg-layer-1)' }
      const sectionTitle = { fontWeight: 650, marginBottom: '4px' }
      const muted = { color: 'var(--dsw-alias-label-secondary)' }

      const crashesValue = live && Number.isFinite(Number(runtime.crashesThisRun)) ? String(runtime.crashesThisRun) : '—'
      const windowValue = live && Number.isFinite(Number(runtime.recentCrashCount)) && Number.isFinite(Number(runtime.maxReloadsInWindow))
        ? `${runtime.recentCrashCount} / ${runtime.maxReloadsInWindow}` : '—'
      let latency = '—'
      if (live) {
        if (runtime.detail && Number.isFinite(Number(runtime.detail.elapsedMs))) {
          latency = `${Math.max(0, Math.round(Number(runtime.detail.elapsedMs)))} ms`
        } else if (runtime.lastReload && runtime.lastReload.at && runtime.lastReady && runtime.lastReady.at) {
          const delta = Date.parse(runtime.lastReady.at) - Date.parse(runtime.lastReload.at)
          if (Number.isFinite(delta) && delta >= 0) latency = `${Math.round(delta)} ms`
        }
      }

      const lastCrash = runtime.lastCrash || {}
      const events = (Array.isArray(snapshot.recentEvents) ? snapshot.recentEvents : [])
        .filter(event => event && NOTABLE_EVENTS.has(event.event))
        .slice(-8)
        .reverse()

      return h('div', { role: 'region', 'aria-label': t('title'), style: { ...PANEL_SCROLL_STYLE, padding: '14px 16px 24px', fontSize: '12px', lineHeight: '19px', color: 'var(--dsw-alias-label-primary)' } },
        h('div', { style: { fontSize: '17px', fontWeight: 700, lineHeight: '24px' } }, t('title')),
        h('div', { style: { ...muted, fontSize: '11.5px', marginTop: '1px' } }, t('subtitle')),
        stale ? h('div', { role: 'status', style: { ...card, borderLeft: '3px solid var(--dsw-alias-state-warn-primary)', color: 'var(--dsw-alias-label-secondary)', padding: '8px 11px' } }, t('stale')) : null,
        h('div', { role: 'status', 'aria-live': 'polite', style: { ...card, borderLeft: `3px solid ${color}` } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '7px', color, fontWeight: 700, fontSize: '13px', lineHeight: '20px' } },
            h('span', { 'aria-hidden': true, style: { width: '8px', height: '8px', borderRadius: '50%', background: color, flex: 'none' } }),
            h('span', { style: { minWidth: 0, overflowWrap: 'anywhere' } }, status.label)),
          h('div', { style: { ...muted, marginTop: '5px', overflowWrap: 'anywhere' } }, status.description),
          snapshot.error ? h('div', { style: { color: 'var(--dsw-alias-state-error-primary)', marginTop: '5px', fontSize: '11px', lineHeight: '17px', overflowWrap: 'anywhere' } }, snapshot.error) : null),
        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '8px', marginTop: '10px' } },
          h(Metric, { value: crashesValue, label: t('metricRecovered') }),
          h(Metric, { value: windowValue, label: t('metricWindow') }),
          h(Metric, { value: latency, label: t('metricLatency') })),
        h('div', { style: card },
          h('div', { style: sectionTitle }, t('detailTitle')),
          row(t('detailBaseline'), patch.sourceLabel || '—'),
          row(t('detailVersion'), patch.installedVersion ? `v${patch.installedVersion}` : '—'),
          row(t('detailEngine'), live ? (runtime.engine || '—') : '—'),
          row(t('detailPid'), live ? String(runtime.pid ?? '—') : '—'),
          row(t('detailStarted'), live ? dateTime(runtime.startedAt) : '—'),
          row(t('detailUpdated'), live ? dateTime(runtime.updatedAt) : '—'),
          row(t('detailLastCrash'), live && lastCrash.at ? dateTime(lastCrash.at) : '—')),
        h('div', { style: card },
          h('div', { style: sectionTitle }, t('eventsTitle')),
          events.length === 0 ? h('div', { style: muted }, t('noEvents')) : events.map((event, index) => {
            const detail = eventDetail(event, t)
            const eventTone = ['renderer-gone', 'reload-gave-up', 'reload-failed'].includes(event.event) ? 'error'
              : ['renderer-ready', 'protection-armed'].includes(event.event) ? 'success' : 'neutral'
            const dot = toneColor(eventTone)
            return h('div', { key: `${event.at || ''}-${index}`, style: { display: 'flex', alignItems: 'baseline', gap: '7px', padding: '4px 0', minWidth: 0 } },
              h('span', { style: { flex: 'none', fontSize: '10.5px', lineHeight: '17px', color: 'var(--dsw-alias-label-secondary)', fontVariantNumeric: 'tabular-nums' } }, timeOnly(event.at)),
              h('span', { 'aria-hidden': true, style: { width: '6px', height: '6px', borderRadius: '50%', background: dot, flex: 'none', alignSelf: 'center' } }),
              h('span', { style: { flex: '1 1 auto', minWidth: 0, overflowWrap: 'anywhere' } },
                t(`ev_${event.event}`),
                detail ? h('span', { style: muted }, ` · ${detail}`) : null))
          })),
        h('div', { style: { ...card, fontSize: '11px', lineHeight: '17px', color: 'var(--dsw-alias-label-secondary)' } },
          h('div', { style: { fontWeight: 650, color: 'var(--dsw-alias-label-primary)', marginBottom: '3px' } }, t('noteTitle')),
          h('div', null, t('note')),
          h('details', { style: { marginTop: '7px' } },
            h('summary', { style: { cursor: 'pointer', color: 'var(--dsw-alias-label-primary)' } }, t('diagnostics')),
            h('div', { style: { marginTop: '5px', overflowWrap: 'anywhere', wordBreak: 'break-word' } },
              h('div', null, `${t('archivePath')}: ${snapshot.asar || '—'}`),
              h('div', null, `${t('stateDir')}: ${snapshot.stateDir || '—'}`))),
          h('div', { style: { marginTop: '7px', color: 'var(--dsw-alias-label-tertiary)' } }, `${t('checkedAt')} ${timeOnly(snapshot.checkedAt)} · ${t('autoRefresh')}`)))
    }

    class PanelBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { error: null }
      }
      static getDerivedStateFromError(error) {
        return { error: String(error && error.message ? error.message : error) }
      }
      componentDidCatch(error) {
        console.warn('DSH Patch panel render failed', error)
      }
      render() {
        if (this.state.error) {
          return h('div', { role: 'alert', style: { ...PANEL_SCROLL_STYLE, padding: '16px', fontSize: '12px', lineHeight: '19px', color: 'var(--dsw-alias-state-error-primary)' } }, this.props.t('unavailable'))
        }
        return this.props.children
      }
    }

    const startupTabState = { allowedPromise: null, opened: false }
    function OpenPatchOnMount(props) {
      useEffect(() => {
        let disposed = false
        let timer = null
        let attempts = 0
        function tryOpen() {
          if (disposed || startupTabState.opened) return
          try {
            props.openTab(TAB_KIND)
            startupTabState.opened = true
          } catch {
            attempts += 1
            if (attempts < 20) timer = setTimeout(tryOpen, 500)
          }
        }
        if (!startupTabState.allowedPromise) {
          startupTabState.allowedPromise = fetch(TAB_PREFERENCES_URL, { credentials: 'same-origin', cache: 'no-store' })
            .then(response => response.json().then(payload => {
              if (!response.ok || !payload || payload.ok !== true) return true
              return !(payload.preferences && payload.preferences[PLUGIN_NAME] === false)
            }))
            .catch(() => true)
        }
        startupTabState.allowedPromise.then(allowed => {
          if (disposed || !allowed) return
          timer = setTimeout(tryOpen, 1100)
        })
        return () => {
          disposed = true
          if (timer !== null) clearTimeout(timer)
        }
      }, [])
      return null
    }

    return {
      inject: ['slots', 'locale', 'sidebarRight', 'sidebarRightTabs'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, 'zh', DICTS.zh))
        ctx.effect(() => ctx.locale.register(NS, 'en', DICTS.en))
        const t = ctx.locale.bind(NS)

        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: TAB_ID,
          kind: TAB_KIND,
          title: () => t('label'),
          guide: [{ id: 'patch-status', order: 41, title: () => t('title'), description: () => t('guideDescription') }],
        }))
        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab',
          key: TAB_ID,
        }, () => h(PanelBoundary, { t }, h(PatchPanel, { t, locale: ctx.locale })))))
        // Tabs restored from session persistence keep the title captured when
        // they were first opened. Registering the title slot makes the chip
        // follow the current localized plugin name instead of a stale label.
        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab.title',
          key: TAB_ID,
        }, () => h('span', { style: { fontSize: '11px', lineHeight: '20px', letterSpacing: '-0.2px', whiteSpace: 'nowrap' } }, t('label')))))
        ctx.effect(() => ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'dsh-patch-opener',
          order: 14,
          label: () => t('label'),
        }, props => h(OpenPatchOnMount, { ...props, openTab: kind => ctx.sidebarRight.openTab(kind) }))))
      },
    }
  },
})
