import { useCallback, useEffect, useRef, useState } from 'react'
import type { Account, Branch, Commit, Prefs, Remote, RemoteProvider, RepoAccount, RepoStatus, Stash, Tag, Worktree, Submodule } from '@shared/types'

export interface RepoData {
  commits: Commit[]
  status: RepoStatus
  branches: Branch[]
  remotes: Remote[]
  stashes: Stash[]
  tags: Tag[]
  providers: RemoteProvider[]
  worktrees: Worktree[]
  submodules: Submodule[]
  repoAccounts: RepoAccount[]
  accounts: Account[]
  prefs: Prefs
  undo: { undo: string | null; redo: string | null; undoPushed: boolean }
  /** the commit limit this data was loaded with */
  limit: number
}

export const api = window.api

export function useRepoData(repo: string, limit: number, active = true) {
  const [data, setData] = useState<RepoData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const inflight = useRef<Promise<void> | null>(null)
  const again = useRef(false)

  const load = useCallback(async () => {
    try {
      const [commits, status, branches, remotes, stashes, tags, providers, worktrees, repoAccounts, accounts, prefs, undo, submodules] = await Promise.all([
        api.log(repo, limit),
        api.status(repo),
        api.branches(repo),
        api.remotes(repo),
        api.stashes(repo),
        api.tags(repo),
        api.remoteProviders(repo),
        api.worktrees(repo).catch(() => []),
        api.repoAccounts(repo),
        api.accounts(),
        api.prefs(),
        api.undoState(repo).catch(() => ({ undo: null, redo: null, undoPushed: false })),
        api.submodules(repo).catch(() => [])
      ])
      setData({ commits, status, branches, remotes, stashes, tags, providers, worktrees, repoAccounts, accounts, prefs, undo, submodules, limit })
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [repo, limit])

  // the running refresh loop must always use the latest load (e.g. after the commit limit grows)
  const loadRef = useRef(load)
  loadRef.current = load

  /** Coalesces concurrent refreshes into at most one extra run. */
  const refresh = useCallback(async () => {
    if (inflight.current) {
      again.current = true
      return inflight.current
    }
    const p = (async () => {
      do {
        again.current = false
        await loadRef.current()
      } while (again.current)
    })()
    inflight.current = p
    try {
      await p
    } finally {
      inflight.current = null
    }
  }, [])

  // Background tabs don't poll; they refresh as soon as they become active again.
  useEffect(() => {
    if (!active) return
    refresh()
    const onFocus = () => refresh()
    window.addEventListener('focus', onFocus)
    const timer = setInterval(() => document.hasFocus() && refresh(), 8000)
    return () => {
      window.removeEventListener('focus', onFocus)
      clearInterval(timer)
    }
  }, [refresh, active])

  // reload when the repo or the commit limit changes
  const firstLoad = useRef(true)
  useEffect(() => {
    if (firstLoad.current) {
      firstLoad.current = false
      return
    }
    if (active) refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load])

  return { data, error, refresh }
}

/** Pastel graph lanes; a little deeper on the light theme so lines stay visible on white. */
const LANES_LIGHT = ['#9a7cf5', '#f27fb2', '#5fb3ee', '#3fbf8f', '#e9a93a', '#f5876a', '#3cbcc8', '#c27be8']
const LANES_DARK = ['#b9a0ff', '#ffaad0', '#8ecbff', '#8fe3c0', '#ffd27a', '#ffb49a', '#7fdfe6', '#e0a8ff']
export const laneColor = (i: number) => {
  const lanes = document.documentElement.dataset.theme === 'dark' ? LANES_DARK : LANES_LIGHT
  return lanes[i % lanes.length]
}

export function relativeTime(unixSeconds: number): string {
  const diff = Date.now() / 1000 - unixSeconds
  const units: [number, string][] = [
    [60, 'second'],
    [60, 'minute'],
    [24, 'hour'],
    [7, 'day'],
    [4.345, 'week'],
    [12, 'month'],
    [Infinity, 'year']
  ]
  let v = diff
  for (const [size, name] of units) {
    if (Math.abs(v) < size) {
      const n = Math.max(0, Math.floor(v))
      return n <= 1 && name === 'second' ? 'just now' : `${n} ${name}${n === 1 ? '' : 's'} ago`
    }
    v /= size
  }
  return ''
}

export const fullDate = (unixSeconds: number) => new Date(unixSeconds * 1000).toLocaleString()

/** Split "origin/feature/x" using the known remote names. */
export function splitRemoteRef(ref: string, remotes: Remote[]): { remote: string; branch: string } | null {
  const r = [...remotes].sort((a, b) => b.name.length - a.name.length).find((x) => ref.startsWith(x.name + '/'))
  return r ? { remote: r.name, branch: ref.slice(r.name.length + 1) } : null
}

export function copy(text: string) {
  navigator.clipboard.writeText(text)
}
