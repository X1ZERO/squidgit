import { app, BrowserWindow, dialog, ipcMain, shell, Menu } from 'electron'
import { basename, join, resolve } from 'node:path'
import { existsSync } from 'node:fs'
import * as git from './git'
import * as settings from './settings'
import * as providers from './providers'
import { envForClone, envForRepo } from './auth'
import { parseRemoteUrl } from '../shared/remoteUrl'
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

const autoStash = () => settings.prefs().autoStash

/** Apply an account's commit identity to a repo (only if the account has one). */
async function applyIdentity(repo: string, accountId: string | null) {
  const acc = accountId ? settings.accountById(accountId) : null
  if (acc?.name) await git.run(repo, ['config', 'user.name', acc.name])
  if (acc?.email) await git.run(repo, ['config', 'user.email', acc.email])
}

const handlers: Api = {
  async pickFolder(defaultPath) {
    const r = await dialog.showOpenDialog(win!, {
      defaultPath,
      properties: ['openDirectory', 'createDirectory']
    })
    return r.canceled ? null : r.filePaths[0]
  },
  async pickFile(defaultPath) {
    const r = await dialog.showOpenDialog(win!, { defaultPath, properties: ['openFile', 'showHiddenFiles'] })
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
  async cloneRepo(url, targetDir, accountId) {
    const account = accountId ? settings.accountById(accountId) : null
    const path = await git.clone(url, targetDir, envForClone(url, account))
    const parsed = parseRemoteUrl(url)
    if (account && parsed) {
      settings.setRepoAccount(resolve(path), parsed.host, account.id)
      await applyIdentity(path, account.id)
    }
    return openRepo(path)
  },
  async openExternal(url) {
    if (/^https?:\/\//i.test(url)) await shell.openExternal(url)
  },
  async showInFolder(path) {
    shell.showItemInFolder(path)
  },
  async joinPath(...parts) {
    return join(...parts)
  },

  log: git.log,
  commitDetails: git.commitDetails,
  diff: git.diff,
  status: git.status,
  branches: git.branches,
  remotes: git.remotes,
  stashes: git.stashes,
  tags: git.tags,

  fileHistory: git.fileHistory,
  blame: git.blame,
  fileAt: git.fileAt,
  searchChanges: git.searchChanges,

  stage: git.stage,
  unstage: git.unstage,
  discard: git.discard,
  resolveConflict: git.resolveConflict,
  applyPatch: git.applyPatch,
  commit: git.commit,
  lastCommitMessage: git.lastCommitMessage,

  checkout: (repo, ref) => git.checkout(repo, ref, autoStash()),
  checkoutRemoteBranch: (repo, rb, local) => git.checkoutRemoteBranch(repo, rb, local, autoStash()),
  createBranch: git.createBranch,
  deleteBranch: git.deleteBranch,
  deleteRemoteBranch: git.deleteRemoteBranch,
  renameBranch: git.renameBranch,
  setUpstream: git.setUpstream,
  merge: (repo, ref, noff) => git.merge(repo, ref, noff, autoStash()),
  rebase: (repo, onto) => git.rebase(repo, onto, autoStash()),
  cherryPick: git.cherryPick,
  revert: git.revert,
  reset: git.reset,
  moveBranch: git.moveBranch,
  continueOperation: git.continueOperation,
  abortOperation: git.abortOperation,

  fetch: git.fetch,
  pull: (repo, remote, branch, rebase) => git.pull(repo, remote, branch, rebase, autoStash()),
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

  worktrees: git.worktrees,
  async addWorktree(repo, path, opts) {
    const created = await git.addWorktree(repo, path, opts)
    // a new worktree uses the same accounts as the repo it came from
    for (const [host, id] of Object.entries(settings.repoAccountMap(repo))) settings.setRepoAccount(created, host, id)
    return openRepo(created)
  },
  removeWorktree: git.removeWorktree,
  lockWorktree: git.lockWorktree,
  pruneWorktrees: git.pruneWorktrees,

  async accounts() {
    return settings.accounts()
  },
  async saveAccount(input) {
    return settings.saveAccount(input)
  },
  async removeAccount(id) {
    settings.removeAccount(id)
  },
  async repoAccounts(repo) {
    const remotes = await git.remotes(repo)
    const byHost = new Map<string, string[]>()
    for (const r of remotes) {
      const host = parseRemoteUrl(r.pushUrl || r.fetchUrl)?.host
      if (host) byHost.set(host, [...(byHost.get(host) ?? []), r.name])
    }
    const map = settings.repoAccountMap(repo)
    return [...byHost].map(([host, names]) => {
      if (map[host] === settings.SYSTEM) return { host, remotes: names, accountId: settings.SYSTEM, auto: false }
      const { account, auto } = settings.resolveAccount(repo, host)
      return { host, remotes: names, accountId: account?.id ?? null, auto }
    })
  },
  async setRepoAccount(repo, host, accountId) {
    settings.setRepoAccount(repo, host, accountId)
    if (accountId && accountId !== settings.SYSTEM) await applyIdentity(repo, accountId)
  },
  async prefs() {
    return settings.prefs()
  },
  async setPrefs(p) {
    return settings.setPrefs(p)
  },

  remoteProviders: providers.remoteProviders,
  listPullRequests: providers.listPullRequests,
  createPullRequest: providers.createPullRequest,
  mergePullRequest: providers.mergePullRequest,
  defaultBranch: providers.defaultBranch,
  checkoutPullRequest: providers.checkoutPullRequest
}

git.setAuthResolver(envForRepo)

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
