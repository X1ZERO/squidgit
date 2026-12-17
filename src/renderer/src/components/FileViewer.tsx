import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { CaseSensitive, ChevronDown, ChevronUp, FileDiff, FolderOpen, History, Regex, ScanLine, Search, X } from 'lucide-react'
import { FileIcon } from '../lib/fileIcon'
import { api } from '../lib/repo'
import { errorText } from '../lib/ui'
import { highlight } from '../lib/highlight'
import type { Investigate } from './RepoView'

interface Props {
  repo: string
  path: string
  /** commit to show the file at; null = working copy */
  rev: string | null
  /** set when the file has changes here, so the diff can be opened */
  onOpenDiff?: () => void
  onInvestigate: Investigate
  onClose: () => void
}

const HIGHLIGHT_LIMIT = 4000
const MATCH_LIMIT = 10000

interface Match {
  line: number
  start: number
  end: number
}

/** Every match of the query, line by line (capped at MATCH_LIMIT). Bad regex = null. */
function findMatches(lines: string[], query: string, caseSensitive: boolean, regex: boolean): Match[] | null {
  if (!query) return []
  let re: RegExp
  try {
    re = new RegExp(regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), caseSensitive ? 'g' : 'gi')
  } catch {
    return null
  }
  const out: Match[] = []
  for (let i = 0; i < lines.length && out.length < MATCH_LIMIT; i++) {
    re.lastIndex = 0
    for (const m of lines[i].matchAll(re)) {
      if (m[0].length === 0) continue // a regex like `a*` matches empty strings everywhere
      out.push({ line: i, start: m.index!, end: m.index! + m[0].length })
      if (out.length >= MATCH_LIMIT) break
    }
  }
  return out
}

