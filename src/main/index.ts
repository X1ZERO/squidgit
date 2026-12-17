import { app, BrowserWindow, dialog, ipcMain, shell, Menu, nativeImage, screen } from 'electron'
import { basename, join, posix } from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import * as git from './git'
import * as settings from './settings'
import * as providers from './providers'
import { envForClone, envForRepo } from './auth'
import { avatars } from './avatars'
import * as history from './history.ts'
import { parseRemoteUrl } from '../shared/remoteUrl'
import type { Api } from '../shared/api'
import type { RepoInfo, RepoSummary } from '../shared/types'
import * as updater from './updater.ts'
import { repoUrl } from '../shared/release.ts'
import os from 'node:os'
import { zoomAction, zoomPercent, ZOOM_MAX, ZOOM_MIN, ZOOM_STEP } from '../shared/zoomKeys.ts'
import { isWslPath, normalizeWslPath, parseWslPath, toUnc } from '../shared/wsl.ts'
import { showTrafficLights, TRAFFIC_LIGHTS } from '../shared/trafficLights.ts'

// Apps launched from Finder get a minimal PATH; make Homebrew / MacPorts git visible.
if (process.platform === 'darwin') {
  const extra = ['/opt/homebrew/bin', '/usr/local/bin', '/opt/local/bin']
  process.env.PATH = [...extra, process.env.PATH ?? ''].join(':')
}

// Automated UI tests (tests/e2e) run the app with its own settings folder, never the user's.
if (process.env.SQUIDGIT_USER_DATA) app.setPath('userData', process.env.SQUIDGIT_USER_DATA)

let win: BrowserWindow | null = null

/** App icon for the window/taskbar (Windows, Linux) and the macOS Dock in dev mode. */
function appIconPath(): string | undefined {
  const candidates = app.isPackaged
    ? [join(process.resourcesPath, 'icon.png')]
    : [join(__dirname, '../../build/icon.png'), join(process.cwd(), 'build/icon.png')]
  return candidates.find((p) => existsSync(p))
}

function info(path: string): RepoInfo {
  const w = parseWslPath(path)
  return w
    ? { path, name: w.linux.split('/').filter(Boolean).pop() ?? w.distro, wslDistro: w.distro }
    : { path, name: basename(path) }
}

async function openRepo(path: string): Promise<RepoInfo> {
  const p = normalizeWslPath(path)
  const root = await git.repoRoot(p).catch((e) => {
    // keep useful WSL errors (git missing in distro, WSL not installed)
    if (isWslPath(p) && /WSL|distro/.test(String(e?.message))) throw e
    throw new Error(`Not a git repository: ${path}`)
  })
  settings.addRecent(root)
  return info(root)
}

/** `wsl.exe -l -q` prints UTF-16LE with NULs. */
function listWslDistros(): Promise<string[]> {
  if (process.platform !== 'win32') return Promise.resolve([])
  return new Promise((res) => {
    execFile('wsl.exe', ['-l', '-q'], { encoding: 'buffer', windowsHide: true }, (err, stdout) => {
      if (err) return res([])
      const text = stdout.toString('utf16le').replace(/\0/g, '')
      res(
        text
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l && !/^docker-desktop/i.test(l))
      )
    })
  })
}

async function repoSummary(path: string): Promise<RepoSummary> {
  const base = info(path)
  try {
    const [st, stashes, last] = await Promise.all([
      git.status(path),
      git.stashes(path),
      git.log(path, 1).catch(() => [])
    ])
    return {
      ...base,
      branch: st.branch,
      head: st.head,
      upstream: st.upstream,
      ahead: st.ahead,
      behind: st.behind,
      changes: st.files.length,
      conflicts: st.files.filter((f) => f.conflicted).length,
      operation: st.operation,
      stashes: stashes.length,
      lastCommit: last[0] ? { subject: last[0].subject, date: last[0].date } : null
    }
  } catch (e) {
    return {
      ...base,
      branch: null,
      head: null,
      upstream: null,
      ahead: 0,
      behind: 0,
      changes: 0,
      conflicts: 0,
      operation: null,
      stashes: 0,
      lastCommit: null,
      error: e instanceof Error ? e.message : String(e)
    }
  }
}

