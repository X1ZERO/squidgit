import { memo, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { layoutGraph, type GraphRow } from '@shared/graph'
import type { Commit } from '@shared/types'
import type { Actions } from '../lib/actions'
import { api, fullDate, laneColor, relativeTime, splitRemoteRef, type RepoData } from '../lib/repo'
import { errorText, useUi, type MenuItem } from '../lib/ui'
import { useTheme } from '../lib/theme'
import { Check, Cloud, Search, Tag } from 'lucide-react'
import { AuthorAvatar } from '../lib/authors'
import { dragRef, dropRef } from '../lib/dnd'
import type { Selection } from './RepoView'

const ROW_H = 30
const LANE_W = 22
const AV = 20 // author avatar on each commit node
const OVERSCAN = 12

interface Props {
  repo: string
  data: RepoData
  actions: Actions
  selection: Selection
  onSelect: (s: Selection) => void
  canLoadMore: boolean
  onLoadMore: () => void
}

type Ref = { label: string; kind: 'head' | 'local' | 'remote' | 'tag'; target: string }

function parseRefs(refs: string[], data: RepoData): Ref[] {
  const out: Ref[] = []
  for (const r of refs) {
    if (r === 'HEAD') out.push({ label: 'HEAD', kind: 'head', target: 'HEAD' })
    else if (r.startsWith('HEAD -> ')) {
      const n = r.slice(8)
      out.push({ label: n, kind: 'head', target: n })
    } else if (r.startsWith('tag: ')) out.push({ label: r.slice(5), kind: 'tag', target: r.slice(5) })
    else if (splitRemoteRef(r, data.remotes)) {
      if (!r.endsWith('/HEAD')) out.push({ label: r, kind: 'remote', target: r })
    } else out.push({ label: r, kind: 'local', target: r })
  }
  return out
}

export function CommitGraph({ repo, data, actions, selection, onSelect, canLoadMore, onLoadMore }: Props) {
  const ui = useUi()
  const theme = useTheme()
  const scroller = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [height, setHeight] = useState(800)
  const [search, setSearch] = useState('')
  const [searchMode, setSearchMode] = useState<'list' | 'changes'>('list')
  const [pickPath, setPickPath] = useState('')
  const [pickaxe, setPickaxe] = useState<{ hashes: Set<string>; busy: boolean; error?: string } | null>(null)
  const anchor = useRef<number | null>(null)

  // "Find text" from the Detective dialog
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ text: string; path: string }>).detail
      setSearchMode('changes')
      setPickPath(d.path)
      setSearch(d.text)
    }
    window.addEventListener('squidgit:pickaxe', on)
    return () => window.removeEventListener('squidgit:pickaxe', on)
  }, [])

  // pickaxe search runs in git (debounced)
  useEffect(() => {
    if (searchMode !== 'changes' || !search.trim()) {
      setPickaxe(null)
      return
    }
    setPickaxe((p) => ({ hashes: p?.hashes ?? new Set(), busy: true }))
    const t = setTimeout(() => {
      api
        .searchChanges(repo, search, false, pickPath || null, 5000)
        .then((cs) => setPickaxe({ hashes: new Set(cs.map((c) => c.hash)), busy: false }))
        .catch((e) => setPickaxe({ hashes: new Set(), busy: false, error: errorText(e) }))
    }, 400)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, searchMode, pickPath])

  const { rows, maxWidth } = useMemo(() => layoutGraph(data.commits), [data.commits])
  const hasWip = data.status.files.length > 0
  const headIndex = data.status.head ? data.commits.findIndex((c) => c.hash === data.status.head) : -1
  const graphW = Math.max(2, Math.min(maxWidth, 16)) * LANE_W + 8

  const filtered = useMemo(() => {
    if (searchMode === 'changes') {
      if (!pickaxe) return null
      const set = new Set<number>()
      data.commits.forEach((c, i) => pickaxe.hashes.has(c.hash) && set.add(i))
      return set
    }
    if (!search.trim()) return null
    const q = search.toLowerCase()
    const set = new Set<number>()
    data.commits.forEach((c, i) => {
      if (
        c.subject.toLowerCase().includes(q) ||
        c.author.toLowerCase().includes(q) ||
        c.hash.startsWith(q) ||
        c.refs.some((r) => r.toLowerCase().includes(q))
      )
        set.add(i)
    })
    return set
  }, [search, searchMode, pickaxe, data.commits])

  // scroll to a commit picked in the global search
  useEffect(() => {
    const on = (e: Event) => {
      const hash = (e as CustomEvent<string>).detail
      const i = data.commits.findIndex((c) => c.hash === hash)
      const el = scroller.current
      if (i < 0 || !el) return
      const y = (i + (data.status.files.length > 0 ? 1 : 0)) * ROW_H
      el.scrollTo({ top: Math.max(0, y - el.clientHeight / 3), behavior: 'smooth' })
    }
    window.addEventListener('squidgit:reveal', on)
    return () => window.removeEventListener('squidgit:reveal', on)
  }, [data.commits, data.status.files.length])

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const ro = new ResizeObserver(() => setHeight(el.clientHeight))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const offset = hasWip ? 1 : 0
  const total = data.commits.length + offset
  const first = Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN)
  const last = Math.min(total, Math.ceil((scrollTop + height) / ROW_H) + OVERSCAN)

  const multi = selection.kind === 'commits' ? new Set(selection.hashes) : null

  const commitMenu = (c: Commit): MenuItem[] => {
    const short = c.hash.slice(0, 7)
    const branch = data.status.branch ?? 'HEAD'
    if (multi && multi.has(c.hash) && multi.size > 1) {
      const cs = data.commits.filter((x) => multi.has(x.hash))
      return [
        { label: `Cherry-pick ${cs.length} commits onto ${branch}`, onClick: () => actions.cherryPick(cs) },
        { label: `Revert ${cs.length} commits`, onClick: () => actions.revert(cs) },
        { separator: true },
        { label: 'Copy SHAs', onClick: () => actions.copy(cs.map((x) => x.hash).join('\n')) }
      ]
    }
    return [
      { label: 'Check out this commit (detached)', onClick: () => actions.checkout(c.hash) },
      { label: 'Create branch here…', onClick: () => actions.createBranch(c.hash, short) },
      { label: 'Create tag here…', onClick: () => actions.createTag(c.hash, short) },
      { separator: true },
      { label: 'Create worktree here…', onClick: () => actions.addWorktree({ startPoint: c.hash }) },
      { separator: true },
      { label: `Cherry-pick onto ${branch}`, onClick: () => actions.cherryPick([c]) },
      { label: 'Revert commit', onClick: () => actions.revert([c]) },
      { label: `Merge into ${branch}`, onClick: () => actions.merge(c.hash) },
      { label: `Rebase ${branch} onto this`, onClick: () => actions.rebase(c.hash) },
      { separator: true },
      { label: `Reset ${branch} to this commit…`, danger: true, onClick: () => actions.reset(c) },
      { label: 'Reset another branch to this commit…', danger: true, onClick: () => actions.moveBranch(c) },
      { separator: true },
      { label: 'Copy SHA', onClick: () => actions.copy(c.hash) },
      { label: 'Copy message', onClick: () => actions.copy(c.subject) }
    ]
  }

  const refMenu = (r: Ref): MenuItem[] => {
    if (r.kind === 'tag')
      return [
        { label: 'Push tag…', onClick: () => actions.pushTag(r.target) },
        { label: 'Delete tag', danger: true, onClick: () => actions.deleteTag(r.target) }
      ]
    if (r.kind === 'remote') {
      const b = data.branches.find((x) => x.name === r.target)
      return [
        { label: 'Check out as local branch', onClick: () => b && actions.checkoutRemote(b), disabled: !b },
        { label: 'Merge into current', onClick: () => actions.merge(r.target) },
        { label: 'Delete on remote', danger: true, onClick: () => b && actions.deleteRemoteBranch(b), disabled: !b }
      ]
    }
    const isCurrent = r.target === data.status.branch
    return [
      { label: 'Check out', onClick: () => actions.checkout(r.target), disabled: isCurrent || r.target === 'HEAD' },
      { label: 'Merge into current', onClick: () => actions.merge(r.target), disabled: isCurrent },
      { label: 'Rebase current onto', onClick: () => actions.rebase(r.target), disabled: isCurrent },
      { label: 'Push', onClick: () => actions.push(false, r.target), disabled: r.target === 'HEAD' },
      { label: 'Push & set upstream…', onClick: () => actions.pushSetUpstream(r.target), disabled: r.target === 'HEAD' },
      { label: 'Open in new worktree…', onClick: () => actions.addWorktree({ branch: r.target }), disabled: isCurrent || r.target === 'HEAD' },
      { label: 'Delete branch', danger: true, onClick: () => actions.deleteBranch(r.target), disabled: isCurrent }
    ]
  }

  const rowsOut = []
  for (let i = first; i < last; i++) {
    const top = i * ROW_H
    if (hasWip && i === 0) {
      const col = headIndex >= 0 ? rows[headIndex].col : 0
      const s = data.status.files
      rowsOut.push(
        <div
          key="wip"
          className={`grow wip ${selection.kind === 'wip' ? 'selected' : ''}`}
          style={{ top }}
          onClick={() => onSelect({ kind: 'wip' })}
        >
          <svg width={graphW} height={ROW_H} className="gsvg">
            <circle
              cx={LANE_W / 2 + col * LANE_W}
              cy={ROW_H / 2}
              r={5}
              fill="none"
              stroke={laneColor(col)}
              strokeWidth={2}
              strokeDasharray="3 2"
            />
          </svg>
          <div className="gmsg">
            <span className="wip-label">// WIP</span>
            <span className="muted">
              {s.filter((f) => f.unstaged).length} unstaged · {s.filter((f) => f.staged).length} staged
            </span>
          </div>
        </div>
      )
      continue
    }
    const idx = i - offset
    const c = data.commits[idx]
    const row = rows[idx]
    const dim = filtered !== null && !filtered.has(idx)
    const selected = selection.kind === 'commit' && selection.hash === c.hash
    const refs = parseRefs(c.refs, data)
    rowsOut.push(
      <div
        key={c.hash}
        className={`grow ${selected || multi?.has(c.hash) ? 'selected' : ''} ${dim ? 'dim' : ''} ${c.hash === data.status.head ? 'is-head' : ''}`}
        style={{ top }}
        onMouseDown={(e) => e.shiftKey && e.preventDefault()}
        {...dropRef((src, e) => actions.dropRef(src, { kind: 'commit', hash: c.hash }, e))}
        onClick={(e) => {
          const base =
            selection.kind === 'commits' ? selection.hashes : selection.kind === 'commit' ? [selection.hash] : []
          if (e.metaKey || e.ctrlKey) {
            const next = base.includes(c.hash) ? base.filter((h) => h !== c.hash) : [...base, c.hash]
            anchor.current = idx
            if (next.length === 1) onSelect({ kind: 'commit', hash: next[0] })
            else if (next.length > 1) onSelect({ kind: 'commits', hashes: next })
          } else if (e.shiftKey && anchor.current !== null) {
            const [a, b] = [Math.min(anchor.current, idx), Math.max(anchor.current, idx)]
            onSelect({ kind: 'commits', hashes: data.commits.slice(a, b + 1).map((x) => x.hash) })
          } else {
            anchor.current = idx
            onSelect({ kind: 'commit', hash: c.hash })
          }
        }}
        onContextMenu={(e) => ui.menu(e, commitMenu(c))}
      >
        <GraphCell row={row} width={graphW} merge={c.parents.length > 1} head={c.hash === data.status.head} theme={theme} />
        {c.parents.length < 2 && row.col < 16 && (
          <span className="gnode" style={{ left: 10 + LANE_W / 2 + row.col * LANE_W - AV / 2 }}>
            <AuthorAvatar name={c.author} email={c.email} size={AV} ring={laneColor(row.col)} />
          </span>
        )}
        <div className="gmsg">
          {refs.map((r) => (
            <span
              key={r.kind + r.label}
              className={`ref ${r.kind} ${r.kind === 'head' ? 'current' : ''}`}
              style={{ borderColor: laneColor(row.col) }}
              {...(r.kind === 'local' || r.kind === 'head' || r.kind === 'remote'
                ? r.target === 'HEAD'
                  ? {}
                  : {
                      ...dragRef({ name: r.target, remote: r.kind === 'remote' }),
                      ...(r.kind !== 'remote' ? dropRef((src, e) => actions.dropRef(src, { kind: 'branch', name: r.target }, e)) : {})
                    }
                : {})}
              title={r.kind === 'tag' ? r.label : `${r.label}: drag onto another branch to merge or rebase`}
              onDoubleClick={(e) => {
                e.stopPropagation()
                if (r.kind === 'remote') {
                  const b = data.branches.find((x) => x.name === r.target)
                  if (b) actions.checkoutRemote(b)
                } else if (r.kind === 'local') actions.checkout(r.target)
              }}
              onContextMenu={(e) => {
                e.stopPropagation()
                ui.menu(e, refMenu(r))
              }}
            >
              {r.kind === 'tag' ? <Tag size={11} /> : r.kind === 'remote' ? <Cloud size={11} /> : r.kind === 'head' ? <Check size={11} strokeWidth={3} /> : null}
              {r.label}
            </span>
          ))}
          <span className="subject">{c.subject}</span>
        </div>
        <div className="gauthor" title={`${c.author} <${c.email}>`}>
          <AuthorAvatar name={c.author} email={c.email} size={18} />
          <span className="gauthor-name">{c.author}</span>
        </div>
        <div className="gdate" title={fullDate(c.date)}>
          {relativeTime(c.date)}
        </div>
        <div className="ghash">{c.hash.slice(0, 7)}</div>
      </div>
    )
  }

  return (
    <div className="graph">
      <div className="graph-tools">
        <div className="pills" role="tablist">
          <button
            role="tab"
            aria-selected={selection.kind !== 'wip'}
            className={`pill ${selection.kind !== 'wip' ? 'on' : ''}`}
            onClick={() => data.status.head && onSelect({ kind: 'commit', hash: data.status.head })}
          >
            Commits {data.status.ahead > 0 && <span className="pill-n">{data.status.ahead}</span>}
          </button>
          <button
            role="tab"
            aria-selected={selection.kind === 'wip'}
            className={`pill ${selection.kind === 'wip' ? 'on' : ''}`}
            onClick={() => onSelect({ kind: 'wip' })}
          >
            Changes {data.status.files.length > 0 && <span className="pill-n">{data.status.files.length}</span>}
          </button>
        </div>
        <label className="filter">
          <Search size={15} aria-hidden="true" />
          <input
            placeholder={searchMode === 'list' ? 'Filter commits (message, author, SHA, ref)…' : 'Text that was added or removed…'}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Filter commits"
          />
          {searchMode === 'changes' && (
            <input className="filter-path" placeholder="in path…" value={pickPath} onChange={(e) => setPickPath(e.target.value)} aria-label="Limit to path" />
          )}
          <button
            className={`chip ${searchMode === 'changes' ? 'on' : ''}`}
            onClick={() => setSearchMode(searchMode === 'changes' ? 'list' : 'changes')}
            title="Find commits that added or removed this text (git log -S)"
          >
            In diffs
          </button>
        </label>
        {pickaxe?.busy && <span className="muted small">searching…</span>}
        {pickaxe?.error && <span className="error-text small">{pickaxe.error}</span>}
        {filtered && !pickaxe?.busy && (
          <span className="muted small">
            {filtered.size} match{searchMode === 'changes' && pickaxe && pickaxe.hashes.size > filtered.size ? ` (+${pickaxe.hashes.size - filtered.size} older)` : ''}
          </span>
        )}
      </div>
      <div className="graph-scroll" ref={scroller} onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}>
        <div style={{ height: total * ROW_H + (canLoadMore ? 48 : 0), position: 'relative' }}>
          {rowsOut}
          {canLoadMore && (
            <button className="load-more" style={{ top: total * ROW_H + 8 }} onClick={onLoadMore}>
              Load more commits
            </button>
          )}
        </div>
        {data.commits.length === 0 && !hasWip && <div className="empty">No commits yet. Make your first commit.</div>}
      </div>
    </div>
  )
}

