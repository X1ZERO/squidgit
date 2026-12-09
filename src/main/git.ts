/**
 * Thin wrapper around the git CLI. Uses only Node built-ins so it can be
 * unit-tested without Electron. Every call is spawned without a shell, so
 * branch names, paths and messages are passed as plain arguments.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { basename, isAbsolute, join, resolve } from 'node:path'
import type {
  Branch,
  Commit,
  CommitDetails,
  FileChange,
  Remote,
  RepoOperation,
  RepoStatus,
  ResetMode,
  Stash,
  Tag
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

interface RunOptions {
  input?: string
  /** exit codes treated as success (default [0]) */
  okCodes?: number[]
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
  return new Promise((resolvePromise, reject) => {
    const child = spawn('git', ['-c', 'core.quotepath=false', '-c', 'color.ui=false', ...args], {
      cwd: repo,
      windowsHide: true,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        GIT_EDITOR: ':',
        GIT_MERGE_AUTOEDIT: 'no',
        LC_ALL: 'C',
        LANG: 'C'
      }
    })
    const out: Buffer[] = []
    const err: Buffer[] = []
    child.stdout.on('data', (d: Buffer) => out.push(d))
    child.stderr.on('data', (d: Buffer) => err.push(d))
    child.on('error', (e) =>
      reject(new GitError(`Could not run git: ${e.message}. Is git installed and on PATH?`, null, '', ''))
    )
    child.on('close', (code) => {
      const stdout = Buffer.concat(out).toString('utf8')
      const stderr = Buffer.concat(err).toString('utf8')
      if (code !== null && ok.includes(code)) resolvePromise({ stdout, stderr, code })
      else {
        const msg = (stderr || stdout).trim() || `git ${args[0]} failed with code ${code}`
        reject(new GitError(msg, code, stdout, stderr))
      }
    })
    if (opts.input !== undefined) child.stdin.end(opts.input)
    else child.stdin.end()
  })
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
  return resolve(out.trim())
}

export async function init(path: string): Promise<void> {
  await run(path, ['init'])
}

export async function clone(url: string, parentDir: string): Promise<string> {
  const name = basename(url.replace(/\/+$/, '').replace(/\.git$/, '')).replace(/[:]/g, '') || 'repo'
  const target = join(parentDir, name)
  if (existsSync(target)) throw new Error(`Folder already exists: ${target}`)
  await run(parentDir, ['clone', '--progress', url, target])
  return target
}

async function hasHead(repo: string): Promise<boolean> {
  try {
    await run(repo, ['rev-parse', '--verify', '-q', 'HEAD'])
    return true
  } catch {
    return false
  }
}

async function gitDir(repo: string): Promise<string> {
  const d = (await run(repo, ['rev-parse', '--git-dir'])).trim()
  return isAbsolute(d) ? d : join(repo, d)
}

