import { useCallback, useEffect, useMemo, useState } from 'react'
import { buildPatch, parseDiff, type FileDiff } from '@shared/diff'
import { api } from '../lib/repo'
import { errorText, useUi } from '../lib/ui'
import type { Investigate, OpenDiff } from './RepoView'

export type DiffMode = 'unstaged' | 'staged' | 'commit' | 'conflict'

interface Props {
  repo: string
  open: OpenDiff
  onClose: () => void
  onChanged: () => Promise<void>
  onInvestigate?: Investigate
  /** shown inside detective mode: no close button */
  embedded?: boolean
}

interface Sel {
  hunk: number
  lines: Set<number>
  anchor: number
}

export function DiffView({ repo, open, onClose, onChanged, onInvestigate, embedded }: Props) {
  const ui = useUi()
  const [text, setText] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [sel, setSel] = useState<Sel | null>(null)
  const { req, mode } = open

  const load = useCallback(async () => {
    try {
      const t = await api.diff(repo, req)
      setText(t)
      setErr(null)
      return t
    } catch (e) {
      setErr(errorText(e))
      return null
    }
  }, [repo, req])

  useEffect(() => {
    setText(null)
    setSel(null)
    load()
  }, [load])

  const file: FileDiff = useMemo(() => parseDiff(text ?? ''), [text])
  const isNewOrDeleted = file.headerLines.some((h) => h.startsWith('new file mode') || h.startsWith('deleted file mode'))
  const lineOps = mode !== 'commit' && mode !== 'conflict' && !req.untracked && !isNewOrDeleted && !file.binary
  const hunkOps = mode !== 'commit' && mode !== 'conflict' && !req.untracked && !file.binary

  const after = async () => {
    setSel(null)
    await onChanged()
    const t = await load()
    if (t !== null && t.trim() === '') onClose()
  }

  const apply = async (hunk: number, lines: Set<number> | null, kind: 'stage' | 'unstage' | 'discard') => {
    if (kind === 'discard') {
      const what = lines ? `${lines.size} selected line${lines.size === 1 ? '' : 's'}` : 'this hunk'
      if (!(await ui.confirm(`Discard ${what}?`, 'This cannot be undone.', 'Discard', true))) return
    }
    const reverse = kind !== 'stage'
    const patch = buildPatch(file, hunk, lines, reverse)
    if (!patch) return
    try {
      await api.applyPatch(repo, patch, { cached: kind !== 'discard', reverse })
    } catch (e) {
      ui.toast(errorText(e), 'error')
    }
    await after()
  }

  const fileAction = async (kind: 'stage' | 'unstage' | 'discard') => {
    try {
      if (kind === 'stage') await api.stage(repo, [req.path])
      else if (kind === 'unstage') await api.unstage(repo, [req.path])
      else {
        if (!(await ui.confirm(`Discard all changes in ${req.path}?`, 'This cannot be undone.', 'Discard', true))) return
        await api.discard(repo, req.untracked ? [] : [req.path], req.untracked ? [req.path] : [])
      }
    } catch (e) {
      ui.toast(errorText(e), 'error')
    }
    await onChanged()
    onClose()
  }

  const resolve = async (side: 'ours' | 'theirs' | 'done') => {
    try {
      if (side === 'done') await api.stage(repo, [req.path])
      else await api.resolveConflict(repo, req.path, side)
    } catch (e) {
      ui.toast(errorText(e), 'error')
    }
    await onChanged()
    onClose()
  }

  const clickLine = (h: number, i: number, shift: boolean) => {
    if (!lineOps) return
    const type = file.hunks[h].lines[i].type
    if (type !== 'add' && type !== 'del') return
    setSel((prev) => {
      if (!prev || prev.hunk !== h) return { hunk: h, lines: new Set([i]), anchor: i }
      const lines = new Set(prev.lines)
      if (shift) {
        const [a, b] = [Math.min(prev.anchor, i), Math.max(prev.anchor, i)]
        for (let k = a; k <= b; k++) {
          const t = file.hunks[h].lines[k].type
          if (t === 'add' || t === 'del') lines.add(k)
        }
        return { ...prev, lines }
      }
      if (lines.has(i)) lines.delete(i)
      else lines.add(i)
      return lines.size ? { hunk: h, lines, anchor: i } : null
    })
  }

  const modeLabel = { unstaged: 'Unstaged', staged: 'Staged', commit: 'Commit', conflict: 'Conflict' }[mode]

  return (
    <div className={`diffview ${embedded ? 'embedded' : ''}`}>
      <div className="diff-head">
        <span className={`mode-pill ${mode}`}>{modeLabel}</span>
        <b className="diff-path" title={req.path}>
          {req.oldPath && req.oldPath !== req.path ? `${req.oldPath} → ` : ''}
          {req.path}
        </b>
        <span style={{ flex: 1 }} />
        {onInvestigate && (
          <>
            <button className="small ghost" title="Every commit that changed this file" onClick={() => onInvestigate(req.path, 'history')}>
              🔍 History
            </button>
            <button className="small ghost" title="Who changed each line" onClick={() => onInvestigate(req.path, 'blame', mode === 'commit' ? req.commit : undefined)}>
              Blame
            </button>
          </>
        )}
        {mode === 'unstaged' && (
          <>
            <button className="small ghost danger" onClick={() => fileAction('discard')}>
              Discard file
            </button>
            <button className="small primary" onClick={() => fileAction('stage')}>
              Stage file
            </button>
          </>
        )}
        {mode === 'staged' && (
          <button className="small" onClick={() => fileAction('unstage')}>
            Unstage file
          </button>
        )}
        {mode === 'conflict' && (
          <>
            <button className="small" onClick={() => resolve('ours')}>
              Use ours
            </button>
            <button className="small" onClick={() => resolve('theirs')}>
              Use theirs
            </button>
            <button className="small primary" onClick={() => resolve('done')}>
              Mark resolved
            </button>
          </>
        )}
        {!embedded && (
          <button className="ghost" onClick={onClose} title="Close (Esc)">
            ✕
          </button>
        )}
      </div>
      {lineOps && <div className="diff-hint muted small">Tip: click lines to select them (Shift-click for a range), then stage, unstage or discard just those lines.</div>}

      <div className="diff-body">
        {err && <div className="error-text panel-pad">{err}</div>}
        {text === null && !err && <div className="muted panel-pad">Loading…</div>}
        {text !== null && file.binary && <div className="muted panel-pad">Binary file — no text diff.</div>}
        {text !== null && !file.binary && file.hunks.length === 0 && text.trim() !== '' && (
          <pre className="raw-diff">
            {text.split('\n').map((l, i) => (
              <div
                key={i}
                className={
                  /^(\+\+|\+ |\+)/.test(l) && !l.startsWith('+++')
                    ? 'add'
                    : /^(--|- |-)/.test(l) && !l.startsWith('---')
                      ? 'del'
                      : l.startsWith('@@')
                        ? 'hunk'
                        : ''
                }
              >
                {l || ' '}
              </div>
            ))}
          </pre>
        )}
        {text !== null && text.trim() === '' && !err && <div className="muted panel-pad">No changes.</div>}

        {file.hunks.map((h, hi) => {
          const selHere = sel && sel.hunk === hi ? sel.lines : null
          return (
            <div key={hi} className="hunk">
              <div className="hunk-head">
                <code>{h.header}</code>
                <span style={{ flex: 1 }} />
                {hunkOps && mode === 'unstaged' && (
                  <>
                    {selHere && (
                      <>
                        <button className="small ghost danger" onClick={() => apply(hi, selHere, 'discard')}>
                          Discard {selHere.size} line{selHere.size === 1 ? '' : 's'}
                        </button>
                        <button className="small primary" onClick={() => apply(hi, selHere, 'stage')}>
                          Stage {selHere.size} line{selHere.size === 1 ? '' : 's'}
                        </button>
                      </>
                    )}
                    <button className="small ghost danger" onClick={() => apply(hi, null, 'discard')}>
                      Discard hunk
                    </button>
                    <button className="small" onClick={() => apply(hi, null, 'stage')}>
                      Stage hunk
                    </button>
                  </>
                )}
                {hunkOps && mode === 'staged' && (
                  <>
                    {selHere && (
                      <button className="small primary" onClick={() => apply(hi, selHere, 'unstage')}>
                        Unstage {selHere.size} line{selHere.size === 1 ? '' : 's'}
                      </button>
                    )}
                    <button className="small" onClick={() => apply(hi, null, 'unstage')}>
                      Unstage hunk
                    </button>
                  </>
                )}
              </div>
              <table className="diff-table">
                <tbody>
                  {h.lines.map((l, li) => (
                    <tr
                      key={li}
                      className={`dl ${l.type} ${selHere?.has(li) ? 'sel' : ''} ${lineOps && l.type !== 'ctx' ? 'selectable' : ''}`}
                      onMouseDown={(e) => {
                        if (e.shiftKey) e.preventDefault()
                      }}
                      onClick={(e) => clickLine(hi, li, e.shiftKey)}
                    >
                      <td className="ln">{l.oldNo ?? ''}</td>
                      <td className="ln">{l.newNo ?? ''}</td>
                      <td className="sign">{l.type === 'add' ? '+' : l.type === 'del' ? '−' : ''}</td>
                      <td className="code">
                        {l.text || ' '}
                        {l.noNewline && <span className="nonl"> ⏎̸ no newline at end</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        })}
      </div>
    </div>
  )
}