const GraphCell = memo(function GraphCell(props: { row: GraphRow; width: number; merge: boolean; head: boolean; theme: string }) {
  const { row } = props
  const x = (i: number) => LANE_W / 2 + i * LANE_W
  const mid = ROW_H / 2
  const xc = x(row.col)
  const paths: ReactElement[] = []

  row.passThrough.forEach((i) =>
    paths.push(<line key={`p${i}`} x1={x(i)} y1={0} x2={x(i)} y2={ROW_H} stroke={laneColor(i)} />)
  )
  if (row.fromTop) paths.push(<line key="t" x1={xc} y1={0} x2={xc} y2={mid} stroke={laneColor(row.col)} />)
  row.mergeIn.forEach((i) =>
    paths.push(
      <path key={`m${i}`} d={`M${x(i)},0 C${x(i)},${mid} ${xc},0 ${xc},${mid}`} stroke={laneColor(i)} fill="none" />
    )
  )
  row.parentsOut.forEach((j) =>
    paths.push(
      j === row.col ? (
        <line key={`o${j}`} x1={xc} y1={mid} x2={xc} y2={ROW_H} stroke={laneColor(j)} />
      ) : (
        <path
          key={`o${j}`}
          d={`M${xc},${mid} C${xc},${ROW_H} ${x(j)},${mid} ${x(j)},${ROW_H}`}
          stroke={laneColor(j)}
          fill="none"
        />
      )
    )
  )

  return (
    <svg width={props.width} height={ROW_H} className="gsvg">
      <g strokeWidth={2}>{paths}</g>
      {props.head && <circle cx={xc} cy={mid} r={props.merge ? 8 : 14} fill="none" stroke={laneColor(row.col)} strokeWidth={1.5} />}
      <circle
        cx={xc}
        cy={mid}
        r={props.merge ? 4 : 9}
        fill={laneColor(row.col)}
        style={{ stroke: 'var(--bg)' }}
        strokeWidth={1.5}
      />
    </svg>
  )
})
