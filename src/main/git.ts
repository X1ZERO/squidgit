/**
 * Thin wrapper around the git CLI. Uses only Node built-ins so it can be
 * unit-tested without Electron. Every call is spawned without a shell, so
 * branch names, paths and messages are passed as plain arguments.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, posix, resolve } from 'node:path'
import { parseWslPath, toUnc } from '../shared/wsl.ts'
import type {
  AutoStashMode,
  BlameLine,
  Branch,
  Commit,
  CommitDetails,
  FileChange,
  Remote,
  RepoOperation,
  RepoStatus,
  ResetMode,
  Stash,
  Tag,
  FileHistoryEntry,
  Worktree
} from '../shared/types'

const FS = '\x1f' // field separator
const RS = '\x1e' // record separator
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'

export class GitError extends Error {
  code: number | null
  stdout: string
  stderr: string
  constructor(message: string, code: number | null, stdout: string, stderr: string) {
    super(message)
    this.code = code
    this.stdout = stdout
    this.stderr = stderr
  }
}

// ---------------------------------------------------------------- WSL2 + paths

/**
 * Repos inside WSL2 (\\wsl.localhost\<distro>\...) are driven by the distro's own
 * git through `wsl.exe --exec git`, which is far faster than Windows git over the
 * 9P file share and uses the Linux user's config, SSH keys and file modes.
 */
const wslExe = () => process.env.SQUIDGIT_WSL_EXE || 'wsl.exe'

/** Path for Node's fs. Windows opens \\wsl.localhost paths directly; tests map them to a folder. */
export function fsPath(p: string): string {
  const root = process.env.SQUIDGIT_TEST_WSL_ROOT
  const w = root ? parseWslPath(p) : null
  return w ? join(root!, w.linux) : p
}

/** A path printed by git (e.g. /home/mez/app) → the path Squidgit uses. */
export function fromGit(repo: string, p: string): string {
  const w = parseWslPath(repo)
  if (w) return p.startsWith('/') ? toUnc(w.distro, p) : p
  return resolve(p)
}

/** A path Squidgit has → the path to give git as an argument. */
export function toGit(repo: string, p: string): string {
  const w = parseWslPath(repo)
  if (!w) return p
  return parseWslPath(p)?.linux ?? p.replace(/\\/g, '/')
}

/** Join a repo path with a repo-relative path. */
export function repoJoin(repo: string, rel: string): string {
  const w = parseWslPath(repo)
  return w ? toUnc(w.distro, posix.join(w.linux, rel)) : join(repo, rel)
}

function parentDir(p: string): string {
  const w = parseWslPath(p)
  return w ? toUnc(w.distro, posix.dirname(w.linux)) : dirname(p)
}

interface RunOptions {
  input?: string
  /** exit codes treated as success (default [0]) */
  okCodes?: number[]
  /** extra environment (credentials for network commands) */
  env?: Record<string, string>
  /** report git's progress lines (fetch/pull/push/clone) under this key */
  progressKey?: string
}

import type { GitProgress, Submodule, SubmoduleDiff } from '../shared/types.ts'
export type { GitProgress }
type ProgressSink = (key: string, p: GitProgress | null) => void
let progressSink: ProgressSink = () => {}
export function setProgressSink(fn: ProgressSink) {
  progressSink = fn
}
const PROGRESS_CMDS = new Set(['fetch', 'pull', 'push', 'clone'])
const PROGRESS_LINE = /^(?:remote:\s*)?([A-Za-z][A-Za-z ]*?):\s+(\d{1,3})%/
/** drop git's progress lines so error messages and output stay readable */
function stripProgress(text: string): string {
  return text
    .split(/\r?\n/)
    .map((l) => l.split('\r').pop()!)
    .filter((l) => !PROGRESS_LINE.test(l.trim()))
    .join('\n')
}

/**
 * Supplies credentials for commands that talk to a remote. Set by the main
 * process (see main/auth.ts); tests leave it unset and use system credentials.
 */
type AuthResolver = (repo: string, remote: string | null) => Promise<Record<string, string>>
let authResolver: AuthResolver = async () => ({})
export function setAuthResolver(fn: AuthResolver) {
  authResolver = fn
}

/** Run a command that contacts `remote` (null = all remotes) with the repo's account credentials. */
async function net(repo: string, args: string[], remote: string | null, opts: RunOptions = {}) {
  const env = await authResolver(repo, remote)
  return runFull(repo, args, { progressKey: repo, ...opts, env: { ...env, ...opts.env } })
}

export function run(repo: string, args: string[], opts: RunOptions = {}): Promise<string> {
  return runFull(repo, args, opts).then((r) => r.stdout)
}