const autoStash = () => settings.prefs().autoStash
const short = (msg: string) => {
  const first = msg.split('\n')[0].trim()
  return first.length > 48 ? first.slice(0, 47) + '…' : first
}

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
    // WSL paths are kept even when the distro isn't running (checking would start it)
    return settings.recentRepos().filter((p) => isWslPath(p) || existsSync(p)).map(info)
  },
  openRepo,
  async forgetRepo(path) {
    settings.forgetRecent(path)
  },
  async initRepo(path) {
    await git.init(path)
    return openRepo(path)
  },
  async cloneRepo(url, targetDir, accountId, submodules) {
    const account = accountId ? settings.accountById(accountId) : null
    const target = normalizeWslPath(targetDir)
    const path = await git.clone(url, target, envForClone(url, account, target), { submodules: submodules !== false })
    const parsed = parseRemoteUrl(url)
    if (account && parsed) {
      settings.setRepoAccount((await openRepo(path)).path, parsed.host, account.id)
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
    const w = parseWslPath(parts[0] ?? '')
    if (w) return toUnc(w.distro, posix.join(w.linux, ...parts.slice(1).map((x) => x.replace(/\\/g, '/'))))
    return join(...parts)
  },
  async platform() {
    return process.platform
  },
  wslDistros: listWslDistros,
  wslHome(distro) {
    return new Promise((res, rej) => {
      execFile(
        process.env.SQUIDGIT_WSL_EXE || 'wsl.exe',
        ['-d', distro, '--exec', 'sh', '-c', 'printf %s "$HOME"'],
        { windowsHide: true },
        (err, stdout) => (err ? rej(new Error(`Could not reach WSL distro ${distro}: ${err.message}`)) : res(toUnc(distro, stdout.trim() || '/')))
      )
    })
  },
  async savedTabs() {
    return settings.tabs()
  },
  async saveTabs(t) {
    settings.setTabs(t)
  },
  async workspaces() {
    return settings.workspaces()
  },
  async saveWorkspace(w) {
    return settings.saveWorkspace(w)
  },
  async deleteWorkspace(id) {
    settings.deleteWorkspace(id)
  },
  repoSummary,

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
  listFiles: git.listFiles,
  listTree: git.listTree,
  readWorkingFile: git.readWorkingFile,
  async avatars(emails) {
    return settings.prefs().authorPhotos ? avatars(emails) : {}
  },
  searchChanges: git.searchChanges,

  stage: git.stage,
  unstage: git.unstage,
  discard: (repo, paths, untracked) =>
    history.record(repo, paths.length + untracked.length === 1 ? `Discard ${[...paths, ...untracked][0]}` : `Discard ${paths.length + untracked.length} files`, 'discard', () => git.discard(repo, paths, untracked), {
      discard: { paths, untracked }
    }),
  resolveConflict: git.resolveConflict,
  conflictFile: git.conflictFile,
  saveResolution: git.saveResolution,
  restartConflict: git.restartConflict,
  resolveDelete: (repo, path) => history.record(repo, `Delete ${path}`, 'discard', () => git.resolveDelete(repo, path)),
  submodules: (repo) => git.submodules(repo),
  submoduleUpdate: (repo, paths, init) => git.submoduleUpdate(repo, paths, init),
  submoduleDiff: (repo, req) => git.submoduleDiff(repo, req),
  updateState: async () => updater.current(),
  checkForUpdates: () => updater.check(),
  installUpdate: () => updater.install(),
  async reportProblem() {
    const body = [
      '**What happened?**',
      '',
      '',
      '**What did you expect?**',
      '',
      '',
      '**Steps to reproduce**',
      '1. ',
      '',
      '---',
      `Squidgit ${app.getVersion()} · ${process.platform} ${process.arch} · ${os.release()} · Electron ${process.versions.electron}`
    ].join('\n')
    await shell.openExternal(`${repoUrl()}/issues/new?body=${encodeURIComponent(body)}`)
  },
  appInfo: async () => ({
    version: app.getVersion(),
    runtime: `Electron ${process.versions.electron}`,
    platform: process.platform,
    arch: process.arch,
    repoUrl: repoUrl()
  }),
  async openInEditor(repo, path, line) {
    const rel = posix.normalize(path.replace(/\\/g, '/'))
    if (rel.startsWith('../') || posix.isAbsolute(rel)) throw new Error('Path is outside the repository')
    const file = git.repoJoin(repo, rel)
    const cmd = settings.prefs().editor.trim()
    if (!cmd) {
      const err = await shell.openPath(file)
      if (err) throw new Error(err)
      return
    }
    // "code", "cursor", "windsurf", "subl" understand file:line with -g / plain; others just get the file
    const [bin, ...extra] = cmd.match(/"[^"]*"|\S+/g)!.map((x) => x.replace(/^"|"$/g, ''))
    const vsLike = /(^|[\\/])(code|code-insiders|cursor|windsurf|codium)(\.cmd|\.exe)?$/i.test(bin)
    const target = line && vsLike ? ['-g', `${file}:${line}`] : line && /subl/i.test(bin) ? [`${file}:${line}`] : [file]
    await new Promise<void>((resolveP, reject) => {
      // Windows editors are often .cmd shims, which need a shell; quote everything for it.
      const win = process.platform === 'win32'
      const args = [...extra, ...target]
      const child = win
        ? spawn([bin, ...args].map((a) => `"${a.replace(/"/g, '')}"`).join(' '), { shell: true, detached: true, stdio: 'ignore', windowsHide: true })
        : spawn(bin, args, { detached: true, stdio: 'ignore' })
      child.once('error', (e) => reject(new Error(`Couldn't start "${bin}": ${e.message}. Check the editor command in Settings.`)))
      child.once('spawn', () => {
        child.unref()
        resolveP()
      })
    })
  },
  applyPatch: git.applyPatch,
  commit: (repo, message, amend) =>
    history.record(repo, amend ? 'Amend last commit' : `Commit "${short(message)}"`, 'commit', () => git.commit(repo, message, amend)),
  lastCommitMessage: git.lastCommitMessage,

  checkout: (repo, ref) => history.record(repo, `Check out ${ref.length === 40 ? ref.slice(0, 7) : ref}`, 'switch', () => git.checkout(repo, ref, autoStash())),
  checkoutRemoteBranch: (repo, rb, local) =>
    history.record(repo, `Check out ${local}`, 'switch', () => git.checkoutRemoteBranch(repo, rb, local, autoStash())),
  createBranch: (repo, name, start, co) => history.record(repo, `Create branch ${name}`, 'branch', () => git.createBranch(repo, name, start, co)),
  deleteBranch: (repo, name, force) => history.record(repo, `Delete branch ${name}`, 'branch', () => git.deleteBranch(repo, name, force)),
  deleteRemoteBranch: git.deleteRemoteBranch,
  renameBranch: (repo, a, b) => history.record(repo, `Rename ${a} → ${b}`, 'branch', () => git.renameBranch(repo, a, b)),
  setUpstream: git.setUpstream,
  merge: (repo, ref, noff) => history.record(repo, `Merge ${ref}`, 'history', () => git.merge(repo, ref, noff, autoStash())),
  rebase: (repo, onto) => history.record(repo, `Rebase onto ${onto}`, 'history', () => git.rebase(repo, onto, autoStash())),
  mergeInto: (repo, source, target, noff) =>
    history.record(repo, `Merge ${source} into ${target}`, 'history', () => git.mergeInto(repo, source, target, noff, autoStash())),
  rebaseBranch: (repo, branch, onto) =>
    history.record(repo, `Rebase ${branch} onto ${onto}`, 'history', () => git.rebaseBranch(repo, branch, onto, autoStash())),
  cherryPick: (repo, hashes) =>
    history.record(repo, hashes.length === 1 ? `Cherry-pick ${hashes[0].slice(0, 7)}` : `Cherry-pick ${hashes.length} commits`, 'history', () =>
      git.cherryPick(repo, hashes)
    ),
  revert: (repo, hashes) =>
    history.record(repo, hashes.length === 1 ? `Revert ${hashes[0].slice(0, 7)}` : `Revert ${hashes.length} commits`, 'history', () => git.revert(repo, hashes)),
  reset: (repo, ref, mode) =>
    history.record(repo, `Reset (${mode}) to ${ref.length === 40 ? ref.slice(0, 7) : ref}`, 'reset', () => git.reset(repo, ref, mode), {
      move: mode === 'hard' ? 'keep' : mode,
      hardReset: mode === 'hard'
    }),
  moveBranch: (repo, branch, ref) =>
    history.record(repo, `Move ${branch} to ${ref.slice(0, 7)}`, 'branch', () => git.moveBranch(repo, branch, ref)),
  continueOperation: (repo) => history.record(repo, 'Continue merge / rebase', 'history', () => git.continueOperation(repo)),
  undo: (repo) => history.undo(repo, autoStash()),
  redo: (repo) => history.redo(repo, autoStash()),
  undoState: history.state,
  abortOperation: git.abortOperation,

  fetch: git.fetch,
  pull: (repo, remote, branch, rebase) =>
    history.record(repo, `Pull ${remote}/${branch}`, 'history', () => git.pull(repo, remote, branch, rebase, autoStash())),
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
  checkoutPullRequest: (repo, remote, pr) =>
    history.record(repo, `Check out PR #${pr.number}`, 'switch', () => providers.checkoutPullRequest(repo, remote, pr))
}

