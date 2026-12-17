import { useEffect, useMemo, useRef, useState } from 'react'
import { GitBranch, GitCommitHorizontal, Search } from 'lucide-react'
import { FileIcon } from '../lib/fileIcon'
import type { Branch, Commit } from '@shared/types'
import { api, relativeTime } from '../lib/repo'

interface Item {
  kind: 'branch' | 'commit' | 'file'
  key: string
  label: string
  detail: string
  value: string
}

interface Cache {
  repo: string
  at: number
  branches: Branch[]
  commits: Commit[]
  files: string[]
}

/**
 * Search box in the title bar: branches, commits and files of the active repo.
 * Picking a result tells the active repo view what to show (squidgit:goto).
 */
export function GlobalSearch({ repo }: { repo: string | null }) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [cursor, setCursor] = useState(0)
  const [cache, setCache] = useState<Cache | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const load = async () => {
    if (!repo || (cache?.repo === repo && Date.now() - cache.at < 30000)) return
    const [branches, commits, files] = await Promise.all([
      api.branches(repo).catch(() => []),
      api.log(repo, 3000).catch(() => []),
      api.listFiles(repo).catch(() => [])
    ])
    setCache({ repo, at: Date.now(), branches, commits, files })
  }

  // Ctrl/Cmd+K focuses the search
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        input.current?.focus()
        input.current?.select()
      }
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [])

  const items = useMemo<Item[]>(() => {
    if (!cache || cache.repo !== repo || !q.trim()) return []
    const t = q.trim().toLowerCase()
    const branches = cache.branches
      .filter((b) => b.name.toLowerCase().includes(t))
      .slice(0, 5)
      .map<Item>((b) => ({ kind: 'branch', key: 'b' + b.name, label: b.name, detail: b.remote ? 'remote branch' : b.current ? 'current branch' : 'branch', value: b.hash }))
    const commits = cache.commits
      .filter((c) => c.subject.toLowerCase().includes(t) || c.hash.startsWith(t) || c.author.toLowerCase().includes(t))
      .slice(0, 6)
      .map<Item>((c) => ({ kind: 'commit', key: 'c' + c.hash, label: c.subject, detail: `${c.hash.slice(0, 7)} · ${c.author} · ${relativeTime(c.date)}`, value: c.hash }))
    const files = cache.files
      .filter((f) => f.toLowerCase().includes(t))
      .sort((a, b) => a.length - b.length)
      .slice(0, 6)
      .map<Item>((f) => ({ kind: 'file', key: 'f' + f, label: f.split('/').pop() ?? f, detail: f, value: f }))
    return [...branches, ...commits, ...files]
  }, [cache, q, repo])

  useEffect(() => setCursor(0), [q])

  const pick = (it: Item) => {
    window.dispatchEvent(new CustomEvent('squidgit:goto', { detail: { repo, kind: it.kind, value: it.value } }))
    setOpen(false)
    setQ('')
    input.current?.blur()
  }

  const icon = (it: Item) =>
    it.kind === 'branch' ? <GitBranch size={15} /> : it.kind === 'commit' ? <GitCommitHorizontal size={15} /> : <FileIcon path={it.value} size={15} />

  return (
    <div className={`gsearch ${repo ? '' : 'disabled'}`}>
      <Search size={15} className="gsearch-icon" aria-hidden="true" />
      <input
        ref={input}
        disabled={!repo}
        placeholder={repo ? 'Search commits, branches, or files…' : 'Open a repo to search'}
        value={q}
        onFocus={() => {
          setOpen(true)
          load()
        }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => {
          setQ(e.target.value)
          setOpen(true)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setCursor((c) => Math.min(c + 1, items.length - 1))
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setCursor((c) => Math.max(c - 1, 0))
          } else if (e.key === 'Enter' && items[cursor]) pick(items[cursor])
          else if (e.key === 'Escape') {
            setQ('')
            input.current?.blur()
          }
        }}
        aria-label="Search commits, branches, or files"
      />
      <kbd className="gsearch-kbd">{window.platform === 'darwin' ? '⌘K' : 'Ctrl K'}</kbd>
      {open && q.trim() && (
        <div className="gsearch-pop">
          {!cache && <div className="gs-empty">Loading…</div>}
          {cache && items.length === 0 && <div className="gs-empty">Nothing matches “{q}”</div>}
          {items.map((it, i) => (
            <button
              key={it.key}
              className={`gs-item ${i === cursor ? 'on' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setCursor(i)}
              onClick={() => pick(it)}
            >
              <span className={`gs-ic ${it.kind}`}>{icon(it)}</span>
              <span className="gs-text">
                <span className="gs-label">{it.label}</span>
                <span className="gs-detail">{it.detail}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