export function runFull(
  repo: string,
  args: string[],
  opts: RunOptions = {}
): Promise<{ stdout: string; stderr: string; code: number }> {
  const ok = opts.okCodes ?? [0]
  const key = opts.progressKey
  const command = args[0]
  const progress = key !== undefined && PROGRESS_CMDS.has(command)
  if (progress && !args.includes('--progress')) args = [command, '--progress', ...args.slice(1)]
  const gitArgs = ['-c', 'core.quotepath=false', '-c', 'color.ui=false', ...args]
  const gitEnv: Record<string, string> = {
    GIT_TERMINAL_PROMPT: '0',
    GIT_EDITOR: ':',
    GIT_MERGE_AUTOEDIT: 'no',
    LC_ALL: 'C',
    LANG: 'C',
    ...opts.env
  }
  const wsl = parseWslPath(repo)
  return new Promise((resolvePromise, reject) => {
    const child = wsl
      ? spawn(wslExe(), ['-d', wsl.distro, '--cd', wsl.linux, '--exec', 'git', ...gitArgs], {
          windowsHide: true,
          // WSLENV lists the variables Windows forwards into the distro
          env: { ...process.env, ...gitEnv, WSLENV: wslEnv(process.env.WSLENV, Object.keys(gitEnv)) }
        })
      : spawn('git', gitArgs, { cwd: repo, windowsHide: true, env: { ...process.env, ...gitEnv } })
    const out: Buffer[] = []
    const err: Buffer[] = []
    child.stdout.on('data', (d: Buffer) => out.push(d))
    let tail = ''
    let lastSent = 0
    let lastKey = ''
    child.stderr.on('data', (d: Buffer) => {
      err.push(d)
      if (!progress) return
      tail = (tail + d.toString('utf8')).slice(-400)
      const segs = tail.split(/[\r\n]/).map((x) => x.trim()).filter(Boolean)
      for (let i = segs.length - 1; i >= 0; i--) {
        const m = PROGRESS_LINE.exec(segs[i])
        if (!m) continue
        const now = Date.now()
        const k = m[1] + m[2]
        if (k !== lastKey && (now - lastSent > 120 || m[2] === '100')) {
          lastSent = now
          lastKey = k
          progressSink(key!, { phase: m[1], percent: Math.min(100, +m[2]), command })
        }
        break
      }
    })
    if (progress) progressSink(key!, { phase: 'Connecting', percent: null, command })
    child.on('error', (e) =>
      reject(
        new GitError(
          wsl
            ? `Could not start WSL (${e.message}). Is WSL installed and is the "${wsl.distro}" distro available?`
            : `Could not run git: ${e.message}. Is git installed and on PATH?`,
          null,
          '',
          ''
        )
      )
    )
    child.on('close', (code) => {
      if (progress) progressSink(key!, null)
      const stdout = Buffer.concat(out).toString('utf8')
      const rawErr = Buffer.concat(err).toString('utf8')
      const stderr = progress ? stripProgress(rawErr).trim() : rawErr
      if (code !== null && ok.includes(code)) resolvePromise({ stdout, stderr, code })
      else {
        let msg = (stderr || stdout).trim() || `git ${args[0]} failed with code ${code}`
        if (wsl && /execvpe\(git\) failed|git: not found|No such file or directory/.test(stderr) && !stdout)
          msg = `git is not installed in WSL distro "${wsl.distro}". Install it there: sudo apt install git`
        reject(new GitError(msg, code, stdout, stderr))
      }
    })
    if (opts.input !== undefined) child.stdin.end(opts.input)
    else child.stdin.end()
  })
}

/** WSLENV value forwarding `keys` (merged with any existing WSLENV). */
export function wslEnv(existing: string | undefined, keys: string[]): string {
  const items = (existing ?? '').split(':').filter(Boolean)
  const names = new Set(items.map((i) => i.split('/')[0]))
  for (const k of keys) if (!names.has(k)) items.push(k)
  return items.join(':')
}

/** Run with many paths without exceeding command line limits (Windows ~32k). */
async function runChunked(repo: string, args: string[], paths: string[]): Promise<void> {
  for (let i = 0; i < paths.length; i += 100) {
    await run(repo, [...args, '--', ...paths.slice(i, i + 100)])
  }
}

// ---------------------------------------------------------------- repository

export async function repoRoot(path: string): Promise<string> {
  const out = await run(path, ['rev-parse', '--show-toplevel'])
  return fromGit(path, out.trim())
}

export async function init(path: string): Promise<void> {
  await run(path, ['init'])
}

/** Clone into `target`, creating parent folders. `target` must not exist or be empty. */
export async function clone(
  url: string,
  target: string,
  env: Record<string, string> = {},
  opts?: { submodules?: boolean }
): Promise<string> {
  if (existsSync(fsPath(target)) && (await readdir(fsPath(target))).length > 0)
    throw new Error(`Folder is not empty: ${target}`)
  const parent = parentDir(target)
  await mkdir(fsPath(parent), { recursive: true })
  await runFull(parent, ['clone', '--progress', ...(opts?.submodules === false ? [] : ['--recurse-submodules']), url, toGit(parent, target)], {
    env,
    progressKey: target
  })
  return target
}

/** Folder name git would use for a clone URL. */
export function repoNameFromUrl(url: string): string {
  return basename(url.trim().replace(/\/+$/, '').replace(/\.git$/, '')).replace(/^.*:/, '') || 'repo'
}

export async function hasHead(repo: string): Promise<boolean> {
  try {
    await run(repo, ['rev-parse', '--verify', '-q', 'HEAD'])
    return true
  } catch {
    return false
  }
}

export async function gitDir(repo: string): Promise<string> {
  const d = (await run(repo, ['rev-parse', '--git-dir'])).trim()
  if (parseWslPath(repo)) return d.startsWith('/') ? fromGit(repo, d) : repoJoin(repo, d)
  return isAbsolute(d) ? d : join(repo, d)
}

export async function currentOperation(repo: string): Promise<RepoOperation> {
  const d = await gitDir(repo)
  const has = (f: string) => existsSync(fsPath(repoJoin(d, f)))
  if (has('rebase-merge') || has('rebase-apply')) return 'rebase'
  if (has('MERGE_HEAD')) return 'merge'
  if (has('CHERRY_PICK_HEAD')) return 'cherry-pick'
  if (has('REVERT_HEAD')) return 'revert'
  return null
}

// ---------------------------------------------------------------- reading

const LOG_FORMAT = ['%H', '%P', '%an', '%ae', '%at', '%D', '%s'].join(FS) + RS

function parseCommit(rec: string): Commit {
  const [hash, parents, author, email, date, refs, subject] = rec.split(FS)
  return {
    hash,
    parents: parents ? parents.split(' ') : [],
    author,
    email,
    date: Number(date),
    refs: refs ? refs.split(', ').filter(Boolean) : [],
    subject: subject ?? ''
  }
}

export async function log(repo: string, limit: number): Promise<Commit[]> {
  if (!(await hasHead(repo))) {
    // a fresh repo may still have remote branches after a fetch
    const refs = await run(repo, ['for-each-ref', '--count=1', 'refs/'])
    if (!refs.trim()) return []
  }
  const out = await run(repo, [
    'log',
    '--branches',
    '--remotes',
    '--tags',
    ...((await hasHead(repo)) ? ['HEAD'] : []),
    '--date-order',
    `-n${limit}`,
    `--format=${LOG_FORMAT}`
  ])
  return out
    .split(RS)
    .map((r) => r.replace(/^\n/, ''))
    .filter((r) => r.length > 0)
    .map(parseCommit)
}

function parseNameStatus(out: string): CommitDetails['files'] {
  const parts = out.split('\0').filter((p) => p !== '')
  const files: CommitDetails['files'] = []
  for (let i = 0; i < parts.length; ) {
    const status = parts[i++]
    if (status.startsWith('R') || status.startsWith('C')) {
      const oldPath = parts[i++]
      const path = parts[i++]
      files.push({ status: status[0], path, oldPath })
    } else {
      files.push({ status: status[0], path: parts[i++] })
    }
  }
  return files
}

