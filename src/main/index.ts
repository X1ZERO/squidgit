import { app, BrowserWindow, dialog, ipcMain, shell, Menu } from 'electron'
import { basename, join } from 'node:path'
import { existsSync } from 'node:fs'
import * as git from './git'
import * as settings from './settings'
import * as providers from './providers'
import type { Api } from '../shared/api'
import type { RepoInfo } from '../shared/types'

// Apps launched from Finder get a minimal PATH; make Homebrew / MacPorts git visible.
if (process.platform === 'darwin') {
  const extra = ['/opt/homebrew/bin', '/usr/local/bin', '/opt/local/bin']
  process.env.PATH = [...extra, process.env.PATH ?? ''].join(':')
}

let win: BrowserWindow | null = null

const info = (path: string): RepoInfo => ({ path, name: basename(path) })

async function openRepo(path: string): Promise<RepoInfo> {
  const root = await git.repoRoot(path).catch(() => {
    throw new Error(`Not a git repository: ${path}`)
  })
  settings.addRecent(root)
  win?.setTitle(`${basename(root)} — Squidgit`)
  return info(root)
}

const handlers: Api = {
  async pickFolder() {
    const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory', 'createDirectory'] })
    return r.canceled ? null : r.filePaths[0]
  },
  async recentRepos() {
    return settings.recentRepos().filter((p) => existsSync(p)).map(info)
  },
  openRepo,
  async forgetRepo(path) {
    settings.forgetRecent(path)
  },
  async initRepo(path) {
    await git.init(path)
    return openRepo(path)
  },
  async cloneRepo(url, parentDir) {
    return openRepo(await git.clone(url, parentDir))
  },
  async openExternal(url) {
    if (/^https?:\/\//i.test(url)) await shell.openExternal(url)
  },
  async showInFolder(path) {
    shell.showItemInFolder(path)
  },

  log: git.log,
  commitDetails: git.commitDetails,
  diff: git.diff,
  status: git.status,
  branches: git.branches,
  remotes: git.remotes,
  stashes: git.stashes,
  tags: git.tags,

  stage: git.stage,
  unstage: git.unstage,
  discard: git.discard,
  resolveConflict: git.resolveConflict,
  applyPatch: git.applyPatch,
  commit: git.commit,
  lastCommitMessage: git.lastCommitMessage,

  checkout: git.checkout,
  checkoutRemoteBranch: git.checkoutRemoteBranch,
  createBranch: git.createBranch,
  deleteBranch: git.deleteBranch,
  deleteRemoteBranch: git.deleteRemoteBranch,
  renameBranch: git.renameBranch,
  setUpstream: git.setUpstream,
  merge: git.merge,
  rebase: git.rebase,
  cherryPick: git.cherryPick,
  revert: git.revert,
  reset: git.reset,
  continueOperation: git.continueOperation,
  abortOperation: git.abortOperation,

  fetch: git.fetch,
  pull: git.pull,
  push: git.push,
  addRemote: git.addRemote,
  removeRemote: git.removeRemote,
  renameRemote: git.renameRemote,
  setRemoteUrl: git.setRemoteUrl,

  stashSave: git.stashSave,
  stashApply: git.stashApply,
  stashDrop: git.stashDrop,

  createTag: git.createTag,
  deleteTag: git.deleteTag,
  pushTag: git.pushTag,

  async accounts() {
    return settings.accounts()
  },
  async saveAccount(host, kind, token) {
    settings.saveAccount(host, kind, token)
  },
  async removeAccount(host) {
    settings.removeAccount(host)
  },
  remoteProviders: providers.remoteProviders,
  listPullRequests: providers.listPullRequests,
  createPullRequest: providers.createPullRequest,
  defaultBranch: providers.defaultBranch,
  checkoutPullRequest: providers.checkoutPullRequest
}

for (const [name, fn] of Object.entries(handlers)) {
  ipcMain.handle(name, (_event, ...args: unknown[]) => (fn as (...a: unknown[]) => unknown)(...args))
}
// The preload asks for the method list once, so the API is defined in one place.
ipcMain.on('api:methods', (event) => {
  event.returnValue = Object.keys(handlers)
})

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title: 'Squidgit',
    backgroundColor: '#14161b',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else win.loadFile(join(__dirname, '../renderer/index.html'))
}

app.whenReady().then(() => {
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null)
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