/** Read-only view of any project file (working copy or at a commit), with line numbers. */
export function FileViewer({ repo, path, rev, onOpenDiff, onInvestigate, onClose }: Props) {
  const [text, setText] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [findOpen, setFindOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [regex, setRegex] = useState(false)
  const [cur, setCur] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const findInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let live = true
    setText(null)
    setNote(null)
    const load = rev
      ? api.fileAt(repo, rev, path).then((t) => ({ text: t.includes('\0') ? null : t, binary: t.includes('\0'), size: t.length }))
      : api.readWorkingFile(repo, path)
    load
      .then((r) => {
        if (!live) return
        if (r.text === null) setNote(r.binary ? 'Binary file — no text preview.' : `Large file (${(r.size / 1e6).toFixed(1)} MB) — not shown.`)
        else setText(r.text)
      })
      .catch((e) => live && setNote(errorText(e)))
    return () => {
      live = false
    }
  }, [repo, path, rev])

  const lines = useMemo(() => (text === null ? [] : text.replace(/\n$/, '').split('\n')), [text])
  const colour = lines.length <= HIGHLIGHT_LIMIT
  const paint = (s: string) => (colour ? highlight(s) : s)

  const matches = useMemo(() => (findOpen ? findMatches(lines, query, caseSensitive, regex) : []), [findOpen, lines, query, caseSensitive, regex])
  const byLine = useMemo(() => {
    const m = new Map<number, number[]>() // line → indexes into matches
    matches?.forEach((x, i) => {
      const a = m.get(x.line)
      if (a) a.push(i)
      else m.set(x.line, [i])
    })
    return m
  }, [matches])
  const count = matches?.length ?? 0

  useEffect(() => setCur(0), [query, caseSensitive, regex, lines])

  // keep the current match in view
  useEffect(() => {
    if (!count) return
    root.current?.querySelector('mark.find-cur')?.scrollIntoView({ block: 'center', inline: 'nearest' })
  }, [cur, count, matches])

  // Ctrl/Cmd+F opens find (only when this viewer is on screen)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.code !== 'KeyF') return
      if (!root.current?.offsetParent || document.querySelector('.overlay')) return
      e.preventDefault()
      setFindOpen(true)
      const sel = window.getSelection()?.toString()
      if (sel && !sel.includes('\n')) setQuery(sel)
      requestAnimationFrame(() => findInput.current?.select())
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const step = (d: number) => count && setCur((c) => (c + d + count) % count)
  const closeFind = () => {
    setFindOpen(false)
    root.current?.focus()
  }

  const renderLine = (l: string, i: number): ReactNode => {
    const idx = byLine.get(i)
    if (!idx) return paint(l || ' ')
    const out: ReactNode[] = []
    let at = 0
    for (const k of idx) {
      const m = matches![k]
      if (m.start > at) out.push(<span key={`t${k}`}>{paint(l.slice(at, m.start))}</span>)
      out.push(
        <mark key={`m${k}`} className={k === cur ? 'find-hit find-cur' : 'find-hit'}>
          {l.slice(m.start, m.end)}
        </mark>
      )
      at = m.end
    }
    if (at < l.length) out.push(<span key="end">{paint(l.slice(at))}</span>)
    return out
  }

  return (
    <div className="fileview" ref={root} tabIndex={-1}>
      <div className="diff-head">
        <span className="mode-pill">{rev ? rev.slice(0, 7) : 'Working copy'}</span>
        <FileIcon path={path} size={15} />
        <b className="diff-path" title={path}>
          {path}
        </b>
        <span className="muted small">{text !== null && `${lines.length.toLocaleString()} lines`}</span>
        <span style={{ flex: 1 }} />
        {text !== null && (
          <button
            className={`small ghost ${findOpen ? 'on' : ''}`}
            onClick={() => (findOpen ? closeFind() : (setFindOpen(true), requestAnimationFrame(() => findInput.current?.select())))}
            title="Find in file (Ctrl+F)"
          >
            <Search size={13} /> Find
          </button>
        )}
        {onOpenDiff && (
          <button className="small" onClick={onOpenDiff} title="Show what changed in this file">
            <FileDiff size={13} /> Diff
          </button>
        )}
        <button className="small ghost" onClick={() => onInvestigate(path, 'history', rev ?? undefined)} title="Every commit that changed this file">
          <History size={13} /> History
        </button>
        <button className="small ghost" onClick={() => onInvestigate(path, 'blame', rev ?? undefined)} title="Who changed each line">
          <ScanLine size={13} /> Blame
        </button>
        {!rev && (
          <button className="small ghost" onClick={() => api.showInFolder(`${repo}/${path}`)} title="Show in folder">
            <FolderOpen size={13} />
          </button>
        )}
        <button className="ghost" onClick={onClose} title="Close (Esc)" aria-label="Close">
          <X size={16} />
        </button>
      </div>
      {findOpen && text !== null && (
        <div className="find-bar">
          <label className="filter small-filter">
            <Search size={14} aria-hidden="true" />
            <input
              ref={findInput}
              autoFocus
              placeholder="Find in file…"
              value={query}
              aria-label="Find in file"
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  step(e.shiftKey ? -1 : 1)
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  e.stopPropagation() // don't also close the viewer
                  closeFind()
                }
              }}
            />
            <span className={`find-count ${matches === null || (query && !count) ? 'none' : ''}`}>
              {matches === null ? 'Bad regex' : !query ? '' : count ? `${cur + 1} / ${count >= MATCH_LIMIT ? `${MATCH_LIMIT}+` : count}` : 'No results'}
            </span>
          </label>
          <button className={`chip ${caseSensitive ? 'on' : ''}`} onClick={() => setCaseSensitive(!caseSensitive)} title="Match case" aria-pressed={caseSensitive}>
            <CaseSensitive size={14} />
          </button>
          <button className={`chip ${regex ? 'on' : ''}`} onClick={() => setRegex(!regex)} title="Use regular expression" aria-pressed={regex}>
            <Regex size={14} />
          </button>
          <button className="ghost" onClick={() => step(-1)} disabled={!count} title="Previous match (Shift+Enter)" aria-label="Previous match">
            <ChevronUp size={15} />
          </button>
          <button className="ghost" onClick={() => step(1)} disabled={!count} title="Next match (Enter)" aria-label="Next match">
            <ChevronDown size={15} />
          </button>
          <button className="ghost" onClick={closeFind} title="Close find (Esc)" aria-label="Close find">
            <X size={15} />
          </button>
        </div>
      )}
      <div className="diff-body">
        {note && <div className="muted panel-pad">{note}</div>}
        {text === null && !note && <div className="muted panel-pad">Loading…</div>}
        {text !== null && (
          <table className="code-table">
            <tbody>
              {lines.map((l, i) => (
                <tr key={i}>
                  <td className="ln">{i + 1}</td>
                  <td className="code">{renderLine(l, i)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