export async function commitDetails(repo: string, hash: string): Promise<CommitDetails> {
  const fmt = ['%H', '%P', '%an', '%ae', '%at', '%D', '%s', '%cn', '%b'].join(FS)
  const out = await run(repo, ['show', '-s', `--format=${fmt}`, hash])
  const fields = out.split(FS)
  const commit = parseCommit(fields.slice(0, 7).join(FS))
  const committer = fields[7] ?? ''
  const body = (fields[8] ?? '').trim()
  const base = commit.parents[0] ?? EMPTY_TREE
  const files = parseNameStatus(await run(repo, ['diff', '-M', '--name-status', '-z', base, hash]))
  return { commit, body, committer, files }
}

export async function diff(
  repo: string,
  req: { path: string; oldPath?: string; staged?: boolean; commit?: string; untracked?: boolean }
): Promise<string> {
  const paths = req.oldPath && req.oldPath !== req.path ? [req.oldPath, req.path] : [req.path]
  const common = ['--no-ext-diff', '--no-color', '-M']
  if (req.commit) {
    const parents = (await run(repo, ['rev-list', '--parents', '-n1', req.commit])).trim().split(' ')
    const base = parents[1] ?? EMPTY_TREE
    return run(repo, ['diff', ...common, base, req.commit, '--', ...paths])
  }
  if (req.untracked) return untrackedDiff(repo, req.path)
  if (req.staged) {
    const base = (await hasHead(repo)) ? [] : [EMPTY_TREE]
    return run(repo, ['diff', ...common, '--cached', ...base, '--', ...paths])
  }
  return run(repo, ['diff', ...common, '--', ...paths])
}

async function untrackedDiff(repo: string, path: string): Promise<string> {
  const buf = await readFile(fsPath(repoJoin(repo, path)))
  const header = [`diff --git a/${path} b/${path}`, 'new file mode 100644']
  if (buf.includes(0)) return [...header, `Binary files /dev/null and b/${path} differ`, ''].join('\n')
  const text = buf.toString('utf8')
  if (text.length === 0) return header.join('\n') + '\n'
  const endsWithNl = text.endsWith('\n')
  const lines = (endsWithNl ? text.slice(0, -1) : text).split('\n')
  const out = [...header, '--- /dev/null', `+++ b/${path}`, `@@ -0,0 +1,${lines.length} @@`]
  for (const l of lines) out.push('+' + l)
  if (!endsWithNl) out.push('\\ No newline at end of file')
  return out.join('\n') + '\n'
}

export async function status(repo: string): Promise<RepoStatus> {
  const out = await run(repo, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all'])
  const parts = out.split('\0')
  const st: RepoStatus = {
    branch: null,
    head: null,
    upstream: null,
    ahead: 0,
    behind: 0,
    files: [],
    operation: await currentOperation(repo)
  }
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]
    if (!p) continue
    if (p.startsWith('# ')) {
      const [, key, ...rest] = p.split(' ')
      const val = rest.join(' ')
      if (key === 'branch.oid') st.head = val === '(initial)' ? null : val
      else if (key === 'branch.head') st.branch = val === '(detached)' ? null : val
      else if (key === 'branch.upstream') st.upstream = val
      else if (key === 'branch.ab') {
        const m = /\+(\d+) -(\d+)/.exec(val)
        if (m) {
          st.ahead = Number(m[1])
          st.behind = Number(m[2])
        }
      }
      continue
    }
    const kind = p[0]
    if (kind === '?') {
      st.files.push(change(p.slice(2), '?', '?', { untracked: true }))
    } else if (kind === '1') {
      const f = p.split(' ')
      st.files.push(withSub(change(f.slice(8).join(' '), f[1][0], f[1][1]), f[2]))
    } else if (kind === '2') {
      const f = p.split(' ')
      const path = f.slice(9).join(' ')
      const oldPath = parts[++i]
      st.files.push({ ...withSub(change(path, f[1][0], f[1][1]), f[2]), oldPath })
    } else if (kind === 'u') {
      const f = p.split(' ')
      st.files.push(change(f.slice(10).join(' '), f[1][0], f[1][1], { conflicted: true }))
    }
  }
  return st
}

/** porcelain v2 <sub> field: "N..." for files, "S<c><m><u>" for submodules */
function withSub(c: FileChange, sub: string | undefined): FileChange {
  if (!sub || sub[0] !== 'S') return c
  return { ...c, submodule: { commit: sub[1] === 'C', modified: sub[2] === 'M', untracked: sub[3] === 'U' } }
}

function change(
  path: string,
  index: string,
  worktree: string,
  flags: { untracked?: boolean; conflicted?: boolean } = {}
): FileChange {
  const untracked = !!flags.untracked
  const conflicted = !!flags.conflicted
  return {
    path,
    index,
    worktree,
    untracked,
    conflicted,
    staged: !untracked && !conflicted && index !== '.',
    unstaged: untracked || conflicted || worktree !== '.'
  }
}

export async function remotes(repo: string): Promise<Remote[]> {
  const out = await run(repo, ['remote', '-v'])
  const map = new Map<string, Remote>()
  for (const line of out.split('\n')) {
    const m = /^(\S+)\s+(.+?)\s+\((fetch|push)\)$/.exec(line.trim())
    if (!m) continue
    const r = map.get(m[1]) ?? { name: m[1], fetchUrl: '', pushUrl: '' }
    if (m[3] === 'fetch') r.fetchUrl = m[2]
    else r.pushUrl = m[2]
    map.set(m[1], r)
  }
  return [...map.values()]
}