async function currentOperation(repo: string): Promise<RepoOperation> {
  const d = await gitDir(repo)
  if (existsSync(join(d, 'rebase-merge')) || existsSync(join(d, 'rebase-apply'))) return 'rebase'
  if (existsSync(join(d, 'MERGE_HEAD'))) return 'merge'
  if (existsSync(join(d, 'CHERRY_PICK_HEAD'))) return 'cherry-pick'
  if (existsSync(join(d, 'REVERT_HEAD'))) return 'revert'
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
    '--topo-order',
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
  const buf = await readFile(join(repo, path))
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
      st.files.push(change(f.slice(8).join(' '), f[1][0], f[1][1]))
    } else if (kind === '2') {
      const f = p.split(' ')
      const path = f.slice(9).join(' ')
      const oldPath = parts[++i]
      st.files.push({ ...change(path, f[1][0], f[1][1]), oldPath })
    } else if (kind === 'u') {
      const f = p.split(' ')
      st.files.push(change(f.slice(10).join(' '), f[1][0], f[1][1], { conflicted: true }))
    }
  }
  return st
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
    const [ref, hash, head, upstream, track, subject] = line.split(FS)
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
        subject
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
        subject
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
  if (paths.length) await runChunked(repo, ['checkout'], paths)
  for (const p of untracked) {
    const full = resolve(repo, p)
    if (!full.startsWith(resolve(repo))) throw new Error(`Refusing to delete outside repo: ${p}`)
    await rm(full, { force: true, recursive: true })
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

export async function checkout(repo: string, ref: string): Promise<void> {
  await run(repo, ['checkout', ref, '--'])
}

export async function checkoutRemoteBranch(repo: string, remoteBranch: string, localName: string): Promise<void> {
  const exists = await run(repo, ['rev-parse', '--verify', '-q', `refs/heads/${localName}`], { okCodes: [0, 1] })
  if (exists.trim()) await run(repo, ['checkout', localName, '--'])
  else await run(repo, ['checkout', '-b', localName, '--track', remoteBranch])
}

export async function createBranch(repo: string, name: string, startPoint: string, doCheckout: boolean) {
  await run(repo, ['check-ref-format', '--branch', name])
  if (doCheckout) await run(repo, ['checkout', '-b', name, startPoint])
  else await run(repo, ['branch', name, startPoint])
}

export async function deleteBranch(repo: string, name: string, force: boolean) {
  await run(repo, ['branch', force ? '-D' : '-d', name])
}

export async function deleteRemoteBranch(repo: string, remote: string, branch: string) {
  await run(repo, ['push', remote, '--delete', branch])
}

export async function renameBranch(repo: string, oldName: string, newName: string) {
  await run(repo, ['branch', '-m', oldName, newName])
}

export async function setUpstream(repo: string, branch: string, upstream: string) {
  await run(repo, ['branch', `--set-upstream-to=${upstream}`, branch])
}

/** Run an operation that may stop on conflicts. Conflicts are not an error. */
async function mayConflict(repo: string, args: string[]): Promise<string> {
  try {
    const r = await runFull(repo, args)
    return (r.stdout + r.stderr).trim()
  } catch (e) {
    const op = await currentOperation(repo)
    if (op) return `Stopped with conflicts during ${op}. Resolve them, stage the files, then Continue (or Abort).`
    throw e
  }
}

export function merge(repo: string, ref: string, noFastForward: boolean) {
  return mayConflict(repo, ['merge', ...(noFastForward ? ['--no-ff'] : []), '--no-edit', ref])
}

export function rebase(repo: string, onto: string) {
  return mayConflict(repo, ['rebase', onto])
}

async function parentCount(repo: string, hash: string): Promise<number> {
  return (await run(repo, ['rev-list', '--parents', '-n1', hash])).trim().split(' ').length - 1
}

export async function cherryPick(repo: string, hash: string) {
  const m = (await parentCount(repo, hash)) > 1 ? ['-m', '1'] : []
  return mayConflict(repo, ['cherry-pick', ...m, hash])
}

export async function revert(repo: string, hash: string) {
  const m = (await parentCount(repo, hash)) > 1 ? ['-m', '1'] : []
  return mayConflict(repo, ['revert', '--no-edit', ...m, hash])
}

export async function reset(repo: string, ref: string, mode: ResetMode) {
  await run(repo, ['reset', `--${mode}`, ref])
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

async function outputOf(repo: string, args: string[]): Promise<string> {
  const r = await runFull(repo, args)
  return (r.stdout + '\n' + r.stderr).trim() || 'Done'
}

export function fetch(repo: string, remote: string | null, prune: boolean) {
  return outputOf(repo, ['fetch', ...(prune ? ['--prune'] : []), remote ?? '--all'])
}

export function pull(repo: string, remote: string, branch: string, rebaseMode: boolean) {
  return mayConflict(repo, ['pull', rebaseMode ? '--rebase' : '--no-rebase', remote, branch])
}

export function push(repo: string, remote: string, branch: string, opts: { force: boolean; setUpstream: boolean }) {
  const args = ['push']
  if (opts.force) args.push('--force-with-lease')
  if (opts.setUpstream) args.push('-u')
  args.push(remote, `refs/heads/${branch}:refs/heads/${branch}`)
  return outputOf(repo, args)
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
  outputOf(repo, ['push', remote, `refs/tags/${name}`])

/** Fetch a PR/MR head into a local branch and check it out. */
export async function fetchAndCheckout(repo: string, remote: string, refspecSrc: string, localName: string) {
  await run(repo, ['fetch', remote, `+${refspecSrc}:refs/heads/${localName}`])
  await run(repo, ['checkout', localName, '--'])
}
