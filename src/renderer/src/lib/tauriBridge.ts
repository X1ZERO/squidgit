// Gives the UI window.api (every backend call, src/shared/api.ts) and the window.on*
// event subscriptions, on top of Tauri's invoke and events.
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import type { Api } from '@shared/api'
import { zoomAction } from '@shared/zoomKeys'

export const isTauri = '__TAURI_INTERNALS__' in window

/** Subscribe to a backend event; returns an unsubscribe function. */
function on<T>(event: string, cb: (payload: T) => void): () => void {
  const stop = listen<T>(event, (e) => cb(e.payload))
  return () => void stop.then((f) => f())
}

if (isTauri) {
  // window.platform is set by the backend's initialization script
  window.api = new Proxy({} as Api, {
    get: (_t, method) => async (...args: unknown[]) => {
      try {
        return await invoke('api', { method, args })
      } catch (e) {
        // the backend rejects with a plain string; callers expect an Error
        throw e instanceof Error ? e : new Error(String(e))
      }
    }
  })
  window.onGitProgress = (cb) =>
    on<{ key: string; progress: Parameters<typeof cb>[1] }>('git-progress', (m) => cb(m.key, m.progress))
  window.onUpdateState = (cb) => on('update-state', cb)
  window.onAppToast = (cb) => on('app-toast', cb)
  window.onZoom = (cb) => on('zoom-changed', cb)

  // Zoom: Ctrl/Cmd + '+' / '-' / '0' on every platform and keyboard layout (the page sends
  // them to the backend, which zooms and saves).
  const zoom = (action: 'in' | 'out' | 'reset') => void invoke('zoom', { action }).catch(() => {})
  window.addEventListener(
    'keydown',
    (e) => {
      const act = zoomAction(
        { type: 'keyDown', key: e.key, code: e.code, control: e.ctrlKey, meta: e.metaKey, alt: e.altKey },
        window.platform
      )
      if (!act) return
      e.preventDefault()
      e.stopPropagation()
      zoom(act)
    },
    { capture: true }
  )
  // Window title: the UI sets document.title (repo and branch); Electron showed it in the
  // title bar and taskbar by itself, Tauri needs it passed on.
  const syncTitle = () => void getCurrentWindow().setTitle(document.title || 'Squidgit').catch(() => {})
  new MutationObserver(syncTitle).observe(document.head, { childList: true, subtree: true, characterData: true })
  syncTitle()

  // Window dragging. Tauri ignores CSS `-webkit-app-region`, so the bars styles.css marks as
  // drag regions move the window from here (on macOS they replace the hidden title bar).
  const DRAG = '.titlebar, .tabbar, .toolbar, .welcome'
  const NO_DRAG =
    '.tabs, .tab, .tab-new, .tb-icon, .gsearch, .update-pill, .welcome-card, .toolbar .split, .toolbar.card, button, input, select, textarea, a, [role=button]'
  const onBar = (e: MouseEvent) => {
    const t = e.target as Element | null
    return !!t?.closest?.(DRAG) && !t.closest(NO_DRAG)
  }
  window.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || e.detail > 1 || !onBar(e)) return
    void getCurrentWindow().startDragging().catch(() => {})
  })
  window.addEventListener('dblclick', (e) => {
    if (onBar(e)) void getCurrentWindow().toggleMaximize().catch(() => {})
  })

  // Ctrl+wheel and trackpad pinch (which arrives as a wheel event with ctrlKey)
  let lastWheel = 0
  window.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      const now = Date.now()
      if (now - lastWheel < 150 || e.deltaY === 0) return
      lastWheel = now
      zoom(e.deltaY < 0 ? 'in' : 'out')
    },
    { passive: false }
  )
}