export async function branches(repo: string): Promise<Branch[]> {
  const fmt = [
    '%(refname)',
    '%(objectname)',
    '%(HEAD)',
    '%(upstream:short)',
    '%(upstream:track,nobracket)',
    '%(worktreepath)',
    '%(contents:subject)'
  ].join(FS)
  const [out, rems] = await Promise.all([
    run(repo, ['for-each-ref', `--format=${fmt}`, 'refs/heads', 'refs/remotes']),
    remotes(repo)
  ])
  const remoteNames = rems.map((r) => r.name).sort((a, b) => b.length - a.length)
  const list: Branch[] = []
  for (const line of out.split('\n')) {
    if (!line) continue
    const [ref, hash, head, upstream, track, wt, subject] = line.split(FS)
    if (ref.startsWith('refs/heads/')) {
      const name = ref.slice('refs/heads/'.length)
      const ahead = /ahead (\d+)/.exec(track)
      const behind = /behind (\d+)/.exec(track)
      list.push({
        name,
        shortName: name,
        remote: null,
        current: head === '*',
        hash,
        upstream: upstream || null,
        ahead: ahead ? Number(ahead[1]) : 0,
        behind: behind ? Number(behind[1]) : 0,
        subject,
        worktreePath: wt ? fromGit(repo, wt) : null
      })
    } else {
      const name = ref.slice('refs/remotes/'.length)
      if (name.endsWith('/HEAD')) continue
      const remote = remoteNames.find((r) => name.startsWith(r + '/')) ?? name.split('/')[0]
      list.push({
        name,
        shortName: name.slice(remote.length + 1),
        remote,
        current: false,
        hash,
        upstream: null,
        ahead: 0,
        behind: 0,
        subject,
        worktreePath: null
      })
    }
  }
  return list
}

export async function stashes(repo: string): Promise<Stash[]> {
  const out = await run(repo, ['stash', 'list', `--format=%gd${FS}%H${FS}%gs`])
  return out
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [ref, hash, message] = line.split(FS)
      const idx = /\{(\d+)\}/.exec(ref)
      return { index: idx ? Number(idx[1]) : 0, ref, hash, message }
    })
}

export async function tags(repo: string): Promise<Tag[]> {
  const out = await run(repo, [
    'for-each-ref',
    '--sort=-creatordate',
    `--format=%(refname:short)${FS}%(objectname)${FS}%(*objectname)`,
    'refs/tags'
  ])
  return out
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [name, obj, peeled] = line.split(FS)
      return { name, hash: peeled || obj }
    })
}

export async function lastCommitMessage(repo: string): Promise<string> {
  if (!(await hasHead(repo))) return ''
  return (await run(repo, ['log', '-1', '--format=%B'])).trim()
}

// ---------------------------------------------------------------- working tree

export async function stage(repo: string, paths: string[]): Promise<void> {
  if (paths.length) await runChunked(repo, ['add', '-A'], paths)
}

export async function unstage(repo: string, paths: string[]): Promise<void> {
  if (!paths.length) return
  if (await hasHead(repo)) await runChunked(repo, ['reset', '-q', 'HEAD'], paths)
  else await runChunked(repo, ['rm', '--cached', '-r', '-q'], paths)
}

export async function discard(repo: string, paths: string[], untracked: string[]): Promise<void> {
  // submodules: discarding means "go back to the commit the parent records", never deleting files
  const subs = new Set((await submodules(repo).catch(() => [])).map((s) => s.path))
  const subPaths = paths.filter((p) => subs.has(p))
  const filePaths = paths.filter((p) => !subs.has(p))
  untracked = untracked.filter((p) => !subs.has(p))
  if (subPaths.length) await net(repo, ['submodule', 'update', '--init', '--', ...subPaths], null)
  paths = filePaths
  if (paths.length) await runChunked(repo, ['checkout'], paths)
  for (const p of untracked) {
    const norm = posix.normalize(p.replace(/\\/g, '/'))
    if (norm.startsWith('../') || norm === '..' || posix.isAbsolute(norm) || /^[a-zA-Z]:/.test(norm))
      throw new Error(`Refusing to delete outside repo: ${p}`)
    await rm(fsPath(repoJoin(repo, norm)), { force: true, recursive: true })
  }
}

export async function resolveConflict(repo: string, path: string, side: 'ours' | 'theirs'): Promise<void> {
  await run(repo, ['checkout', `--${side}`, '--', path])
  await run(repo, ['add', '--', path])
}

export async function applyPatch(
  repo: string,
  patch: string,
  opts: { cached: boolean; reverse: boolean }
): Promise<void> {
  const args = ['apply', '--recount', '--whitespace=nowarn']
  if (opts.cached) args.push('--cached')
  if (opts.reverse) args.push('-R')
  args.push('-')
  await run(repo, args, { input: patch })
}

export async function commit(repo: string, message: string, amend: boolean): Promise<void> {
  if (!message.trim()) throw new Error('Commit message is empty')
  const args = ['commit', '-F', '-']
  if (amend) args.push('--amend')
  await run(repo, args, { input: message })
}

// ---------------------------------------------------------------- branches & history

const AUTOSTASH_TAG = (branch: string) => `[squidgit:${branch}]`

/**
 * Switch branches the way GitKraken does when there are local changes:
 *  - carry: stash, switch, re-apply the stash on the new branch
 *  - keep:  stash and leave the changes "parked" on the old branch; when you come
 *           back to that branch later the parked changes are re-applied automatically
 *  - off:   plain git checkout (git refuses if changes would be overwritten)
 */
export async function switchWithAutostash(
  repo: string,
  mode: AutoStashMode,
  doSwitch: () => Promise<unknown>
): Promise<string> {
  const before = await status(repo)
  const from = before.branch ?? before.head?.slice(0, 7) ?? 'HEAD'
  const dirty = before.files.some((f) => !f.untracked)
  const notes: string[] = []

  let stashed = false
  if (mode !== 'off' && dirty) {
    await run(repo, ['stash', 'push', '-m', `Auto-stash ${AUTOSTASH_TAG(from)}`])
    stashed = true
  }
  try {
    await doSwitch()
  } catch (e) {
    if (stashed) await run(repo, ['stash', 'pop']).catch(() => {})
    throw e
  }

  const after = await status(repo)
  const to = after.branch ?? after.head?.slice(0, 7) ?? 'HEAD'
  if (stashed && mode === 'carry') {
    try {
      await run(repo, ['stash', 'pop'])
      notes.push('Your uncommitted changes came with you.')
    } catch {
      notes.push('Your changes conflicted with this branch. They are in the working tree with conflict markers and still saved in the stash list.')
    }
  } else if (stashed && mode === 'keep') {
    notes.push(`Your changes were parked on ${from}. They come back when you switch to ${from} again.`)
  }

  // "keep" mode: re-apply changes previously parked on the branch we arrived at
  if (mode === 'keep') {
    const parked = (await stashes(repo)).find((s) => s.message.endsWith(AUTOSTASH_TAG(to)))
    const clean = !(await status(repo)).files.some((f) => !f.untracked)
    if (parked && clean) {
      try {
        await run(repo, ['stash', 'pop', `stash@{${parked.index}}`])
        notes.push(`Restored the changes you parked on ${to}.`)
      } catch {
        notes.push(`Could not restore parked changes on ${to} cleanly; they remain in the stash list.`)
      }
    }
  }
  return [`Switched to ${to}.`, ...notes].join(' ')
}

