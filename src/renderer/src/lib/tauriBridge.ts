// Under Tauri there is no preload script: this module gives the renderer the same
// window.api / window.on* surface that src/preload/index.ts gives it under Electron.
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { Api } from '@shared/api'
import { zoomAction } from '@shared/zoomKeys'

export const isTauri = '__TAURI_INTERNALS__' in window

/** Subscribe to a backend event; returns an unsubscribe function, like the preload's. */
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

  // Zoom: Ctrl/Cmd + '+' / '-' / '0' on every platform and keyboard layout (Electron caught
  // these before the page; here the page sends them to the backend, which zooms and saves).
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
