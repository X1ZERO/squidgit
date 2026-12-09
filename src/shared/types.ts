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
}

export type ProviderKind = 'github' | 'gitlab'

export interface Account {
  host: string
  kind: ProviderKind
  hasToken: boolean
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
