/**
 * Undo / redo for local git operations (like GitKraken).
 *
 * Every recorded action stores a snapshot of HEAD and all local branches
 * before and after it. Undo moves things back to the "before" snapshot,
 * redo to the "after" one:
 *  - new branches are created, removed ones deleted, moved ones re-pointed
 *  - HEAD is switched back with the user's auto-stash mode
 *  - the current branch is moved with `reset --soft` for commits (your changes
 *    come back staged) and `reset --keep` otherwise (never overwrites local edits)
 *  - discarded files are copied aside first and written back on undo
 *  - a hard reset saves your uncommitted work with `git stash create` first
 *
 * Only Node built-ins and git.ts, so it is unit-tested without Electron.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { posix } from 'node:path'
import * as git from './git.ts'
import type { AutoStashMode } from '../shared/types'

export interface Snap {
  head: string | null // branch name, null when detached
  sha: string | null
  branches: Record<string, string>
}

interface FileBackup {
  path: string
  /** base64 content, null when the file did not exist */
  data: string | null
}

export interface Entry {
  id: number
  label: string
  kind: 'commit' | 'switch' | 'branch' | 'history' | 'reset' | 'discard'
  /** how the current branch is moved back: soft (commit, soft reset), mixed (mixed reset), keep (everything else) */
  move: 'soft' | 'mixed' | 'keep'
  before: Snap
  after: Snap
  /** for discard: the files as they were, and the arguments to redo it */
  files?: FileBackup[]
  discard?: { paths: string[]; untracked: string[] }
  /** for a hard reset: uncommitted work saved with `git stash create` */
  stash?: string
}

interface Stack {
  undo: Entry[]
  redo: Entry[]
}

const stacks = new Map<string, Stack>()
let nextId = 1
const LIMIT = 50

function stack(repo: string): Stack {
  let s = stacks.get(repo)
  if (!s) {
    s = { undo: [], redo: [] }
    stacks.set(repo, s)
  }
  return s
}

export async function snap(repo: string): Promise<Snap> {
  const [head, sha, refs] = await Promise.all([
    git.run(repo, ['symbolic-ref', '-q', '--short', 'HEAD'], { okCodes: [0, 1] }).then((s) => s.trim() || null),
    git.run(repo, ['rev-parse', '-q', '--verify', 'HEAD'], { okCodes: [0, 1] }).then((s) => s.trim() || null),
    git.run(repo, ['for-each-ref', '--format=%(refname:short) %(objectname)', 'refs/heads'])
  ])
  const branches: Record<string, string> = {}
  for (const line of refs.split('\n')) {
    const [name, id] = line.trim().split(' ')
    if (name && id) branches[name] = id
  }
  return { head, sha, branches }
}

const same = (a: Snap, b: Snap) =>
  a.head === b.head && a.sha === b.sha && JSON.stringify(sortObj(a.branches)) === JSON.stringify(sortObj(b.branches))
const sortObj = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).sort(([x], [y]) => x.localeCompare(y)))

async function readBackup(repo: string, paths: string[]): Promise<FileBackup[]> {
  const out: FileBackup[] = []
  for (const p of paths) {
    const full = git.fsPath(git.repoJoin(repo, p))
    out.push({ path: p, data: existsSync(full) ? (await readFile(full)).toString('base64') : null })
  }
  return out
}

async function writeBackup(repo: string, files: FileBackup[]) {
  for (const f of files) {
    const norm = posix.normalize(f.path.replace(/\\/g, '/'))
    if (norm.startsWith('../') || posix.isAbsolute(norm)) continue
    const full = git.fsPath(git.repoJoin(repo, norm))
    if (f.data === null) await rm(full, { force: true })
    else {
      await mkdir(git.fsPath(git.repoJoin(repo, posix.dirname(norm))), { recursive: true })
      await writeFile(full, Buffer.from(f.data, 'base64'))
    }
  }
}

function push(repo: string, e: Omit<Entry, 'id'>) {
  const s = stack(repo)
  s.undo.push({ ...e, id: nextId++ })
  if (s.undo.length > LIMIT) s.undo.shift()
  s.redo = []
}

/**
 * Run `fn` and remember what it changed so it can be undone.
 * Nothing is recorded when refs and HEAD end up unchanged (e.g. a merge that
 * stopped on conflicts: Abort is the way back there).
 */
