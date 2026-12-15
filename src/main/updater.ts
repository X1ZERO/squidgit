// Auto-update from GitHub Releases.
// Windows (NSIS install): download in the background, restart to install.
// macOS: Squirrel.Mac only accepts signed apps, so unsigned builds get "Download" instead.
import { app, BrowserWindow, shell } from 'electron'
import { execFile } from 'node:child_process'
import electronUpdater from 'electron-updater'
import type { UpdateState } from '../shared/types.ts'
import { repoUrl } from '../shared/release.ts'
import * as settings from './settings.ts'

const { autoUpdater } = electronUpdater
let state: UpdateState = { status: 'idle', current: app.getVersion(), mode: 'install' }
let started = false

function send() {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('update-state', state)
}
function set(patch: Partial<UpdateState>) {
  state = { ...state, ...patch }
  send()
}

/** Is this macOS app signed with a real identity (not ad-hoc)? */
function macSigned(): Promise<boolean> {
  return new Promise((resolve) => {
    const bundle = app.getPath('exe').replace(/\/Contents\/MacOS\/[^/]+$/, '')
    execFile('codesign', ['-dv', bundle], (_e, _o, err) => resolve(/Authority=Developer ID/.test(String(err))))
  })
}

/** Where updates can come from: only installed builds (not dev, not the Windows zip). */
function updatable(): boolean {
  if (!app.isPackaged) return false
  if (process.platform === 'win32') return !process.env.PORTABLE_EXECUTABLE_DIR && /\\(Programs|Program Files)/i.test(app.getPath('exe'))
  return process.platform === 'darwin'
}

export async function start() {
  if (started) return
  started = true
  if (!updatable()) {
    state = { ...state, status: 'disabled' }
    return
  }
  const mode = process.platform === 'darwin' && !(await macSigned()) ? 'download' : 'install'
  state = { ...state, mode }
  autoUpdater.autoDownload = mode === 'install'
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.allowPrerelease = false
  autoUpdater.on('checking-for-update', () => set({ status: 'checking', error: undefined }))
  autoUpdater.on('update-not-available', () => set({ status: 'none' }))
  autoUpdater.on('update-available', (i) => set({ status: mode === 'install' ? 'downloading' : 'available', version: i.version, percent: 0 }))
  autoUpdater.on('download-progress', (p) => set({ status: 'downloading', percent: Math.round(p.percent) }))
  autoUpdater.on('update-downloaded', (i) => set({ status: 'ready', version: i.version }))
  autoUpdater.on('error', (e) => set({ status: 'error', error: friendly(e) }))
  if (settings.prefs().autoUpdate) {
    setTimeout(() => check(), 8000)
    setInterval(() => settings.prefs().autoUpdate && state.status !== 'ready' && check(), 4 * 60 * 60 * 1000)
  }
}

function friendly(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  if (/404|Cannot find latest/i.test(m)) return 'No published release found yet.'
  if (/ENOTFOUND|ETIMEDOUT|ECONNRESET|net::/i.test(m)) return "Couldn't reach GitHub. Check your connection or proxy."
  return m.split('\n')[0].slice(0, 200)
}

export function current(): UpdateState {
  return state
}

export async function check(): Promise<UpdateState> {
  if (state.status === 'disabled') return state
  if (state.status === 'downloading' || state.status === 'ready') return state
  try {
    await autoUpdater.checkForUpdates()
  } catch (e) {
    set({ status: 'error', error: friendly(e) })
  }
  return state
}

export async function install() {
  if (state.status === 'ready') {
    autoUpdater.quitAndInstall(false, true)
    return
  }
  // macOS without signing (or anything else): open the release page
  await shell.openExternal(state.version ? `${repoUrl()}/releases/tag/v${state.version}` : `${repoUrl()}/releases/latest`)
}