export async function checkout(repo: string, ref: string, mode: AutoStashMode = 'off'): Promise<string> {
  return switchWithAutostash(repo, mode, () => run(repo, ['checkout', ref, '--']))
}

export async function checkoutRemoteBranch(
  repo: string,
  remoteBranch: string,
  localName: string,
  mode: AutoStashMode = 'off'
): Promise<string> {
  const exists = await run(repo, ['rev-parse', '--verify', '-q', `refs/heads/${localName}`], { okCodes: [0, 1] })
  return switchWithAutostash(repo, mode, () =>
    exists.trim()
      ? run(repo, ['checkout', localName, '--'])
      : run(repo, ['checkout', '-b', localName, '--track', remoteBranch])
  )
}

export async function createBranch(repo: string, name: string, startPoint: string, doCheckout: boolean) {
  await run(repo, ['check-ref-format', '--branch', name])
  // git carries local changes into a brand-new branch by itself; no stash needed
  if (doCheckout) await run(repo, ['checkout', '-b', name, startPoint])
  else await run(repo, ['branch', name, startPoint])
}

export async function deleteBranch(repo: string, name: string, force: boolean) {
  await run(repo, ['branch', force ? '-D' : '-d', name])
}

export async function deleteRemoteBranch(repo: string, remote: string, branch: string) {
  return outputOf(repo, ['push', remote, '--delete', branch], remote)
}

export async function renameBranch(repo: string, oldName: string, newName: string) {
  await run(repo, ['branch', '-m', oldName, newName])
}

export async function setUpstream(repo: string, branch: string, upstream: string) {
  await run(repo, ['branch', `--set-upstream-to=${upstream}`, branch])
}

/** Move a branch that is not checked out to point at `ref` (GitKraken "reset branch to here"). */
export async function moveBranch(repo: string, branch: string, ref: string) {
  await run(repo, ['branch', '-f', branch, ref])
}

/** Run an operation that may stop on conflicts. Conflicts are not an error. */
async function mayConflict(repo: string, args: string[], remote?: string | null): Promise<string> {
  try {
    const r = remote !== undefined ? await net(repo, args, remote) : await runFull(repo, args)
    return (r.stdout + r.stderr).trim() || 'Done'
  } catch (e) {
    const op = await currentOperation(repo)
    if (op) return `Stopped with conflicts during ${op}. Resolve them, stage the files, then Continue (or Abort).`
    throw e
  }
}

const autostashFlag = (mode: AutoStashMode) => (mode === 'off' ? [] : ['--autostash'])

export function merge(repo: string, ref: string, noFastForward: boolean, mode: AutoStashMode = 'off') {
  return mayConflict(repo, ['merge', ...autostashFlag(mode), ...(noFastForward ? ['--no-ff'] : []), '--no-edit', ref])
}

export function rebase(repo: string, onto: string, mode: AutoStashMode = 'off') {
  return mayConflict(repo, ['rebase', ...autostashFlag(mode), onto])
}

/** Drag-and-drop "merge source into target": switches to target first when needed. */
export async function mergeInto(repo: string, source: string, target: string, noFastForward: boolean, mode: AutoStashMode = 'off') {
  const cur = (await run(repo, ['symbolic-ref', '-q', '--short', 'HEAD'], { okCodes: [0, 1] })).trim()
  if (cur !== target) await checkout(repo, target, mode)
  return merge(repo, source, noFastForward, mode)
}

/** Drag-and-drop "rebase branch onto target": switches to branch first when needed. */
export async function rebaseBranch(repo: string, branch: string, onto: string, mode: AutoStashMode = 'off') {
  const cur = (await run(repo, ['symbolic-ref', '-q', '--short', 'HEAD'], { okCodes: [0, 1] })).trim()
  if (cur !== branch) await checkout(repo, branch, mode)
  return rebase(repo, onto, mode)
}

async function parentCount(repo: string, hash: string): Promise<number> {
  return (await run(repo, ['rev-list', '--parents', '-n1', hash])).trim().split(' ').length - 1
}

/** Cherry-pick one or more commits, in the order given. Merge commits use their first parent. */
export async function cherryPick(repo: string, hashes: string[]) {
  const merges = await Promise.all(hashes.map((h) => parentCount(repo, h)))
  if (merges.some((n) => n > 1) && hashes.length > 1)
    throw new Error('Cherry-pick merge commits one at a time.')
  const m = merges[0] > 1 ? ['-m', '1'] : []
  return mayConflict(repo, ['cherry-pick', ...m, ...hashes])
}

/** Revert one or more commits (newest first is the natural order). */
export async function revert(repo: string, hashes: string[]) {
  const merges = await Promise.all(hashes.map((h) => parentCount(repo, h)))
  if (merges.some((n) => n > 1) && hashes.length > 1) throw new Error('Revert merge commits one at a time.')
  const m = merges[0] > 1 ? ['-m', '1'] : []
  return mayConflict(repo, ['revert', '--no-edit', ...m, ...hashes])
}

export async function reset(repo: string, ref: string, mode: ResetMode) {
  await run(repo, ['reset', `--${mode}`, ref])
  const head = (await run(repo, ['log', '-1', '--format=%h %s'])).trim()
  return `Reset (${mode}) to ${head}`
}

export async function continueOperation(repo: string): Promise<string> {
  const op = await currentOperation(repo)
  switch (op) {
    case 'merge':
      return mayConflict(repo, ['commit', '--no-edit'])
    case 'rebase':
      return mayConflict(repo, ['rebase', '--continue'])
    case 'cherry-pick':
      return mayConflict(repo, ['cherry-pick', '--continue'])
    case 'revert':
      return mayConflict(repo, ['revert', '--continue'])
    default:
      return 'Nothing to continue'
  }
}

export async function abortOperation(repo: string): Promise<void> {
  const op = await currentOperation(repo)
  if (op) await run(repo, [op, '--abort'])
}

