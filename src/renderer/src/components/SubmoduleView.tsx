import { useCallback, useEffect, useState } from 'react'
import { ArrowRight, Box, Download, ExternalLink, Minus, Plus, RotateCcw, X } from 'lucide-react'
import type { Submodule, SubmoduleDiff } from '@shared/types'
import { api } from '../lib/repo'
import { errorText, useUi } from '../lib/ui'

interface Props {
  repo: string
  path: string
  /** staged change (index vs HEAD) */
  staged?: boolean
  /** change made by this commit */
  commit?: string
  info: Submodule | undefined
  onClose: () => void
  onChanged: () => void
  onOpen: (path: string) => void
  onUpdate: (paths: string[], init: boolean) => Promise<void>
}

const short = (h: string | null) => (h ? h.slice(0, 7) : '—')

/** A submodule change shown as "moved from A to B" with the commits in between, instead of a one-line diff. */
export function SubmoduleView({ repo, path, staged, commit, info, onClose, onChanged, onOpen, onUpdate }: Props) {
  const ui = useUi()
  const [d, setD] = useState<SubmoduleDiff | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const load = useCallback(() => {
    setErr(null)
    api.submoduleDiff(repo, { path, staged, commit }).then(setD, (e) => setErr(errorText(e)))
  }, [repo, path, staged, commit])
  useEffect(load, [load])

  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn()
      onChanged()
      load()
    } catch (e) {
      ui.toast(errorText(e), 'error')
    }
  }

  const where = commit ? `in commit ${commit.slice(0, 7)}` : staged ? 'staged' : 'not staged'
  const moved = d && d.from !== d.to
  const back = d && d.removed.length > 0 && d.added.length === 0
  const sideways = d && d.removed.length > 0 && d.added.length > 0

  return (
    <div className="diff subview">
      <div className="diff-head">
        <Box size={16} className="sub-ic" />
        <div className="sub-title">
          <b>{path}</b>
          <span className="muted small">
            Submodule · {where}
            {info?.url ? ` · ${info.url}` : ''}
          </span>
        </div>
        <span className="spacer" />
        {!commit && !staged && moved && (
          <button className="small primary" onClick={() => act(() => api.stage(repo, [path]))} title="Record the new commit in the parent repo">
            <Plus size={13} /> Stage
          </button>
        )}
        {!commit && staged && (
          <button className="small" onClick={() => act(() => api.unstage(repo, [path]))}>
            <Minus size={13} /> Unstage
          </button>
        )}
        {!commit && !staged && moved && (
          <button
            className="small"
            title="Check out the commit the parent repo records again (nothing is deleted)"
            onClick={async () => {
              if (await ui.confirm(`Reset ${path}?`, `The submodule goes back to ${short(d!.from)}. Its files are kept; only the checked-out commit changes.`, 'Reset'))
                act(() => onUpdate([path], true))
            }}
          >
            <RotateCcw size={13} /> Reset to {short(d?.from ?? null)}
          </button>
        )}
        {d && !d.initialized && !commit ? (
          <button className="small" onClick={() => act(() => onUpdate([path], true))}>
            <Download size={13} /> Initialize
          </button>
        ) : (
          <button className="small" onClick={() => onOpen(path)} title="Open the submodule as its own repo in a new tab">
            <ExternalLink size={13} /> Open
          </button>
        )}
        <button className="ghost" onClick={onClose} title="Close">
          <X size={15} />
        </button>
      </div>

      <div className="sub-body">
        {err && <div className="error-text">{err}</div>}
        {!d && !err && <div className="muted">Loading…</div>}
        {d && (
          <>
            <div className="sub-move">
              <code className="sub-sha">{short(d.from)}</code>
              <ArrowRight size={18} />
              <code className="sub-sha to">{short(d.to)}</code>
              <span className="sub-summary">
                {!moved
                  ? 'Same commit'
                  : d.unknown
                    ? "These commits aren't downloaded in the submodule yet. Open it and fetch to see them."
                    : back
                      ? `Moved back ${d.removed.length} commit${d.removed.length === 1 ? '' : 's'}`
                      : sideways
                        ? `Moved to a different line of history (${d.added.length} new, ${d.removed.length} left behind)`
                        : `${d.added.length} new commit${d.added.length === 1 ? '' : 's'}`}
              </span>
            </div>

            {(d.modified || d.untracked) && (
              <div className="banner warn sub-dirty">
                {d.modified ? 'Files inside the submodule are modified' : 'There are new untracked files inside the submodule'}. Those changes
                belong to the submodule's own repo: open it to commit them there.
                <button className="small" onClick={() => onOpen(path)}>
                  Open {path.split('/').pop()}
                </button>
              </div>
            )}

            {d.added.length > 0 && (
              <section>
                <h4>{back ? '' : 'New commits'}</h4>
                {d.added.map((c) => (
                  <div key={c.hash} className="sub-commit add">
                    <span className="sub-mark">+</span>
                    <code>{c.hash.slice(0, 7)}</code>
                    <span className="sub-subject">{c.subject}</span>
                    <span className="muted small">
                      {c.author} · {new Date(c.date).toLocaleDateString()}
                    </span>
                  </div>
                ))}
              </section>
            )}
            {d.removed.length > 0 && (
              <section>
                <h4>{back ? 'Commits no longer included' : 'Left behind'}</h4>
                {d.removed.map((c) => (
                  <div key={c.hash} className="sub-commit del">
                    <span className="sub-mark">−</span>
                    <code>{c.hash.slice(0, 7)}</code>
                    <span className="sub-subject">{c.subject}</span>
                    <span className="muted small">
                      {c.author} · {new Date(c.date).toLocaleDateString()}
                    </span>
                  </div>
                ))}
              </section>
            )}
            {!commit && !staged && moved && (
              <p className="muted small sub-help">
                The parent repo still points at {short(d.from)}. <b>Stage</b> and commit to make {short(d.to)} the version everyone gets, or{' '}
                <b>Reset</b> to go back.
              </p>
            )}
          </>
        )}
      </div>
    </div>
  )
}
