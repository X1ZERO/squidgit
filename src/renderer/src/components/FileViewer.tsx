import { useEffect, useMemo, useState } from 'react'
import { FileCode2, FileDiff, FolderOpen, History, ScanLine, X } from 'lucide-react'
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

/** Read-only view of any project file (working copy or at a commit), with line numbers. */
export function FileViewer({ repo, path, rev, onOpenDiff, onInvestigate, onClose }: Props) {
  const [text, setText] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)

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

  return (
    <div className="fileview">
      <div className="diff-head">
        <span className="mode-pill">{rev ? rev.slice(0, 7) : 'Working copy'}</span>
        <FileCode2 size={15} aria-hidden="true" />
        <b className="diff-path" title={path}>
          {path}
        </b>
        <span className="muted small">{text !== null && `${lines.length.toLocaleString()} lines`}</span>
        <span style={{ flex: 1 }} />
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
      <div className="diff-body">
        {note && <div className="muted panel-pad">{note}</div>}
        {text === null && !note && <div className="muted panel-pad">Loading…</div>}
        {text !== null && (
          <table className="code-table">
            <tbody>
              {lines.map((l, i) => (
                <tr key={i}>
                  <td className="ln">{i + 1}</td>
                  <td className="code">{colour ? highlight(l || ' ') : l || ' '}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
