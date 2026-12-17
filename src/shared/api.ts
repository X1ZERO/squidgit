import type {
  Account,
  AccountInput,
  BlameLine,
  Branch,
  Commit,
  CommitDetails,
  CreatePrInput,
  FileHistoryEntry,
  MergeMethod,
  Prefs,
  PullRequest,
  Remote,
  RemoteProvider,
  RepoAccount,
  RepoInfo,
  RepoStatus,
  RepoSummary,
  Workspace,
  ResetMode,
  Stash,
  Tag,
  Worktree
} from './types'

export interface DiffRequest {
  path: string
  oldPath?: string
  /** diff of the index vs HEAD */
  staged?: boolean
  /** show the change introduced by this commit */
  commit?: string
  untracked?: boolean
}

/**
 * Everything the UI can ask the backend to do. Each call goes through one Tauri command
 * (src/renderer/src/lib/tauriBridge.ts → src-tauri/src/api.rs).
 */
export interface Api {
  // repositories
  pickFolder(defaultPath?: string): Promise<string | null>
  pickFile(defaultPath?: string): Promise<string | null>
  recentRepos(): Promise<RepoInfo[]>
  openRepo(path: string): Promise<RepoInfo>
  forgetRepo(path: string): Promise<void>
  initRepo(path: string): Promise<RepoInfo>
  /** clone into exactly `targetDir` (created if missing) */
  cloneRepo(url: string, targetDir: string, accountId: string | null, submodules?: boolean): Promise<RepoInfo>
  openExternal(url: string): Promise<void>
  showInFolder(path: string): Promise<void>
  joinPath(...parts: string[]): Promise<string>
  platform(): Promise<string>

  // WSL2 (Windows only; empty elsewhere)
  wslDistros(): Promise<string[]>
  /** the distro user's home as a \\wsl.localhost path */
  wslHome(distro: string): Promise<string>

  // tabs, workspaces & dashboard
  savedTabs(): Promise<{ paths: (string | null)[]; active: number }>
  saveTabs(t: { paths: (string | null)[]; active: number }): Promise<void>
  workspaces(): Promise<Workspace[]>
  saveWorkspace(w: { id?: string; name: string; repos: string[] }): Promise<Workspace>
  deleteWorkspace(id: string): Promise<void>
  repoSummary(path: string): Promise<RepoSummary>

  // reading
  log(repo: string, limit: number): Promise<Commit[]>
  commitDetails(repo: string, hash: string): Promise<CommitDetails>
  diff(repo: string, req: DiffRequest): Promise<string>
  status(repo: string): Promise<RepoStatus>
  branches(repo: string): Promise<Branch[]>
  remotes(repo: string): Promise<Remote[]>
  stashes(repo: string): Promise<Stash[]>
  tags(repo: string): Promise<Tag[]>

  // detective mode
  fileHistory(repo: string, path: string, limit: number): Promise<FileHistoryEntry[]>
  blame(repo: string, path: string, rev: string | null): Promise<BlameLine[]>
  fileAt(repo: string, rev: string, path: string): Promise<string>
  listFiles(repo: string): Promise<string[]>
  /** every file in a commit (project view at that commit) */
  listTree(repo: string, rev: string): Promise<string[]>
  readWorkingFile(repo: string, path: string): Promise<{ text: string | null; size: number; binary: boolean }>
  /** author photos as data: URLs (null = none); empty when author photos are off */
  avatars(emails: string[]): Promise<Record<string, string | null>>
  /** commits whose diff adds/removes `text` (pickaxe -S) or matches a regex (-G) */
  searchChanges(repo: string, text: string, regex: boolean, path: string | null, limit: number): Promise<Commit[]>

  // working tree
  stage(repo: string, paths: string[]): Promise<void>
  unstage(repo: string, paths: string[]): Promise<void>
  discard(repo: string, paths: string[], untracked: string[]): Promise<void>
  resolveConflict(repo: string, path: string, side: 'ours' | 'theirs'): Promise<void>
  conflictFile(repo: string, path: string): Promise<import('./types').ConflictFile>
  saveResolution(repo: string, path: string, text: string, stage: boolean): Promise<void>
  restartConflict(repo: string, path: string): Promise<void>
  resolveDelete(repo: string, path: string): Promise<void>
  /** open a repo file in the editor from Settings (or the system default app); line is 1-based */
  openInEditor(repo: string, path: string, line?: number): Promise<void>
  submodules(repo: string): Promise<import('./types').Submodule[]>
  /** init (when needed) and update; empty paths = all */
  submoduleUpdate(repo: string, paths: string[], init: boolean): Promise<void>
  submoduleDiff(repo: string, req: { path: string; staged?: boolean; commit?: string }): Promise<import('./types').SubmoduleDiff>
  updateState(): Promise<import('./types').UpdateState>
  checkForUpdates(): Promise<import('./types').UpdateState>
  /** restart into the downloaded update, or open the release page */
  installUpdate(): Promise<void>
  /** open a pre-filled GitHub issue */
  reportProblem(): Promise<void>
  appInfo(): Promise<{ version: string; /** e.g. "Tauri 2.9.0" */ runtime: string; platform: string; arch: string; repoUrl: string }>
  applyPatch(repo: string, patch: string, opts: { cached: boolean; reverse: boolean }): Promise<void>
  commit(repo: string, message: string, amend: boolean): Promise<void>
  lastCommitMessage(repo: string): Promise<string>

