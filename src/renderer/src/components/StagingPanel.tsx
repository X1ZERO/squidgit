import { useEffect, useState } from 'react'
import { Box } from 'lucide-react'
import type { FileChange, RepoStatus } from '@shared/types'
import { api } from '../lib/repo'
import { errorText, useUi } from '../lib/ui'
import type { Investigate, OpenDiff } from './RepoView'

interface Props {
  repo: string
  status: RepoStatus
  refresh: () => Promise<void>
  activePath?: string
  onOpenDiff: (d: OpenDiff | null) => void
  onInvestigate: Investigate
}

const LETTER: Record<string, string> = { M: 'M', A: 'A', D: 'D', R: 'R', C: 'C', T: 'T', U: 'U', '?': '+' }

function statusLetter(f: FileChange, staged: boolean): string {
  if (f.conflicted) return '!'
  if (f.untracked) return '+'
  const c = staged ? f.index : f.worktree
  return LETTER[c] ?? c
}

export function StagingPanel({ repo, status, refresh, activePath, onOpenDiff, onInvestigate }: Props) {
  const ui = useUi()
  const [summary, setSummary] = useState('')
  const [description, setDescription] = useState('')
  const [amend, setAmend] = useState(false)
  const [working, setWorking] = useState(false)

  const conflicted = status.files.filter((f) => f.conflicted)
  const unstaged = status.files.filter((f) => f.unstaged && !f.conflicted)
  const staged = status.files.filter((f) => f.staged)

  // When amending, prefill with the last commit message.
  useEffect(() => {
    if (!amend) return
    api.lastCommitMessage(repo).then((m) => {
      const [first, ...rest] = m.split('\n')
      setSummary(first)
      setDescription(rest.join('\n').trim())
    })
  }, [amend, repo])

  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn()
    } catch (e) {
      ui.toast(errorText(e), 'error')
    }
    await refresh()
  }

  const discard = async (files: FileChange[]) => {
    const names = files.length === 1 ? files[0].path : `${files.length} files`
    if (!(await ui.confirm(`Discard changes in ${names}?`, 'This cannot be undone.', 'Discard', true))) return
    await act(() =>
      api.discard(
        repo,
        files.filter((f) => !f.untracked).map((f) => f.path),
        files.filter((f) => f.untracked).map((f) => f.path)
      )
    )
    onOpenDiff(null)
  }

  const commit = async () => {
    const msg = description.trim() ? `${summary.trim()}\n\n${description.trim()}` : summary.trim()
    if (!msg) return ui.toast('Write a commit message first', 'error')
    if (!staged.length && !amend) return ui.toast('Stage some changes first', 'error')
    setWorking(true)
    try {
      await api.commit(repo, msg, amend)
      setSummary('')
      setDescription('')
      setAmend(false)
      ui.toast(amend ? 'Commit amended' : 'Committed')
    } catch (e) {
      ui.toast(errorText(e), 'error')
    } finally {
      setWorking(false)
      await refresh()
    }
  }

  const open = (f: FileChange, isStaged: boolean) =>
    onOpenDiff({
      req: { path: f.path, oldPath: f.oldPath, staged: isStaged, untracked: f.untracked },
      mode: f.conflicted ? 'conflict' : isStaged ? 'staged' : 'unstaged'
    })

  const fileRow = (f: FileChange, isStaged: boolean) => (
    <div
      key={(isStaged ? 's:' : 'u:') + f.path}
      className={`file ${activePath === f.path ? 'active' : ''}`}
      title={f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}
      onClick={() => open(f, isStaged)}
      onContextMenu={(e) =>
        ui.menu(e, [
          isStaged
            ? { label: 'Unstage', onClick: () => act(() => api.unstage(repo, [f.path])) }
            : { label: 'Stage', onClick: () => act(() => api.stage(repo, [f.path])) },
          ...(!isStaged ? [{ label: 'Discard changes', danger: true, onClick: () => discard([f]) }] : []),
          { separator: true },
          { label: '🔍 File history', onClick: () => onInvestigate(f.path, 'history'), disabled: f.untracked },
          { label: 'Blame', onClick: () => onInvestigate(f.path, 'blame'), disabled: f.untracked },
          { separator: true },
          { label: 'Show in folder', onClick: () => api.showInFolder(`${repo}/${f.path}`) },
          { label: 'Copy path', onClick: () => navigator.clipboard.writeText(f.path) }
        ])
      }
    >
      <span className={`fstat s-${statusLetter(f, isStaged)}`}>{statusLetter(f, isStaged)}</span>
      <span className="fpath">
        <span className="fname">
          {f.submodule && <Box size={12} className="sub-file-ic" />}
          {f.path.split('/').pop()}
        </span>
        {f.submodule ? (
          <span className="fdir sub-tag">
            submodule
            {isStaged
              ? ' · new commit recorded'
              : `${f.submodule.commit ? ' · moved' : ''}${f.submodule.modified ? ' · edited inside' : f.submodule.untracked ? ' · new files inside' : ''}`}
          </span>
        ) : (
          <span className="fdir">{f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : ''}</span>
        )}
      </span>
      <span className="fbtns" onClick={(e) => e.stopPropagation()}>
        {isStaged ? (
          <button className="small" onClick={() => act(() => api.unstage(repo, [f.path]))}>
            Unstage
          </button>
        ) : (
          <>
            <button className="small ghost" title="Discard" onClick={() => discard([f])}>
              ✕
            </button>
            <button className="small" onClick={() => act(() => api.stage(repo, [f.path]))}>
              Stage
            </button>
          </>
        )}
      </span>
    </div>
  )

  return (
    <div className="staging">
      {conflicted.length > 0 && (
        <div className="panel-section">
          <div className="ps-head conflict">
            <span>Conflicts ({conflicted.length})</span>
            <span className="muted small">click a file to merge it</span>
          </div>
          {conflicted.map((f) => (
            <div key={'c:' + f.path} className={`file ${activePath === f.path ? 'active' : ''}`} onClick={() => open(f, false)}>
              <span className="fstat s-!">!</span>
              <span className="fpath">
                <span className="fname">{f.path}</span>
              </span>
              <span className="fbtns always" onClick={(e) => e.stopPropagation()}>
                <button className="small primary" title="Open the merge editor" onClick={() => open(f, false)}>
                  Merge
                </button>
                <button
                  className="small"
                  title="More"
                  onClick={(e) =>
                    ui.menu(e, [
                      { label: 'Open merge editor', onClick: () => open(f, false) },
                      { label: 'Open in editor', onClick: () => api.openInEditor(repo, f.path).catch((err) => ui.toast(errorText(err), 'error')) },
                      { label: 'Take whole file: current (A)', onClick: () => act(() => api.resolveConflict(repo, f.path, 'ours')) },
                      { label: 'Take whole file: incoming (B)', onClick: () => act(() => api.resolveConflict(repo, f.path, 'theirs')) },
                      { label: 'Mark resolved as it is', onClick: () => act(() => api.stage(repo, [f.path])) }
                    ])
                  }
                >
                  ⋯
                </button>
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="panel-section grow-section">
        <div className="ps-head">
          <span>Unstaged ({unstaged.length})</span>
          <span>
            {unstaged.length > 0 && (
              <>
                <button className="small ghost danger" onClick={() => discard(unstaged)}>
                  Discard all
                </button>
                <button className="small" onClick={() => act(() => api.stage(repo, unstaged.map((f) => f.path)))}>
                  Stage all
                </button>
              </>
            )}
          </span>
        </div>
        <div className="file-list">
          {unstaged.map((f) => fileRow(f, false))}
          {unstaged.length === 0 && <div className="sb-empty">Working tree clean</div>}
        </div>
      </div>

      <div className="panel-section grow-section">
        <div className="ps-head">
          <span>Staged ({staged.length})</span>
          {staged.length > 0 && (
            <button className="small" onClick={() => act(() => api.unstage(repo, staged.map((f) => f.path)))}>
              Unstage all
            </button>
          )}
        </div>
        <div className="file-list">
          {staged.map((f) => fileRow(f, true))}
          {staged.length === 0 && <div className="sb-empty">Nothing staged</div>}
        </div>
      </div>

      <div className="commit-box">
        <input
          className="commit-summary"
          placeholder="Summary"
          value={summary}
          maxLength={200}
          onChange={(e) => setSummary(e.target.value)}
          onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === 'Enter' && commit()}
        />
        <span className={`char-count ${summary.length > 72 ? 'warn' : ''}`}>{summary.length}</span>
        <textarea
          placeholder="Description (optional)"
          rows={4}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === 'Enter' && commit()}
        />
        <label className="check">
          <input type="checkbox" checked={amend} onChange={(e) => setAmend(e.target.checked)} /> Amend previous commit
        </label>
        <button className="primary commit-btn" disabled={working} onClick={commit}>
          {amend ? 'Amend commit' : staged.length ? `Commit ${staged.length} file${staged.length === 1 ? '' : 's'}` : 'Commit'}
          <span className="kbd">{window.platform === 'darwin' ? '⌘↵' : 'Ctrl+↵'}</span>
        </button>
      </div>
    </div>
  )
}