// ---------------------------------------------------------------- remotes

async function outputOf(repo: string, args: string[], remote: string | null): Promise<string> {
  const r = await net(repo, args, remote)
  return (r.stdout + '\n' + r.stderr).trim() || 'Done'
}

export function fetch(repo: string, remote: string | null, prune: boolean) {
  return outputOf(repo, ['fetch', ...(prune ? ['--prune'] : []), remote ?? '--all'], remote)
}

export function pull(repo: string, remote: string, branch: string, rebaseMode: boolean, mode: AutoStashMode = 'off') {
  return mayConflict(
    repo,
    ['pull', rebaseMode ? '--rebase' : '--no-rebase', ...autostashFlag(mode), remote, branch],
    remote
  )
}

export function push(
  repo: string,
  remote: string,
  branch: string,
  opts: { force: boolean; setUpstream: boolean; remoteBranch?: string }
) {
  const args = ['push']
  if (opts.force) args.push('--force-with-lease')
  if (opts.setUpstream) args.push('-u')
  args.push(remote, `refs/heads/${branch}:refs/heads/${opts.remoteBranch || branch}`)
  return outputOf(repo, args, remote)
}

export const addRemote = (repo: string, name: string, url: string) => run(repo, ['remote', 'add', name, url]).then(() => {})
export const removeRemote = (repo: string, name: string) => run(repo, ['remote', 'remove', name]).then(() => {})
export const renameRemote = (repo: string, a: string, b: string) => run(repo, ['remote', 'rename', a, b]).then(() => {})
export const setRemoteUrl = (repo: string, name: string, url: string) =>
  run(repo, ['remote', 'set-url', name, url]).then(() => {})

// ---------------------------------------------------------------- stash & tags

export async function stashSave(repo: string, message: string, includeUntracked: boolean) {
  const args = ['stash', 'push']
  if (includeUntracked) args.push('-u')
  if (message.trim()) args.push('-m', message.trim())
  await run(repo, args)
}

export async function stashApply(repo: string, index: number, pop: boolean) {
  await run(repo, ['stash', pop ? 'pop' : 'apply', `stash@{${index}}`])
}

export async function stashDrop(repo: string, index: number) {
  await run(repo, ['stash', 'drop', `stash@{${index}}`])
}

export async function createTag(repo: string, name: string, ref: string, message: string) {
  if (message.trim()) await run(repo, ['tag', '-a', name, '-m', message, ref])
  else await run(repo, ['tag', name, ref])
}

export const deleteTag = (repo: string, name: string) => run(repo, ['tag', '-d', name]).then(() => {})
export const pushTag = (repo: string, remote: string, name: string) =>
  outputOf(repo, ['push', remote, `refs/tags/${name}`], remote)

/** Fetch a PR/MR head into a local branch and check it out. */
export async function fetchAndCheckout(
  repo: string,
  remote: string,
  refspecSrc: string,
  localName: string,
  mode: AutoStashMode = 'off'
) {
  await net(repo, ['fetch', remote, `+${refspecSrc}:refs/heads/${localName}`], remote)
  return checkout(repo, localName, mode)
}

// ---------------------------------------------------------------- worktrees

