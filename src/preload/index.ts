import { contextBridge, ipcRenderer } from 'electron'

const methods: string[] = ipcRenderer.sendSync('api:methods')
const api: Record<string, (...args: unknown[]) => Promise<unknown>> = {}
for (const m of methods) {
  api[m] = (...args: unknown[]) => ipcRenderer.invoke(m, ...args)
}

contextBridge.exposeInMainWorld('api', api)
contextBridge.exposeInMainWorld('platform', process.platform)
