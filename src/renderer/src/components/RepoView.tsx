import { useCallback, useEffect, useState } from 'react'
import type { DiffRequest } from '@shared/api'
import type { RepoInfo } from '@shared/types'
import { useRepoData } from '../lib/repo'
import { useActions } from '../lib/actions'
import { Toolbar } from './Toolbar'
import { Sidebar } from './Sidebar'
import { CommitGraph } from './CommitGraph'
import { StagingPanel } from './StagingPanel'
import { CommitPanel } from './CommitPanel'
import { DiffView, type DiffMode } from './DiffView'
import { PullRequests } from './PullRequests'
import { Settings } from './Settings'

export type Selection = { kind: 'wip' } | { kind: 'commit'; hash: string } | { kind: 'prs'; branch?: string }

export interface OpenDiff {
  req: DiffRequest
  mode: DiffMode
}

export function RepoView({ repo, onClose }: { repo: RepoInfo; onClose: () => void }) {
  const [limit, setLimit] = useState(2000)
  const { data, error, refresh } = useRepoData(repo.path, limit)
  const [busy, setBusy] = useState<string | null>(null)
  const [selection, setSelection] = useState<Selection>({ kind: 'wip' })
  const [diff, setDiff] = useState<OpenDiff | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const actions = useActions(repo.path, data, refresh, setBusy)

  const select = useCallback((s: Selection) => {
    setSelection(s)
    setDiff(null)
  }, [])

  // keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (e.key === 'Escape' && diff) setDiff(null)
      if (mod && e.key.toLowerCase() === 'r') {
        e.preventDefault()
        refresh()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [diff, refresh])

  if (!data) {
    return (
      <div className="loading">
        {error ? (
          <>
            <p className="error-text">{error}</p>
            <button onClick={onClose}>Back</button>
          </>
        ) : (
          'Loading…'
        )}
      </div>
    )
  }

  const changes = data.status.files.length

  return (
    <div className="repo">
      <Toolbar
        repo={repo}
        data={data}
        busy={busy}
        actions={actions}
        onSwitchRepo={onClose}
        onSettings={() => setShowSettings(true)}
        onPRs={() => select({ kind: 'prs' })}
        onRefresh={refresh}
      />
      {data.status.operation && (
        <div className="op-banner">
          <span>
            <b>{data.status.operation}</b> in progress
            {data.status.files.some((f) => f.conflicted) ? ' — resolve conflicts, stage them, then continue.' : '.'}
          </span>
          <button className="primary small" onClick={actions.continueOp}>
            Continue
          </button>
          <button className="small danger" onClick={actions.abortOp}>
            Abort
          </button>
        </div>
      )}
      <div className="main">
        <Sidebar data={data} actions={actions} onSelect={select} />
        <div className="center">
          {diff ? (
            <DiffView repo={repo.path} open={diff} onClose={() => setDiff(null)} onChanged={refresh} />
          ) : (
            <CommitGraph
              data={data}
              actions={actions}
              selection={selection}
              onSelect={select}
              canLoadMore={data.commits.length >= limit}
              onLoadMore={() => setLimit((l) => l + 2000)}
            />
          )}
        </div>
        <div className="right">
          {selection.kind === 'wip' && (
            <StagingPanel
              repo={repo.path}
              status={data.status}
              refresh={refresh}
              activePath={diff?.mode !== 'commit' ? diff?.req.path : undefined}
              onOpenDiff={setDiff}
            />
          )}
          {selection.kind === 'commit' && (
            <CommitPanel
              repo={repo.path}
              hash={selection.hash}
              activePath={diff?.mode === 'commit' ? diff.req.path : undefined}
              onOpenDiff={setDiff}
              onSelect={select}
            />
          )}
          {selection.kind === 'prs' && (
            <PullRequests
              repo={repo.path}
              data={data}
              actions={actions}
              initialBranch={selection.branch}
              onSettings={() => setShowSettings(true)}
            />
          )}
          {selection.kind !== 'wip' && changes > 0 && (
            <button className="wip-pill" onClick={() => select({ kind: 'wip' })}>
              {changes} uncommitted change{changes === 1 ? '' : 's'} →
            </button>
          )}
        </div>
      </div>
      {showSettings && (
        <Settings
          onClose={() => {
            setShowSettings(false)
            refresh()
          }}
        />
      )}
    </div>
  )
}
