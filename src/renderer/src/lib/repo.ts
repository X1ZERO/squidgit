import { useCallback, useEffect, useRef, useState } from 'react'
import type { Account, Branch, Commit, Prefs, Remote, RemoteProvider, RepoAccount, RepoStatus, Stash, Tag, Worktree } from '@shared/types'

export interface RepoData {
  commits: Commit[]
  status: RepoStatus
  branches: Branch[]
  remotes: Remote[]
  stashes: Stash[]
  tags: Tag[]
  providers: RemoteProvider[]
  worktrees: Worktree[]
  repoAccounts: RepoAccount[]
  accounts: Account[]
  prefs: Prefs
}

export const api = window.api

export function useRepoData(repo: string, limit: number, active = true) {
  const [data, setData] = useState<RepoData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const inflight = useRef<Promise<void> | null>(null)
  const again = useRef(false)

  const load = useCallback(async () => {
    try {
      const [commits, status, branches, remotes, stashes, tags, providers, worktrees, repoAccounts, accounts, prefs] = await Promise.all([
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
        api.prefs()
      ])
      setData({ commits, status, branches, remotes, stashes, tags, providers, worktrees, repoAccounts, accounts, prefs })
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [repo, limit])

  /** Coalesces concurrent refreshes into at most one extra run. */
  const refresh = useCallback(async () => {
    if (inflight.current) {
      again.current = true
      return inflight.current
    }
    const p = (async () => {
      do {
        again.current = false
        await load()
      } while (again.current)
    })()
    inflight.current = p
    try {
      await p
    } finally {
      inflight.current = null
    }
  }, [load])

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

  return { data, error, refresh }
}

export const LANE_COLORS = ['#3fb6ff', '#ff6b9a', '#a3e05a', '#ffb547', '#b48cff', '#34d6c4', '#ff8a5c', '#e6d35a']
export const laneColor = (i: number) => LANE_COLORS[i % LANE_COLORS.length]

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
