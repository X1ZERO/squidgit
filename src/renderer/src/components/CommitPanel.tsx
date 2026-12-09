import { useEffect, useState } from 'react'
import type { CommitDetails } from '@shared/types'
import { api, copy, fullDate } from '../lib/repo'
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

export function CommitPanel({ repo, hash, activePath, onOpenDiff, onSelect, onInvestigate }: Props) {
  const ui = useUi()
  const [d, setD] = useState<CommitDetails | null>(null)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    setD(null)
    setErr(null)
    api
      .commitDetails(repo, hash)
      .then((x) => live && setD(x))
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
          <div>
            <b>{c.author}</b> <span className="muted">&lt;{c.email}&gt;</span>
          </div>
          <div className="muted">{fullDate(c.date)}</div>
          {d.committer && d.committer !== c.author && <div className="muted">committed by {d.committer}</div>}
          {c.parents.length > 0 && (
            <div className="muted">
              parent{c.parents.length > 1 ? 's' : ''}:{' '}
              {c.parents.map((p) => (
                <a key={p} onClick={() => onSelect({ kind: 'commit', hash: p })}>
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
            className={`file ${activePath === f.path ? 'active' : ''}`}
            title={f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}
            onClick={() => onOpenDiff({ req: { path: f.path, oldPath: f.oldPath, commit: c.hash }, mode: 'commit' })}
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
    </div>
  )
}