export async function record<T>(
  repo: string,
  label: string,
  kind: Entry['kind'],
  fn: () => Promise<T>,
  opts: { discard?: { paths: string[]; untracked: string[] }; hardReset?: boolean; move?: Entry['move'] } = {}
): Promise<T> {
  const before = await snap(repo)
  const files = opts.discard ? await readBackup(repo, [...opts.discard.paths, ...opts.discard.untracked]) : undefined
  let stashSha: string | undefined
  if (opts.hardReset) stashSha = (await git.run(repo, ['stash', 'create'], { okCodes: [0, 1] })).trim() || undefined
  const result = await fn()
  const after = await snap(repo)
  const move = opts.move ?? (kind === 'commit' ? 'soft' : 'keep')
  if (opts.discard || !same(before, after)) push(repo, { label, kind, move, before, after, files, discard: opts.discard, stash: stashSha })
  return result
}

/** Move HEAD and branches from the current state to `to`. */
async function restore(repo: string, to: Snap, move: Entry['move'], mode: AutoStashMode): Promise<void> {
  if (await git.currentOperation(repo)) throw new Error('A merge, rebase or cherry-pick is in progress. Continue or abort it first.')
  const cur = await snap(repo)

  // 1. branches that should exist again
  for (const [name, sha] of Object.entries(to.branches)) {
    if (!(name in cur.branches)) await git.run(repo, ['branch', name, sha])
  }
  // 2. switch HEAD back if it moved to another branch / commit
  if (to.head !== cur.head || (!to.head && to.sha !== cur.sha)) {
    const target = to.head ?? to.sha
    if (target) await git.checkout(repo, target, mode === 'off' ? 'carry' : mode)
  }
  // 3. every other branch: delete or re-point
  const names = new Set([...Object.keys(cur.branches), ...Object.keys(to.branches)])
  for (const name of names) {
    if (name === to.head) continue
    const want = to.branches[name]
    const now = (await snap(repo)).branches[name]
    if (!want && now) await git.run(repo, ['branch', '-D', name])
    else if (want && now !== want) await git.run(repo, ['branch', '-f', name, want])
  }
  // 4. move the current branch itself
  if (to.head) {
    const want = to.branches[to.head]
    const now = (await snap(repo)).sha
    if (want && now !== want) {
      await git.run(repo, ['reset', `--${move}`, want])
    }
  }
}

/** Commits that `from` has and the remote-tracking branches already contain (so undoing would need a force push). */
async function pushedBetween(repo: string, from: Snap, to: Snap): Promise<boolean> {
  const tips = new Set<string>()
  for (const [name, sha] of Object.entries(from.branches)) if (to.branches[name] !== sha) tips.add(sha)
  for (const sha of tips) {
    const out = await git.run(repo, ['branch', '-r', '--contains', sha], { okCodes: [0, 1, 129] }).catch(() => '')
    if (out.trim()) return true
  }
  return false
}

export interface UndoState {
  undo: string | null
  redo: string | null
  /** undoing would rewrite commits that are already on a remote */
  undoPushed: boolean
}

export async function state(repo: string): Promise<UndoState> {
  const s = stack(repo)
  const u = s.undo[s.undo.length - 1]
  const r = s.redo[s.redo.length - 1]
  return {
    undo: u ? u.label : null,
    redo: r ? r.label : null,
    undoPushed: u ? await pushedBetween(repo, u.after, u.before) : false
  }
}

export async function undo(repo: string, mode: AutoStashMode = 'carry'): Promise<string> {
  const s = stack(repo)
  const e = s.undo.pop()
  if (!e) return 'Nothing to undo'
  try {
    if (e.kind === 'discard') {
      if (e.files) await writeBackup(repo, e.files)
    } else {
      await restore(repo, e.before, e.move, mode)
      if (e.stash) await git.run(repo, ['stash', 'apply', e.stash])
    }
  } catch (err) {
    s.undo.push(e)
    throw err
  }
  s.redo.push(e)
  return `Undid: ${e.label}`
}

export async function redo(repo: string, mode: AutoStashMode = 'carry'): Promise<string> {
  const s = stack(repo)
  const e = s.redo.pop()
  if (!e) return 'Nothing to redo'
  try {
    if (e.kind === 'discard' && e.discard) await git.discard(repo, e.discard.paths, e.discard.untracked)
    else {
      if (e.stash) await git.run(repo, ['reset', '--hard'])
      await restore(repo, e.after, e.move, mode)
    }
  } catch (err) {
    s.redo.push(e)
    throw err
  }
  s.undo.push(e)
  return `Redid: ${e.label}`
}

/** Forget history for a repo (tests, or when a repo is closed). */
export function clear(repo: string) {
  stacks.delete(repo)
}
