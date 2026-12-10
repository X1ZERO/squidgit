import { useEffect, useMemo, useState } from 'react'
import type { BlameLine, FileHistoryEntry } from '@shared/types'
import { api, fullDate, laneColor, relativeTime } from '../lib/repo'
import { errorText } from '../lib/ui'
import { DiffView } from './DiffView'
import { useTheme } from '../lib/theme'

interface Props {
  repo: string
  path: string
  initialView: 'history' | 'blame'
  initialRev?: string
  onClose: () => void
  onSelectCommit: (hash: string) => void
}

/** Detective mode for one file: its full history (across renames) and blame. */
export function FileHistory({ repo, path, initialView, initialRev, onClose, onSelectCommit }: Props) {
  const [view, setView] = useState(initialView)
  const [entries, setEntries] = useState<FileHistoryEntry[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(initialRev ?? null)
  const [filter, setFilter] = useState('')
  const [blameRev, setBlameRev] = useState<string | null>(initialRev ?? null)

  useEffect(() => {
    api
      .fileHistory(repo, path, 1000)
      .then((e) => {
        setEntries(e)
        setSelected((s) => s ?? e[0]?.commit.hash ?? null)
      })
      .catch((e) => setErr(errorText(e)))
  }, [repo, path])

  const shown = useMemo(() => {
    if (!entries) return []
    const q = filter.toLowerCase()
    return q
      ? entries.filter(
          (e) => e.commit.subject.toLowerCase().includes(q) || e.commit.author.toLowerCase().includes(q) || e.commit.hash.startsWith(q)
        )
      : entries
  }, [entries, filter])

  const current = entries?.find((e) => e.commit.hash === selected)
  const authors = useMemo(() => new Set(entries?.map((e) => e.commit.author)).size, [entries])

  return (
    <div className="detective">
      <div className="diff-head">
        <span className="mode-pill detective-pill">🔍 Detective</span>
        <b className="diff-path" title={path}>
          {path}
        </b>
        {entries && (
          <span className="muted small">
            {entries.length} commits · {authors} author{authors === 1 ? '' : 's'}
            {entries.length > 0 && ` · since ${new Date(entries[entries.length - 1].commit.date * 1000).toLocaleDateString()}`}
          </span>
        )}
        <span style={{ flex: 1 }} />
        <div className="seg">
          <button className={view === 'history' ? 'on' : ''} onClick={() => setView('history')}>
            History
          </button>
          <button className={view === 'blame' ? 'on' : ''} onClick={() => setView('blame')}>
            Blame
          </button>
        </div>
        <button className="ghost" onClick={onClose} title="Close (Esc)">
          ✕
        </button>
      </div>
      {err && <div className="error-text panel-pad">{err}</div>}

      {view === 'history' && (
        <div className="det-split">
          <div className="det-list">
            <input className="det-filter" placeholder="Filter commits…" value={filter} onChange={(e) => setFilter(e.target.value)} />
            {!entries && !err && <div className="muted panel-pad">Loading…</div>}
            {entries?.length === 0 && <div className="muted panel-pad">No history for this path.</div>}
            {shown.map((e) => (
              <div
                key={e.commit.hash}
                className={`det-item ${selected === e.commit.hash ? 'active' : ''}`}
                onClick={() => setSelected(e.commit.hash)}
                onDoubleClick={() => onSelectCommit(e.commit.hash)}
              >
                <div className="det-row1">
                  <span className={`fstat s-${e.status}`}>{e.status}</span>
                  <span className="det-subject">{e.commit.subject}</span>
                </div>
                <div className="det-row2 muted small">
                  <code>{e.commit.hash.slice(0, 7)}</code> · {e.commit.author} ·{' '}
                  <span title={fullDate(e.commit.date)}>{relativeTime(e.commit.date)}</span>
                  {e.oldPath && <span className="rename"> · renamed from {e.oldPath}</span>}
                </div>
              </div>
            ))}
          </div>
          <div className="det-diff">
            {current ? (
              <>
                <div className="det-actions">
                  <button className="small" onClick={() => onSelectCommit(current.commit.hash)}>
                    Show commit
                  </button>
                  <button
                    className="small"
                    onClick={() => {
                      setBlameRev(current.commit.hash)
                      setView('blame')
                    }}
                  >
                    Blame at this commit
                  </button>
                </div>
                <DiffView
                  key={current.commit.hash}
                  repo={repo}
                  open={{ req: { path: current.path, oldPath: current.oldPath, commit: current.commit.hash }, mode: 'commit' }}
                  onClose={() => setSelected(null)}
                  onChanged={async () => {}}
                  embedded
                />
              </>
            ) : (
              <div className="muted panel-pad">Select a commit to see what it changed in this file.</div>
            )}
          </div>
        </div>
      )}

      {view === 'blame' && (
        <Blame
          repo={repo}
          path={blameRev ? (entries?.find((e) => e.commit.hash === blameRev)?.path ?? path) : path}
          rev={blameRev}
          onRev={setBlameRev}
          onPick={(hash) => {
            setSelected(hash)
            setView('history')
          }}
        />
      )}
    </div>
  )
}

function Blame(props: { repo: string; path: string; rev: string | null; onRev: (r: string | null) => void; onPick: (h: string) => void }) {
  const [lines, setLines] = useState<BlameLine[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  useTheme()

  useEffect(() => {
    setLines(null)
    setErr(null)
    api
      .blame(props.repo, props.path, props.rev)
      .then(setLines)
      .catch((e) => setErr(errorText(e)))
  }, [props.repo, props.path, props.rev])

  // older commits get a fainter age bar
  const range = useMemo(() => {
    const d = (lines ?? []).map((l) => l.date).filter((x) => x > 0)
    return { min: Math.min(...d), max: Math.max(...d) }
  }, [lines])
  const colorIdx = useMemo(() => {
    const m = new Map<string, number>()
    lines?.forEach((l) => !m.has(l.hash) && m.set(l.hash, m.size))
    return m
  }, [lines])

  return (
    <div className="blame">
      <div className="det-actions">
        <span className="muted small">
          {props.rev ? (
            <>
              Blame at <code>{props.rev.slice(0, 7)}</code> ·{' '}
              <a onClick={() => props.onRev(null)}>back to working copy</a>
            </>
          ) : (
            'Blame of the working copy (uncommitted lines show as 0000000)'
          )}
        </span>
      </div>
      {err && <div className="error-text panel-pad">{err}</div>}
      {!lines && !err && <div className="muted panel-pad">Loading…</div>}
      {lines && (
        <table className="blame-table">
          <tbody>
            {lines.map((l) => {
              const uncommitted = /^0+$/.test(l.hash)
              const age = range.max > range.min ? (l.date - range.min) / (range.max - range.min) : 1
              return (
                <tr
                  key={l.line}
                  className={`${l.groupStart ? 'gstart' : ''} ${hover === l.hash ? 'hl' : ''}`}
                  onMouseEnter={() => setHover(l.hash)}
                >
                  <td className="age" style={{ background: laneColor(colorIdx.get(l.hash) ?? 0), opacity: 0.25 + 0.75 * age }} />
                  <td
                    className="who"
                    title={uncommitted ? 'Not committed yet' : `${l.summary}\n${l.author} · ${fullDate(l.date)}\n${l.hash}`}
                    onClick={() => !uncommitted && props.onPick(l.hash)}
                  >
                    {l.groupStart && (
                      <>
                        <code>{uncommitted ? 'working' : l.hash.slice(0, 7)}</code>{' '}
                        <span className="bl-author">{uncommitted ? '' : l.author}</span>{' '}
                        <span className="muted">{uncommitted ? '' : relativeTime(l.date)}</span>
                      </>
                    )}
                  </td>
                  <td className="ln">{l.line}</td>
                  <td className="code">{l.text || ' '}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </div>
  )
}