  // branches & history (checkout-type calls return a message about auto-stash)
  checkout(repo: string, ref: string): Promise<string>
  checkoutRemoteBranch(repo: string, remoteBranch: string, localName: string): Promise<string>
  createBranch(repo: string, name: string, startPoint: string, checkout: boolean): Promise<void>
  deleteBranch(repo: string, name: string, force: boolean): Promise<void>
  deleteRemoteBranch(repo: string, remote: string, branch: string): Promise<string>
  renameBranch(repo: string, oldName: string, newName: string): Promise<void>
  setUpstream(repo: string, branch: string, upstream: string): Promise<void>
  merge(repo: string, ref: string, noFastForward: boolean): Promise<string>
  rebase(repo: string, onto: string): Promise<string>
  /** hashes are applied in the order given (pass oldest first) */
  cherryPick(repo: string, hashes: string[]): Promise<string>
  revert(repo: string, hashes: string[]): Promise<string>
  reset(repo: string, ref: string, mode: ResetMode): Promise<string>
  /** move a branch that is not checked out to another commit */
  moveBranch(repo: string, branch: string, ref: string): Promise<void>
  /** drag-and-drop: merge `source` into `target` (switching to target first) */
  mergeInto(repo: string, source: string, target: string, noFastForward: boolean): Promise<string>
  /** drag-and-drop: rebase `branch` onto `onto` (switching to branch first) */
  rebaseBranch(repo: string, branch: string, onto: string): Promise<string>
  continueOperation(repo: string): Promise<string>

  // undo / redo of local operations
  undo(repo: string): Promise<string>
  redo(repo: string): Promise<string>
  undoState(repo: string): Promise<{ undo: string | null; redo: string | null; undoPushed: boolean }>
  abortOperation(repo: string): Promise<void>

  // remotes
  fetch(repo: string, remote: string | null, prune: boolean): Promise<string>
  pull(repo: string, remote: string, branch: string, rebase: boolean): Promise<string>
  push(
    repo: string,
    remote: string,
    branch: string,
    opts: { force: boolean; setUpstream: boolean; remoteBranch?: string }
  ): Promise<string>
  addRemote(repo: string, name: string, url: string): Promise<void>
  removeRemote(repo: string, name: string): Promise<void>
  renameRemote(repo: string, oldName: string, newName: string): Promise<void>
  setRemoteUrl(repo: string, name: string, url: string): Promise<void>

  // stash
  stashSave(repo: string, message: string, includeUntracked: boolean): Promise<void>
  stashApply(repo: string, index: number, pop: boolean): Promise<void>
  stashDrop(repo: string, index: number): Promise<void>

  // tags
  createTag(repo: string, name: string, ref: string, message: string): Promise<void>
  deleteTag(repo: string, name: string): Promise<void>
  pushTag(repo: string, remote: string, name: string): Promise<string>

  // worktrees
  worktrees(repo: string): Promise<Worktree[]>
  addWorktree(
    repo: string,
    path: string,
    opts: { branch: string; newBranch: boolean; startPoint: string }
  ): Promise<RepoInfo>
  removeWorktree(repo: string, path: string, force: boolean): Promise<void>
  lockWorktree(repo: string, path: string, lock: boolean): Promise<void>
  pruneWorktrees(repo: string): Promise<string>

  // accounts & preferences
  accounts(): Promise<Account[]>
  saveAccount(input: AccountInput): Promise<Account>
  removeAccount(id: string): Promise<void>
  repoAccounts(repo: string): Promise<RepoAccount[]>
  setRepoAccount(repo: string, host: string, accountId: string | null): Promise<void>
  prefs(): Promise<Prefs>
  setPrefs(p: Partial<Prefs>): Promise<Prefs>

  // hosting providers (GitHub / GitLab)
  remoteProviders(repo: string): Promise<RemoteProvider[]>
  listPullRequests(repo: string, remote: string): Promise<PullRequest[]>
  createPullRequest(repo: string, remote: string, input: CreatePrInput): Promise<PullRequest>
  mergePullRequest(repo: string, remote: string, pr: PullRequest, method: MergeMethod, deleteBranch: boolean): Promise<string>
  defaultBranch(repo: string, remote: string): Promise<string | null>
  checkoutPullRequest(repo: string, remote: string, pr: PullRequest): Promise<string>
}

export type ApiMethod = keyof Api
