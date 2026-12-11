import { useEffect, useMemo, useState } from 'react'
import type { CommitDetails } from '@shared/types'
import { api, copy, fullDate } from '../lib/repo'
import { parseDiff } from '@shared/diff'
import { SquidAvatar } from './Logo'
import { highlight } from '../lib/highlight'
import { errorText, useUi } from '../lib/ui'
import type { Investigate, OpenDiff, Selection } from './RepoView'

interface Props {
  repo: string
  hash: string
  activePath?: string
  onOpenDiff: (d: OpenDiff) => void
  onSelect: (s: Selection) => void
  onInvestigate: Investigate
}

/** Initials on a pastel circle, colour picked from the author name. */
export function Avatar({ name, size = 30 }: { name: string; size?: number }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('')
  let h = 0
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  void initials
  const pastel = ['#b9a0ff', '#ff9cc8', '#8ecbff', '#8fe3c0', '#ffd27a', '#ffb49a', '#7fdfe6', '#e0a8ff']
  return <SquidAvatar color={pastel[h % pastel.length]} size={size} />
}

/** First lines of a file's change, shown under the file list. */
function DiffPreview({ repo, hash, path, oldPath, onOpen }: { repo: string; hash: string; path: string; oldPath?: string; onOpen: () => void }) {
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    setText(null)
    api.diff(repo, { path, oldPath, commit: hash }).then((t) => live && setText(t), () => live && setText(''))
    return () => {
      live = false
    }
  }, [repo, hash, path, oldPath])
  const lines = useMemo(() => {
    const f = parseDiff(text ?? '')
    if (f.binary) return null
    const out: { no: number | null; type: string; text: string }[] = []
    for (const h of f.hunks) {
      for (const l of h.lines) {
        if (out.length >= 9) break
        out.push({ no: l.newNo ?? l.oldNo, type: l.type, text: l.text })
      }
      if (out.length >= 9) break
    }
    return out
  }, [text])
  if (text === null) return <div className="preview muted small">Loading preview…</div>
  if (!lines || !lines.length) return null
  return (
    <button className="preview" onClick={onOpen} title="Open the full diff">
      {lines.map((l, i) => (
        <div key={i} className={`pv-line ${l.type}`}>
          <span className="pv-no">{l.no ?? ''}</span>
          <span className="pv-sign">{l.type === 'add' ? '+' : l.type === 'del' ? '−' : ' '}</span>
          <span className="pv-text">{highlight(l.text || ' ')}</span>
        </div>
      ))}
    </button>
  )
}

export function CommitPanel({ repo, hash, activePath, onOpenDiff, onSelect, onInvestigate }: Props) {
  const ui = useUi()
  const [d, setD] = useState<CommitDetails | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [previewPath, setPreviewPath] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    setD(null)
    setErr(null)
    api
      .commitDetails(repo, hash)
      .then((x) => {
        if (!live) return
        setD(x)
        setPreviewPath(x.files[0]?.path ?? null)
      })
      .catch((e) => live && setErr(errorText(e)))
    return () => {
      live = false
    }
  }, [repo, hash])

  if (err) return <div className="panel-pad error-text">{err}</div>
  if (!d) return <div className="panel-pad muted">Loading…</div>
  const c = d.commit

  return (
    <div className="commit-panel">
      <div className="panel-pad">
        <div className="cp-sha" onClick={() => copy(c.hash)} title="Click to copy">
          commit <code>{c.hash.slice(0, 10)}</code>
        </div>
        <h3 className="cp-subject">{c.subject}</h3>
        {d.body && <pre className="cp-body">{d.body}</pre>}
        <div className="cp-meta">
          <div className="cp-author">
            <Avatar name={c.author} size={42} />
            <span className="cp-who">
              <b>{c.author}</b> <span className="muted">&lt;{c.email}&gt;</span>
              <span className="muted cp-date">{fullDate(c.date)}</span>
            </span>
          </div>
          {d.committer && d.committer !== c.author && <div className="muted">committed by {d.committer}</div>}
          {c.parents.length > 0 && (
            <div className="muted">
              parent{c.parents.length > 1 ? 's' : ''}:{' '}
              {c.parents.map((p) => (
                <a key={p} className="sha-link" onClick={() => onSelect({ kind: 'commit', hash: p })}>
                  {p.slice(0, 7)}{' '}
                </a>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="ps-head">
        <span>
          {d.files.length} file{d.files.length === 1 ? '' : 's'} changed
          {c.parents.length > 1 && <span className="muted small"> (vs first parent)</span>}
        </span>
      </div>
      <div className="file-list">
        {d.files.map((f) => (
          <div
            key={f.path}
            className={`file ${activePath === f.path || (!activePath && previewPath === f.path) ? 'active' : ''}`}
            title={f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}
            onClick={() => setPreviewPath(f.path)}
            onDoubleClick={() => onOpenDiff({ req: { path: f.path, oldPath: f.oldPath, commit: c.hash }, mode: 'commit' })}
            onContextMenu={(e) =>
              ui.menu(e, [
                { label: '🔍 File history', onClick: () => onInvestigate(f.path, 'history', c.hash) },
                { label: 'Blame at this commit', onClick: () => onInvestigate(f.path, 'blame', c.hash), disabled: f.status === 'D' },
                { separator: true },
                { label: 'Copy path', onClick: () => navigator.clipboard.writeText(f.path) }
              ])
            }
          >
            <span className={`fstat s-${f.status}`}>{f.status}</span>
            <span className="fpath">
              <span className="fname">{f.path.split('/').pop()}</span>
              <span className="fdir">{f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : ''}</span>
            </span>
          </div>
        ))}
      </div>
      {previewPath && (
        <DiffPreview
          key={c.hash + previewPath}
          repo={repo}
          hash={c.hash}
          path={previewPath}
          oldPath={d.files.find((f) => f.path === previewPath)?.oldPath}
          onOpen={() => {
            const f = d.files.find((x) => x.path === previewPath)
            if (f) onOpenDiff({ req: { path: f.path, oldPath: f.oldPath, commit: c.hash }, mode: 'commit' })
          }}
        />
      )}
    </div>
  )
}
