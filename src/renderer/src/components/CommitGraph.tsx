import { memo, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { layoutGraph, type GraphRow } from '@shared/graph'
import type { Commit } from '@shared/types'
import type { Actions } from '../lib/actions'
import { fullDate, laneColor, relativeTime, splitRemoteRef, type RepoData } from '../lib/repo'
import { useUi, type MenuItem } from '../lib/ui'
import type { Selection } from './RepoView'

const ROW_H = 28
const LANE_W = 14
const OVERSCAN = 12

interface Props {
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

export function CommitGraph({ data, actions, selection, onSelect, canLoadMore, onLoadMore }: Props) {
  const ui = useUi()
  const scroller = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [height, setHeight] = useState(800)
  const [search, setSearch] = useState('')

  const { rows, maxWidth } = useMemo(() => layoutGraph(data.commits), [data.commits])
  const hasWip = data.status.files.length > 0
  const headIndex = data.status.head ? data.commits.findIndex((c) => c.hash === data.status.head) : -1
  const graphW = Math.max(2, Math.min(maxWidth, 24)) * LANE_W + 8

  const filtered = useMemo(() => {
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
  }, [search, data.commits])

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

  const commitMenu = (c: Commit): MenuItem[] => {
    const short = c.hash.slice(0, 7)
    const branch = data.status.branch ?? 'HEAD'
    return [
      { label: 'Check out this commit (detached)', onClick: () => actions.checkout(c.hash) },
      { label: 'Create branch here…', onClick: () => actions.createBranch(c.hash, short) },
      { label: 'Create tag here…', onClick: () => actions.createTag(c.hash, short) },
      { separator: true },
      { label: `Cherry-pick onto ${branch}`, onClick: () => actions.cherryPick(c) },
      { label: 'Revert commit', onClick: () => actions.revert(c) },
      { label: `Merge into ${branch}`, onClick: () => actions.merge(c.hash) },
      { label: `Rebase ${branch} onto this`, onClick: () => actions.rebase(c.hash) },
      { separator: true },
      { label: `Reset ${branch} to this commit…`, danger: true, onClick: () => actions.reset(c) },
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
        className={`grow ${selected ? 'selected' : ''} ${dim ? 'dim' : ''} ${c.hash === data.status.head ? 'is-head' : ''}`}
        style={{ top }}
        onClick={() => onSelect({ kind: 'commit', hash: c.hash })}
        onContextMenu={(e) => ui.menu(e, commitMenu(c))}
      >
        <GraphCell row={row} width={graphW} merge={c.parents.length > 1} head={c.hash === data.status.head} />
        <div className="gmsg">
          {refs.map((r) => (
            <span
              key={r.kind + r.label}
              className={`ref ${r.kind} ${r.kind === 'head' ? 'current' : ''}`}
              style={{ borderColor: laneColor(row.col) }}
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
              {r.kind === 'tag' ? '⌂ ' : r.kind === 'remote' ? '☁ ' : r.kind === 'head' ? '✓ ' : ''}
              {r.label}
            </span>
          ))}
          <span className="subject">{c.subject}</span>
        </div>
        <div className="gauthor" title={c.email}>
          {c.author}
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
      <div className="graph-head">
        <div style={{ width: graphW }} className="muted small">
          graph
        </div>
        <div className="gmsg muted small">
          <input
            className="graph-search"
            placeholder="Search commits (message, author, SHA, ref)…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {filtered && <span className="muted small">{filtered.size} match</span>}
        </div>
        <div className="gauthor muted small">author</div>
        <div className="gdate muted small">date</div>
        <div className="ghash muted small">sha</div>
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

const GraphCell = memo(function GraphCell(props: { row: GraphRow; width: number; merge: boolean; head: boolean }) {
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
      {props.head && <circle cx={xc} cy={mid} r={8} fill="none" stroke={laneColor(row.col)} strokeWidth={1.5} />}
      <circle
        cx={xc}
        cy={mid}
        r={props.merge ? 3.5 : 5}
        fill={laneColor(row.col)}
        stroke="var(--bg)"
        strokeWidth={1.5}
      />
    </svg>
  )
})
