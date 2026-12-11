import { contextBridge, ipcRenderer } from 'electron'

const methods: string[] = ipcRenderer.sendSync('api:methods')
const api: Record<string, (...args: unknown[]) => Promise<unknown>> = {}
for (const m of methods) {
  api[m] = (...args: unknown[]) => ipcRenderer.invoke(m, ...args)
}

contextBridge.exposeInMainWorld('api', api)
contextBridge.exposeInMainWorld('platform', process.platform)
contextBridge.exposeInMainWorld('onZoom', (cb: (percent: number) => void) => {
  const h = (_e: unknown, p: number) => cb(p)
  ipcRenderer.on('zoom-changed', h)
  return () => ipcRenderer.removeListener('zoom-changed', h)
})
