// Under Tauri there is no preload script: this module gives the renderer the same
// window.api / window.on* surface that src/preload/index.ts gives it under Electron.
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { Api } from '@shared/api'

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
}
