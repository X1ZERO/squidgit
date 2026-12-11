import { useEffect, useMemo, useState } from 'react'
import type { RepoStatus } from '@shared/types'
import { api } from '../lib/repo'
import { useUi } from '../lib/ui'
import { FileTree } from './FileTree'
import type { Investigate } from './RepoView'

interface Props {
  repo: string
  status: RepoStatus
  activePath?: string
  /** open a file: diff when it has changes, otherwise the file itself */
  onOpenFile: (path: string, changed: boolean) => void
  onInvestigate: Investigate
}

/** Project mode: every file of the working copy, with uncommitted changes marked. */
export function ProjectPanel({ repo, status, activePath, onOpenFile, onInvestigate }: Props) {
  const ui = useUi()
  const [tracked, setTracked] = useState<string[] | null>(null)

  // reload the file list when the set of changed files changes (new or deleted files)
  const changeKey = status.files.map((f) => f.path).join('\n')
  useEffect(() => {
    api.listFiles(repo).then(setTracked, () => setTracked([]))
  }, [repo, changeKey])

  const changed = useMemo(() => {
    const m = new Map<string, string>()
    for (const f of status.files) {
      const letter = f.conflicted ? '!' : f.untracked ? '?' : f.worktree !== '.' ? f.worktree : f.index
      m.set(f.path, letter)
    }
    return m
  }, [status.files])

  const files = useMemo(() => {
    const all = new Set(tracked ?? [])
    for (const f of status.files) all.add(f.path)
    return [...all]
  }, [tracked, status.files])

  return (
    <div className="project-panel">
      <div className="ps-head">
        <span>Project files</span>
        <span className="muted small">{status.files.length ? `${status.files.length} changed` : 'clean'}</span>
      </div>
      {tracked === null ? (
        <div className="muted panel-pad">Loading files…</div>
      ) : (
        <FileTree
          files={files}
          changed={changed}
          activePath={activePath}
          onOpen={(p) => onOpenFile(p, changed.has(p))}
          onContext={(e, p) =>
            ui.menu(e, [
              { label: 'Open', onClick: () => onOpenFile(p, false) },
              ...(changed.has(p) ? [{ label: 'Show changes', onClick: () => onOpenFile(p, true) }] : []),
              { label: 'File history', onClick: () => onInvestigate(p, 'history') },
              { label: 'Blame', onClick: () => onInvestigate(p, 'blame') },
              { separator: true },
              { label: 'Open in editor', onClick: () => api.openInEditor(repo, p).catch((e) => ui.toast(String(e?.message ?? e), 'error')) },
              { label: 'Show in folder', onClick: () => api.showInFolder(`${repo}/${p}`) },
              { label: 'Copy path', onClick: () => navigator.clipboard.writeText(p) }
            ])
          }
        />
      )}
    </div>
  )
}