git.setAuthResolver(envForRepo)
git.setProgressSink((key, p) => {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('git-progress', { key, progress: p })
})

/** Operations that move HEAD or the working tree. Afterwards, submodules follow (Settings → Submodules). */
const MOVES_HEAD = new Set([
  'checkout',
  'checkoutRemoteBranch',
  'checkoutPullRequest',
  'pull',
  'merge',
  'rebase',
  'mergeInto',
  'rebaseBranch',
  'reset',
  'continueOperation',
  'cherryPick',
  'revert',
  'undo',
  'redo'
])

function notify(text: string, kind: 'info' | 'error' = 'info') {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('app-toast', { text, kind })
}

for (const [name, fn] of Object.entries(handlers)) {
  ipcMain.handle(name, async (_event, ...args: unknown[]) => {
    const result = await (fn as (...a: unknown[]) => unknown)(...args)
    const repo = args[0]
    if (MOVES_HEAD.has(name) && typeof repo === 'string' && settings.prefs().submodules === 'auto') {
      // the main operation already succeeded; a submodule problem is only a warning
      await git.syncSubmodulesAfterChange(repo).catch((e: unknown) =>
        notify(`Done, but updating submodules failed: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`, 'error')
      )
    }
    return result
  })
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
    backgroundColor: settings.prefs().theme === 'dark' ? '#1c1a2e' : '#fbf8ff',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    ...(process.platform === 'darwin' ? { trafficLightPosition: TRAFFIC_LIGHTS } : {}),
    icon: appIconPath(),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  // Zoom: Ctrl/Cmd + '+' / '-' / '0' on every platform and keyboard layout.
  const wc = win.webContents
  wc.on('did-finish-load', () => wc.setZoomLevel(settings.prefs().zoom))
  wc.on('before-input-event', (e, input) => {
    const act = zoomAction(input, process.platform)
    if (!act) return
    e.preventDefault()
    zoom(wc, act)
  })
  // trackpad pinch / Ctrl+wheel
  wc.setVisualZoomLevelLimits(1, 1)
  wc.on('zoom-changed', (_e, dir) => zoom(wc, dir === 'in' ? 'in' : 'out'))
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  if (process.platform === 'darwin') revealTrafficLightsOnHover(win)
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else win.loadFile(join(__dirname, '../renderer/index.html'))
}

