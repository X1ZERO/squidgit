import type { Palette } from './palette'

export interface Commit {
  hash: string
  parents: string[]
  author: string
  email: string
  date: number // unix seconds
  refs: string[]
  subject: string
}

export interface CommitDetails {
  commit: Commit
  body: string
  committer: string
  files: { status: string; path: string; oldPath?: string }[]
}

export interface FileChange {
  path: string
  oldPath?: string
  /** X from porcelain status (index) */
  index: string
  /** Y from porcelain status (worktree) */
  worktree: string
  staged: boolean
  unstaged: boolean
  untracked: boolean
  conflicted: boolean
  /** set when the path is a submodule (sub repo) */
  submodule?: SubmoduleChange
}

/** What changed in a submodule, from `git status` */
export interface SubmoduleChange {
  /** checked-out commit differs from the one the parent records */
  commit: boolean
  /** files inside it are modified */
  modified: boolean
  /** untracked files inside it */
  untracked: boolean
}

export interface Submodule {
  name: string
  path: string
  url: string
  branch: string | null
  /** commit the parent repo records (index) */
  recorded: string | null
  /** commit checked out in the submodule (null when not initialized) */
  current: string | null
  /** short describe of the checked-out commit, e.g. "v1.2-3-gabc" or branch */
  describe: string | null
  state: 'ok' | 'uninitialized' | 'moved' | 'conflict'
  modified: boolean
  untracked: boolean
}

export interface SubmoduleDiff {
  path: string
  /** before / after commits (null = didn't exist / not checked out) */
  from: string | null
  to: string | null
  /** commits in to but not from (newest first) */
  added: { hash: string; subject: string; author: string; date: number }[]
  /** commits in from but not to: moved backwards or to another branch */
  removed: { hash: string; subject: string; author: string; date: number }[]
  /** the commits aren't available in the submodule (not fetched / not initialized) */
  unknown: boolean
  modified: boolean
  untracked: boolean
  initialized: boolean
}

export type RepoOperation = 'merge' | 'rebase' | 'cherry-pick' | 'revert' | null

export interface RepoStatus {
  branch: string | null // null = detached
  head: string | null
  upstream: string | null
  ahead: number
  behind: number
  files: FileChange[]
  operation: RepoOperation
}

export interface Branch {
  name: string // e.g. "main" or "origin/main"
  shortName: string // without remote prefix
  remote: string | null
  current: boolean
  hash: string
  upstream: string | null
  ahead: number
  behind: number
  subject: string
  /** set when the branch is checked out in a (possibly other) worktree */
  worktreePath: string | null
}

export interface Remote {
  name: string
  fetchUrl: string
  pushUrl: string
}

export interface Stash {
  index: number
  ref: string
  hash: string
  message: string
}

export interface Tag {
  name: string
  hash: string
}

export interface RepoInfo {
  path: string
  name: string
  /** set for repos inside a WSL2 distro */
  wslDistro?: string
}

export interface Workspace {
  id: string
  name: string
  repos: string[]
}

/** One-line status for dashboards. */
export interface RepoSummary {
  path: string
  name: string
  wslDistro?: string
  branch: string | null
  head: string | null
  upstream: string | null
  ahead: number
  behind: number
  changes: number
  conflicts: number
  operation: RepoOperation
  stashes: number
  lastCommit: { subject: string; date: number } | null
  error?: string
}

export type ProviderKind = 'github' | 'gitlab' | 'other'

/** A saved identity: token for HTTPS + API, optional SSH key and commit identity. */
export interface Account {
  id: string
  label: string
  host: string
  kind: ProviderKind
  username: string
  hasToken: boolean
  sshKeyPath: string
  /** key path inside WSL distros, e.g. ~/.ssh/id_ed25519_work (Windows keys on /mnt/c have unsafe permissions) */
  wslSshKeyPath: string
  name: string // commit author name (optional)
  email: string // commit author email (optional)
}

export interface AccountInput {
  id?: string
  label: string
  host: string
  kind: ProviderKind
  username: string
  /** empty = keep the existing token when editing */
  token: string
  sshKeyPath: string
  wslSshKeyPath: string
  name: string
  email: string
}

/** Which account a repository uses for one host. */
export interface RepoAccount {
  host: string
  remotes: string[]
  accountId: string | null
  /** true when picked automatically (only one account for that host) */
  auto: boolean
}

export type AutoStashMode = 'carry' | 'keep' | 'off'

/** 'dark' = pastel dark (purple), 'dark-plain' = neutral dark */
export type ThemePref = 'light' | 'dark' | 'dark-plain' | 'system'

export interface Prefs {
  /** pastel light, pastel dark, or follow the OS */
  theme: ThemePref
  /** look up author photos (Gravatar / GitHub); off = initials only, no network */
  authorPhotos: boolean
  /** carry = stash, switch, re-apply; keep = leave changes parked on the old branch; off = plain git */
  autoStash: AutoStashMode
  cloneDir: string
  /** clone into <cloneDir>/<host>/<owner>/<repo> */
  cloneByOwner: boolean
  /** command to open files in, e.g. "code" or "cursor"; empty = system default app */
  editor: string
  /** check GitHub for new versions */
  autoUpdate: boolean
  /** update submodules after checkout, pull, merge and reset */
  submodules: 'auto' | 'off'
  /** zoom level: 0 = 100%, each step is about 20% (the scale 1.x used, so saved values carry over) */
  zoom: number
  /** custom colours on top of the theme; empty = the theme's own */
  palette: Palette
}

export interface Worktree {
  path: string
  head: string
  branch: string | null
  main: boolean
  current: boolean
  locked: boolean
  prunable: boolean
}

export interface PullRequest {
  number: number
  title: string
  author: string
  sourceBranch: string
  targetBranch: string
  url: string
  draft: boolean
  updatedAt: string
  fromFork: boolean
}

export interface RemoteProvider {
  remote: string
  kind: ProviderKind | null
  host: string
  path: string // owner/repo or group/subgroup/project
  webUrl: string
}

export interface CreatePrInput {
  title: string
  body: string
  head: string
  base: string
  draft: boolean
}

export type ResetMode = 'soft' | 'mixed' | 'hard'

export type MergeMethod = 'merge' | 'squash' | 'rebase'

export interface FileHistoryEntry {
  commit: Commit
  /** path of the file in this commit (changes across renames) */
  path: string
  oldPath?: string
  status: string
}

export interface BlameLine {
  line: number
  text: string
  hash: string
  author: string
  date: number
  summary: string
  /** first line of a run of lines from the same commit */
  groupStart: boolean
}

export interface ConflictFile {
  path: string
  /** working-tree text with conflict markers (null when binary or deleted) */
  text: string | null
  binary: boolean
  /** deleted in the working tree (modify/delete conflict) */
  missing: boolean
  operation: string | null
  hasBase: boolean
  hasOurs: boolean
  hasTheirs: boolean
}

export interface GitProgress {
  /** e.g. "Receiving objects" */
  phase: string
  percent: number | null
  /** the command being run, e.g. "fetch" */
  command: string
}

export type UpdateStatus = 'disabled' | 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'error'
export interface UpdateState {
  status: UpdateStatus
  /** running version */
  current: string
  /** newest version found */
  version?: string
  percent?: number
  error?: string
  /** "install" = downloads and restarts in place; "download" = opens the release page (unsigned macOS) */
  mode: 'install' | 'download'
}
