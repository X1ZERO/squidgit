import type {
  Account,
  Branch,
  Commit,
  CommitDetails,
  CreatePrInput,
  ProviderKind,
  PullRequest,
  Remote,
  RemoteProvider,
  RepoInfo,
  RepoStatus,
  ResetMode,
  Stash,
  Tag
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
 * Everything the renderer can ask the main process to do.
 * Each method becomes one IPC channel (see preload + main/ipc.ts).
 */
export interface Api {
  // repositories
  pickFolder(): Promise<string | null>
  recentRepos(): Promise<RepoInfo[]>
  openRepo(path: string): Promise<RepoInfo>
  forgetRepo(path: string): Promise<void>
  initRepo(path: string): Promise<RepoInfo>
  cloneRepo(url: string, parentDir: string): Promise<RepoInfo>
  openExternal(url: string): Promise<void>
  showInFolder(path: string): Promise<void>

  // reading
  log(repo: string, limit: number): Promise<Commit[]>
  commitDetails(repo: string, hash: string): Promise<CommitDetails>
  diff(repo: string, req: DiffRequest): Promise<string>
  status(repo: string): Promise<RepoStatus>
  branches(repo: string): Promise<Branch[]>
  remotes(repo: string): Promise<Remote[]>
  stashes(repo: string): Promise<Stash[]>
  tags(repo: string): Promise<Tag[]>

  // working tree
  stage(repo: string, paths: string[]): Promise<void>
  unstage(repo: string, paths: string[]): Promise<void>
  discard(repo: string, paths: string[], untracked: string[]): Promise<void>
  resolveConflict(repo: string, path: string, side: 'ours' | 'theirs'): Promise<void>
  applyPatch(repo: string, patch: string, opts: { cached: boolean; reverse: boolean }): Promise<void>
  commit(repo: string, message: string, amend: boolean): Promise<void>
  lastCommitMessage(repo: string): Promise<string>

  // branches & history
  checkout(repo: string, ref: string): Promise<void>
  checkoutRemoteBranch(repo: string, remoteBranch: string, localName: string): Promise<void>
  createBranch(repo: string, name: string, startPoint: string, checkout: boolean): Promise<void>
  deleteBranch(repo: string, name: string, force: boolean): Promise<void>
  deleteRemoteBranch(repo: string, remote: string, branch: string): Promise<void>
  renameBranch(repo: string, oldName: string, newName: string): Promise<void>
  setUpstream(repo: string, branch: string, upstream: string): Promise<void>
  merge(repo: string, ref: string, noFastForward: boolean): Promise<string>
  rebase(repo: string, onto: string): Promise<string>
  cherryPick(repo: string, hash: string): Promise<string>
  revert(repo: string, hash: string): Promise<string>
  reset(repo: string, ref: string, mode: ResetMode): Promise<void>
  continueOperation(repo: string): Promise<string>
  abortOperation(repo: string): Promise<void>

  // remotes
  fetch(repo: string, remote: string | null, prune: boolean): Promise<string>
  pull(repo: string, remote: string, branch: string, rebase: boolean): Promise<string>
  push(
    repo: string,
    remote: string,
    branch: string,
    opts: { force: boolean; setUpstream: boolean }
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

  // hosting providers (GitHub / GitLab)
  accounts(): Promise<Account[]>
  saveAccount(host: string, kind: ProviderKind, token: string): Promise<void>
  removeAccount(host: string): Promise<void>
  remoteProviders(repo: string): Promise<RemoteProvider[]>
  listPullRequests(repo: string, remote: string): Promise<PullRequest[]>
  createPullRequest(repo: string, remote: string, input: CreatePrInput): Promise<PullRequest>
  defaultBranch(repo: string, remote: string): Promise<string | null>
  checkoutPullRequest(repo: string, remote: string, pr: PullRequest): Promise<string>
}

export type ApiMethod = keyof Api
