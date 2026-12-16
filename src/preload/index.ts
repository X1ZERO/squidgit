import { contextBridge, ipcRenderer } from 'electron'

const methods: string[] = ipcRenderer.sendSync('api:methods')
const api: Record<string, (...args: unknown[]) => Promise<unknown>> = {}
for (const m of methods) {
  api[m] = (...args: unknown[]) => ipcRenderer.invoke(m, ...args)
}

contextBridge.exposeInMainWorld('api', api)
contextBridge.exposeInMainWorld('platform', process.platform)
contextBridge.exposeInMainWorld('onGitProgress', (cb: (key: string, p: unknown) => void) => {
  const h = (_e: unknown, m: { key: string; progress: unknown }) => cb(m.key, m.progress)
  ipcRenderer.on('git-progress', h)
  return () => ipcRenderer.removeListener('git-progress', h)
})
contextBridge.exposeInMainWorld('onUpdateState', (cb: (s: unknown) => void) => {
  const h = (_e: unknown, s: unknown) => cb(s)
  ipcRenderer.on('update-state', h)
  return () => ipcRenderer.removeListener('update-state', h)
})
contextBridge.exposeInMainWorld('onAppToast', (cb: (t: { text: string; kind: 'info' | 'error' }) => void) => {
  const h = (_e: unknown, t: { text: string; kind: 'info' | 'error' }) => cb(t)
  ipcRenderer.on('app-toast', h)
  return () => ipcRenderer.removeListener('app-toast', h)
})
contextBridge.exposeInMainWorld('onZoom', (cb: (percent: number) => void) => {
  const h = (_e: unknown, p: number) => cb(p)
  ipcRenderer.on('zoom-changed', h)
  return () => ipcRenderer.removeListener('zoom-changed', h)
})