/**
 * macOS: hide the close / minimize / zoom buttons until the pointer reaches the top-left
 * corner, so they don't push the logo and tabs aside. The pointer position is polled from
 * here because the page gets no mouse events while the pointer is over the native buttons.
 */
function revealTrafficLightsOnHover(w: BrowserWindow) {
  let shown = true
  const set = (show: boolean) => {
    if (show === shown || w.isDestroyed()) return
    shown = show
    w.setWindowButtonVisibility(show)
  }
  const tick = () => {
    if (w.isDestroyed()) return
    // full screen has its own buttons in the menu bar that slides down
    if (w.isFullScreen()) return set(true)
    set(w.isVisible() && showTrafficLights(screen.getCursorScreenPoint(), w.getContentBounds()))
  }
  set(false)
  const timer = setInterval(tick, 80)
  w.on('leave-full-screen', () => set(false))
  w.on('closed', () => clearInterval(timer))
}

function zoom(wc: Electron.WebContents, act: 'in' | 'out' | 'reset') {
  const cur = wc.getZoomLevel()
  const target = act === 'reset' ? 0 : cur + (act === 'in' ? ZOOM_STEP : -ZOOM_STEP)
  const z = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.round(target * 2) / 2))
  wc.setZoomLevel(z)
  settings.setPrefs({ zoom: z })
  wc.send('zoom-changed', zoomPercent(z))
}
const zoomFocused = (act: 'in' | 'out' | 'reset') => {
  const w = BrowserWindow.getFocusedWindow()
  if (w) zoom(w.webContents, act)
}

if (process.platform === 'win32') app.setAppUserModelId('dev.mez.squidgit')

app.whenReady().then(() => {
  // in dev the Dock would show Electron's icon; packaged builds use icon.icns
  const icon = appIconPath()
  if (process.platform === 'darwin' && !app.isPackaged && icon) app.dock?.setIcon(nativeImage.createFromPath(icon))
  // Our own shortcuts use Cmd/Ctrl+W (close tab), +T (new tab) and +R (refresh),
  // so replace Electron's default menu, which binds them to window close / reload.
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        { role: 'appMenu' },
        { role: 'editMenu' },
        {
          label: 'View',
          submenu: [
            { label: 'Actual Size', accelerator: 'Cmd+0', click: () => zoomFocused('reset') },
            { label: 'Zoom In', accelerator: 'Cmd+Plus', click: () => zoomFocused('in') },
            { label: 'Zoom Out', accelerator: 'Cmd+-', click: () => zoomFocused('out') },
            { type: 'separator' },
            { role: 'togglefullscreen' },
            { role: 'toggleDevTools' }
          ]
        },
        { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'front' }] }
      ])
    )
  } else Menu.setApplicationMenu(null)
  createWindow()
  updater.start().catch(() => {})
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