export async function worktrees(repo: string): Promise<Worktree[]> {
  const out = await run(repo, ['worktree', 'list', '--porcelain'])
  const here = await repoRoot(repo)
  const list: Worktree[] = []
  for (const block of out.split('\n\n')) {
    const lines = block.split('\n').filter(Boolean)
    if (!lines.length) continue
    const wt: Worktree = { path: '', head: '', branch: null, main: list.length === 0, current: false, locked: false, prunable: false }
    for (const l of lines) {
      if (l.startsWith('worktree ')) wt.path = fromGit(repo, l.slice(9))
      else if (l.startsWith('HEAD ')) wt.head = l.slice(5)
      else if (l.startsWith('branch ')) wt.branch = l.slice(7).replace(/^refs\/heads\//, '')
      else if (l === 'locked' || l.startsWith('locked ')) wt.locked = true
      else if (l === 'prunable' || l.startsWith('prunable ')) wt.prunable = true
    }
    if (lines.includes('bare')) continue
    wt.current = wt.path === here
    list.push(wt)
  }
  return list
}

/**
 * Add a worktree. `branch` is either a new branch (created from `startPoint`),
 * an existing local branch, or a remote branch like "origin/feature" (a local
 * tracking branch with the short name is created).
 */
export async function addWorktree(
  repo: string,
  path: string,
  opts: { branch: string; newBranch: boolean; startPoint: string }
): Promise<string> {
  await mkdir(fsPath(parentDir(path)), { recursive: true })
  const target = toGit(repo, path)
  if (opts.newBranch) {
    await run(repo, ['check-ref-format', '--branch', opts.branch])
    await run(repo, ['worktree', 'add', '-b', opts.branch, target, opts.startPoint || 'HEAD'])
  } else {
    const local = await run(repo, ['rev-parse', '--verify', '-q', `refs/heads/${opts.branch}`], { okCodes: [0, 1] })
    const remote = local.trim()
      ? ''
      : await run(repo, ['rev-parse', '--verify', '-q', `refs/remotes/${opts.branch}`], { okCodes: [0, 1] })
    if (local.trim()) await run(repo, ['worktree', 'add', target, opts.branch])
    else if (remote.trim()) {
      const short = opts.branch.split('/').slice(1).join('/')
      await run(repo, ['worktree', 'add', '--track', '-b', short, target, opts.branch])
    } else throw new Error(`Branch not found: ${opts.branch}`)
  }
  return fromGit(repo, target)
}

export async function removeWorktree(repo: string, path: string, force: boolean) {
  await run(repo, ['worktree', 'remove', ...(force ? ['--force', '--force'] : []), toGit(repo, path)])
}

export async function lockWorktree(repo: string, path: string, lock: boolean) {
  await run(repo, ['worktree', lock ? 'lock' : 'unlock', toGit(repo, path)])
}

export async function pruneWorktrees(repo: string) {
  const r = await runFull(repo, ['worktree', 'prune', '-v'])
  return (r.stdout + r.stderr).trim() || 'Nothing to prune'
}

// ---------------------------------------------------------------- detective mode

/** Every commit that touched `path`, following renames. */
export async function fileHistory(repo: string, path: string, limit: number): Promise<FileHistoryEntry[]> {
  const out = await run(repo, [
    'log',
    '--follow',
    '-M',
    `-n${limit}`,
    `--format=${RS}${LOG_FORMAT.slice(0, -1)}`,
    '--name-status',
    '-z',
    '--',
    path
  ])
  const entries: FileHistoryEntry[] = []
  for (const rec of out.split(RS)) {
    if (!rec.trim()) continue
    // header ends at the first NUL-or-newline after the subject; name-status follows
    const nl = rec.indexOf('\n')
    const header = nl >= 0 ? rec.slice(0, nl) : rec
    const rest = nl >= 0 ? rec.slice(nl + 1) : ''
    const commit = parseCommit(header.replace(/\0$/, ''))
    const parts = rest.split('\0').filter((p) => p.trim() !== '')
    let status = 'M'
    let filePath = path
    let oldPath: string | undefined
    if (parts.length) {
      status = parts[0].trim()[0]
      if ((status === 'R' || status === 'C') && parts.length >= 3) {
        oldPath = parts[1]
        filePath = parts[2]
      } else if (parts[1]) filePath = parts[1]
    }
    entries.push({ commit, path: filePath, oldPath, status })
  }
  return entries
}

export async function blame(repo: string, path: string, rev: string | null): Promise<BlameLine[]> {
  const out = await run(repo, ['blame', '--porcelain', '-M', '-C', ...(rev ? [rev] : []), '--', path])
  const meta = new Map<string, { author: string; date: number; summary: string }>()
  const lines: BlameLine[] = []
  const rows = out.split('\n')
  let i = 0
  let prevHash = ''
  while (i < rows.length) {
    const head = /^([0-9a-f]{40}) \d+ (\d+)/.exec(rows[i])
    if (!head) {
      i++
      continue
    }
    const hash = head[1]
    const lineNo = Number(head[2])
    const info = meta.get(hash) ?? { author: '', date: 0, summary: '' }
    i++
    while (i < rows.length && !rows[i].startsWith('\t')) {
      const r = rows[i]
      if (r.startsWith('author ')) info.author = r.slice(7)
      else if (r.startsWith('author-time ')) info.date = Number(r.slice(12))
      else if (r.startsWith('summary ')) info.summary = r.slice(8)
      i++
    }
    meta.set(hash, info)
    const text = (rows[i] ?? '\t').slice(1)
    i++
    lines.push({ line: lineNo, text, hash, ...info, groupStart: hash !== prevHash })
    prevHash = hash
  }
  return lines
}

/** Every file in a commit's tree. */
export async function listTree(repo: string, rev: string): Promise<string[]> {
  const out = await run(repo, ['ls-tree', '-r', '--name-only', '-z', rev])
  return out.split('\0').filter(Boolean)
}

/** A file from the working copy, as text. Binary or very large files are reported instead of returned. */
export async function readWorkingFile(repo: string, path: string): Promise<{ text: string | null; size: number; binary: boolean }> {
  const norm = posix.normalize(path.replace(/\\/g, '/'))
  if (norm.startsWith('../') || posix.isAbsolute(norm)) throw new Error('Path is outside the repository')
  const buf = await readFile(fsPath(repoJoin(repo, norm)))
  const binary = buf.subarray(0, 8000).includes(0)
  if (binary || buf.length > 3_000_000) return { text: null, size: buf.length, binary }
  return { text: buf.toString('utf8'), size: buf.length, binary: false }
}

function safeRel(path: string): string {
  const norm = posix.normalize(path.replace(/\\/g, '/'))
  if (norm.startsWith('../') || norm === '..' || posix.isAbsolute(norm)) throw new Error('Path is outside the repository')
  return norm
}

/** Everything the merge editor needs for one conflicted file. */
export async function conflictFile(repo: string, path: string): Promise<import('../shared/types.ts').ConflictFile> {
  const rel = safeRel(path)
  const [work, operation, stages] = await Promise.all([
    readWorkingFile(repo, rel).catch(() => ({ text: null, size: 0, binary: false })),
    currentOperation(repo),
    run(repo, ['ls-files', '-u', '-z', '--', rel]).catch(() => '')
  ])
  const have = new Set(
    stages
      .split('\0')
      .filter(Boolean)
      .map((l) => l.split(/\s+/)[2])
  )
  return {
    path: rel,
    text: work.text,
    binary: work.binary,
    missing: work.text === null && !work.binary,
    operation,
    hasBase: have.has('1'),
    hasOurs: have.has('2'),
    hasTheirs: have.has('3')
  }
}

/** Write the resolved text and stage it. */
export async function saveResolution(repo: string, path: string, text: string, stage: boolean): Promise<void> {
  const rel = safeRel(path)
  await writeFile(fsPath(repoJoin(repo, rel)), text, 'utf8')
  if (stage) await run(repo, ['add', '--', rel])
}

/** Put the conflict markers back (with the common base), throwing away edits to this file. */
export async function restartConflict(repo: string, path: string): Promise<void> {
  await run(repo, ['checkout', '--conflict=diff3', '--', safeRel(path)])
}

/** Resolve by deleting the file (for modify/delete conflicts). */
export async function resolveDelete(repo: string, path: string): Promise<void> {
  await run(repo, ['rm', '-q', '--', safeRel(path)])
}

// ---------------- submodules ----------------

export async function hasSubmodules(repo: string): Promise<boolean> {
  try {
    await readFile(fsPath(repoJoin(repo, '.gitmodules')))
    return true
  } catch {
    return false
  }
}

/** Top-level submodules with their state. Nested ones are opened as their own repo. */
export async function submodules(repo: string): Promise<Submodule[]> {
  if (!(await hasSubmodules(repo))) return []
  const cfg = await run(repo, ['config', '-f', '.gitmodules', '-z', '--get-regexp', '^submodule\\..*\\.(path|url|branch)$'], {
    okCodes: [0, 1]
  })
  const byName = new Map<string, { path?: string; url?: string; branch?: string }>()
  for (const entry of cfg.split('\0').filter(Boolean)) {
    const nl = entry.indexOf('\n')
    const key = entry.slice(0, nl)
    const value = entry.slice(nl + 1)
    const m = /^submodule\.(.*)\.(path|url|branch)$/.exec(key)
    if (!m) continue
    const rec = byName.get(m[1]) ?? {}
    rec[m[2] as 'path' | 'url' | 'branch'] = value
    byName.set(m[1], rec)
  }
  const [statusOut, staged, porcelain] = await Promise.all([
    run(repo, ['submodule', 'status'], { okCodes: [0, 1] }).catch(() => ''),
    run(repo, ['ls-files', '-s', '-z', '--', ...[...byName.values()].map((r) => r.path).filter((p): p is string => !!p)]).catch(() => ''),
    status(repo).catch(() => null)
  ])
  const recorded = new Map<string, string>()
  for (const l of staged.split('\0').filter(Boolean)) {
    const m = /^160000 ([0-9a-f]+) \d\t(.*)$/.exec(l)
    if (m) recorded.set(m[2], m[1])
  }
  const st = new Map<string, { flag: string; sha: string; describe: string | null }>()
  for (const l of statusOut.split('\n').filter(Boolean)) {
    const m = /^([ +\-U])([0-9a-f]{7,64}) (.+?)(?: \((.*)\))?$/.exec(l)
    if (m) st.set(m[3], { flag: m[1], sha: m[2], describe: m[4] ?? null })
  }
  const changes = new Map((porcelain?.files ?? []).filter((f) => f.submodule).map((f) => [f.path, f.submodule!]))
  const out: Submodule[] = []
  for (const [name, r] of byName) {
    if (!r.path) continue
    const s = st.get(r.path)
    const ch = changes.get(r.path)
    const state: Submodule['state'] = !s
      ? 'uninitialized'
      : s.flag === '-'
        ? 'uninitialized'
        : s.flag === 'U'
          ? 'conflict'
          : s.flag === '+'
            ? 'moved'
            : 'ok'
    out.push({
      name,
      path: r.path,
      url: r.url ?? '',
      branch: r.branch ?? null,
      recorded: recorded.get(r.path) ?? null,
      current: s && s.flag !== '-' ? s.sha : null,
      describe: s?.describe ?? null,
      state,
      modified: !!ch?.modified,
      untracked: !!ch?.untracked
    })
  }
  return out.sort((a, b) => a.path.localeCompare(b.path))
}

/** Initialize and/or update submodules (all initialized ones when paths is empty). */
export async function submoduleUpdate(repo: string, paths: string[] = [], init = true): Promise<void> {
  if (!(await hasSubmodules(repo))) return
  const args = ['submodule', 'update', '--recursive', ...(init ? ['--init'] : []), '--progress']
  await net(repo, paths.length ? [...args, '--', ...paths] : args, null, { progressKey: repo })
}

/** After checkout/pull/etc: bring already-initialized submodules to the recorded commits. */
export async function syncSubmodulesAfterChange(repo: string): Promise<void> {
  if (!(await hasSubmodules(repo))) return
  const subs = await submodules(repo)
  const stale = subs.filter((s) => s.state === 'moved' && !s.modified).map((s) => s.path)
  if (stale.length) await submoduleUpdate(repo, stale, false)
}

async function treeEntry(repo: string, rev: string, path: string): Promise<string | null> {
  const out = await run(repo, ['ls-tree', '-z', rev, '--', path], { okCodes: [0, 128] }).catch(() => '')
  const m = /^160000 commit ([0-9a-f]+)\t/.exec(out)
  return m ? m[1] : null
}

/** What a submodule change means, as commits instead of a one-line text diff. */
export async function submoduleDiff(
  repo: string,
  req: { path: string; staged?: boolean; commit?: string }
): Promise<SubmoduleDiff> {
  const path = req.path
  const subDir = repoJoin(repo, path)
  let from: string | null = null
  let to: string | null = null
  let initialized = true
  let modified = false
  let untracked = false
  if (req.commit) {
    const parents = (await run(repo, ['rev-list', '--parents', '-n1', req.commit])).trim().split(' ')
    from = parents[1] ? await treeEntry(repo, parents[1], path) : null
    to = await treeEntry(repo, req.commit, path)
  } else {
    const head = (await hasHead(repo)) ? await treeEntry(repo, 'HEAD', path) : null
    const idx = (await run(repo, ['ls-files', '-s', '--', path]).catch(() => '')).match(/^160000 ([0-9a-f]+)/)?.[1] ?? null
    if (req.staged) {
      from = head
      to = idx
    } else {
      from = idx
      to = await run(subDir, ['rev-parse', 'HEAD']).then(
        (s) => s.trim(),
        () => {
          initialized = false
          return null
        }
      )
      const st = (await status(repo)).files.find((f) => f.path === path)?.submodule
      modified = !!st?.modified
      untracked = !!st?.untracked
    }
  }
  const empty = { path, from, to, added: [], removed: [], unknown: false, modified, untracked, initialized }
  if (!from || !to || from === to) return empty
  const log = async (range: string) => {
    const out = await run(subDir, ['log', '--format=%H%x1f%s%x1f%an%x1f%at', '-n', '200', range])
    return out
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [hash, subject, author, at] = l.split('\x1f')
        return { hash, subject, author, date: Number(at) * 1000 }
      })
  }
  try {
    const [added, removed] = await Promise.all([log(`${from}..${to}`), log(`${to}..${from}`)])
    return { ...empty, added, removed }
  } catch {
    return { ...empty, unknown: true }
  }
}

/** Tracked files (for the global search). */
export async function listFiles(repo: string): Promise<string[]> {
  const out = await run(repo, ['ls-files', '-z'])
  return out.split('\0').filter(Boolean).slice(0, 50000)
}

export async function fileAt(repo: string, rev: string, path: string): Promise<string> {
  return run(repo, ['show', `${rev}:${path}`])
}

/** "Pickaxe": commits where the number of occurrences of `text` changed (-S), or a regex matched a changed line (-G). */
export async function searchChanges(
  repo: string,
  text: string,
  regex: boolean,
  path: string | null,
  limit: number
): Promise<Commit[]> {
  if (!text) return []
  const out = await run(repo, [
    'log',
    '--branches',
    '--remotes',
    '--tags',
    ...((await hasHead(repo)) ? ['HEAD'] : []),
    regex ? `-G${text}` : `-S${text}`,
    `-n${limit}`,
    `--format=${LOG_FORMAT}`,
    ...(path ? ['--', path] : [])
  ])
  return out
    .split(RS)
    .map((r) => r.replace(/^\n/, ''))
    .filter((r) => r.length > 0)
    .map(parseCommit)
}
