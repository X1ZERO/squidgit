import { useCallback, useEffect, useRef, useState } from 'react'
import type { DiffRequest } from '@shared/api'
import type { RepoInfo } from '@shared/types'
import { useRepoData } from '../lib/repo'
import { useActions } from '../lib/actions'
import { useUi } from '../lib/ui'
import { Toolbar } from './Toolbar'
import { Sidebar } from './Sidebar'
import { CommitGraph } from './CommitGraph'
import { StagingPanel } from './StagingPanel'
import { CommitPanel } from './CommitPanel'
import { MultiCommitPanel } from './MultiCommitPanel'
import { DiffView, type DiffMode } from './DiffView'
import { FileHistory } from './FileHistory'
import { PullRequests } from './PullRequests'
import { ProjectPanel } from './ProjectPanel'
import { FileViewer } from './FileViewer'
import { MergeEditor } from './MergeEditor'
import { SubmoduleView } from './SubmoduleView'
import { ActivityBar, useGitProgress } from './ActivityBar'
import { SquidMark } from './Logo'

export type Selection =
  | { kind: 'wip' }
  | { kind: 'commit'; hash: string }
  | { kind: 'commits'; hashes: string[] }
  | { kind: 'prs'; branch?: string }
  | { kind: 'files' }

export interface OpenDiff {
  req: DiffRequest
  mode: DiffMode
}

export type Investigate = (path: string, view: 'history' | 'blame', rev?: string) => void

type Center =
  | { kind: 'diff'; diff: OpenDiff }
  | { kind: 'detective'; path: string; view: 'history' | 'blame'; rev?: string }
  | { kind: 'file'; path: string; rev: string | null; changed: boolean }
  | { kind: 'submodule'; path: string; staged?: boolean; commit?: string }

export function RepoView({
  repo,
  active,
  onClose,
  onOpenRepo
}: {
  repo: RepoInfo
  active: boolean
  onClose: () => void
  /** opens (or switches to) a repo in a tab */
  onOpenRepo: (path: string) => void
}) {
  const ui = useUi()
  const [limit, setLimit] = useState(2000)
  const { data, error, refresh } = useRepoData(repo.path, limit, active)
  const [busy, setBusy] = useState<string | null>(null)
  const [selection, setSelection] = useState<Selection>({ kind: 'wip' })
  const [center, setCenter] = useState<Center | null>(null)
  const actions = useActions(repo.path, data, refresh, setBusy, onOpenRepo)
  const progress = useGitProgress(repo.path)

  // ---- jump to a commit in the graph, loading more history if it isn't loaded yet
  const [pendingReveal, setPendingReveal] = useState<string | null>(null)
  const reveal = useCallback((hash: string) => {
    setCenter(null)
    setSelection({ kind: 'commit', hash })
    setPendingReveal(hash)
  }, [])
  useEffect(() => {
    if (!pendingReveal || !data) return
    if (data.limit !== limit) return // more history is still loading
    if (data.commits.some((c) => c.hash === pendingReveal)) {
      const h = pendingReveal
      setPendingReveal(null)
      // the graph may be mounting right now (it was hidden behind a diff), so wait a moment
      setTimeout(() => window.dispatchEvent(new CustomEvent('squidgit:reveal', { detail: h })), 80)
    } else if (data.commits.length >= limit && limit < 64000) {
      setBusy('Loading more history')
      setLimit((l) => l * 2)
    } else setPendingReveal(null)
  }, [pendingReveal, data, limit])
  useEffect(() => {
    if (busy === 'Loading more history' && !pendingReveal) setBusy(null)
  }, [busy, pendingReveal])

  // after a checkout (from anywhere: sidebar, graph, PR, terminal) show the new HEAD
  const lastHead = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!data) return
    const key = data.status.branch ?? `detached:${data.status.head}`
    if (lastHead.current !== undefined && lastHead.current !== key && data.status.head) reveal(data.status.head)
    lastHead.current = key
  }, [data, reveal])

  const diff = center?.kind === 'diff' ? center.diff : null
  // submodule paths open the submodule view instead of a text diff
  const subPaths = useRef<Set<string>>(new Set())
  subPaths.current = new Set((data?.submodules ?? []).map((s) => s.path))
  const setDiff = useCallback((d: OpenDiff | null) => {
    if (d && subPaths.current.has(d.req.path) && d.mode !== 'conflict')
      setCenter({ kind: 'submodule', path: d.req.path, staged: d.req.staged, commit: d.req.commit })
    else setCenter(d ? { kind: 'diff', diff: d } : null)
  }, [])
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ repo: string; path: string; staged?: boolean }>).detail
      if (d.repo === repo.path) setCenter({ kind: 'submodule', path: d.path, staged: d.staged })
    }
    window.addEventListener('squidgit:open-submodule-diff', on)
    return () => window.removeEventListener('squidgit:open-submodule-diff', on)
  }, [repo.path])
  const investigate: Investigate = useCallback((path, view, rev) => setCenter({ kind: 'detective', path, view, rev }), [])

  /** Open a working-copy file: its diff when it has changes, otherwise the file itself. */
  const openWorkingFile = useCallback(
    (path: string, showDiff: boolean) => {
      const f = data?.status.files.find((x) => x.path === path)
      if (showDiff && f) {
        const staged = !f.unstaged
        setCenter({
          kind: 'diff',
          diff: { req: { path, oldPath: f.oldPath, staged, untracked: f.untracked }, mode: f.conflicted ? 'conflict' : staged ? 'staged' : 'unstaged' }
        })
      } else setCenter({ kind: 'file', path, rev: null, changed: !!f })
    },
    [data?.status.files]
  )

  const select = useCallback((s: Selection) => {
    setSelection(s)
    setCenter((c) => (c?.kind === 'detective' ? c : null))
  }, [])

  const openDetective = async () => {
    const v = await ui.ask({
      title: 'Detective mode',
      message: 'Investigate one file, or find the commits where some text was added or removed anywhere in the repo.',
      fields: [
        {
          name: 'mode',
          label: 'What do you want to do?',
          type: 'select',
          value: 'history',
          options: [
            { value: 'history', label: 'File history: every commit that changed a file (follows renames)' },
            { value: 'blame', label: 'Blame: who last changed each line of a file' },
            { value: 'search', label: 'Find text: commits that added or removed some text' }
          ]
        },
        { name: 'path', label: 'File path (relative to repo; optional for Find text)', placeholder: 'src/app/login.ts' },
        { name: 'text', label: 'Text to find (Find text only)', placeholder: 'API_KEY' }
      ],
      okLabel: 'Investigate'
    })
    if (!v) return
    const path = String(v.path).trim().replace(/^\.?\//, '')
    if (v.mode === 'search') {
      if (!String(v.text).trim()) return ui.toast('Enter some text to find', 'error')
      setSelection({ kind: 'wip' })
      setCenter(null)
      window.dispatchEvent(new CustomEvent('squidgit:pickaxe', { detail: { text: String(v.text), path } }))
      return
    }
    if (!path) return ui.toast('Enter a file path', 'error')
    investigate(path, v.mode as 'history' | 'blame')
  }

  useEffect(() => {
    if (active) document.title = `${repo.name}${data?.status.branch ? ` (${data.status.branch})` : ''} — Squidgit`
  }, [active, repo.name, data?.status.branch])

  // global search picks and settings changes (only for the visible tab)
  useEffect(() => {
    if (!active) return
    const onGoto = (e: Event) => {
      const d = (e as CustomEvent<{ repo: string; kind: string; value: string }>).detail
      if (d.repo !== repo.path) return
      if (d.kind === 'file') return investigate(d.value, 'history')
      reveal(d.value)
    }
    const onRefresh = () => refresh()
    window.addEventListener('squidgit:goto', onGoto)
    window.addEventListener('squidgit:refresh', onRefresh)
    return () => {
      window.removeEventListener('squidgit:goto', onGoto)
      window.removeEventListener('squidgit:refresh', onRefresh)
    }
  }, [active, repo.path, investigate, refresh, reveal])

  // keyboard shortcuts (only for the visible tab)
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (e.key === 'Escape' && center && !document.querySelector('.overlay')) setCenter(null)
      const typing = (e.target as HTMLElement)?.closest?.('input, textarea, select, [contenteditable]')
      if (mod && !typing && !document.querySelector('.overlay')) {
        const k = e.key.toLowerCase()
        if (k === 'z' && !e.shiftKey) {
          e.preventDefault()
          actions.undo()
          return
        }
        if ((k === 'z' && e.shiftKey) || (k === 'y' && !e.metaKey)) {
          e.preventDefault()
          actions.redo()
          return
        }
      }
      if (mod && e.key.toLowerCase() === 'r') {
        e.preventDefault()
        refresh()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [center, refresh, active, actions])

  if (!data) {
    return (
      <div className="loading" hidden={!active}>
        {error ? (
          <>
            <p className="error-text">{error}</p>
            <button onClick={onClose}>Back</button>
          </>
        ) : (
          <>
            <SquidMark className="loading-squid" />
            <b className="loading-title">Opening {repo.name}</b>
            <span className="loading-sub">Reading branches and history…</span>
            <div className="activity-bar indeterminate loading-bar">
              <span />
            </div>
          </>
        )}
      </div>
    )
  }

  const changes = data.status.files.length
  const otherWorktree = data.worktrees.find((w) => w.current && !w.main)

  return (
    <div className="repo" hidden={!active}>
      <Sidebar
        repo={repo}
        data={data}
        actions={actions}
        selection={selection}
        onSelect={select}
        onOpenRepo={onOpenRepo}
        onHome={onClose}
        onRefresh={refresh}
      />
      <div className="workspace">
      <Toolbar data={data} busy={busy} actions={actions} onPRs={() => select({ kind: 'prs' })} onDetective={openDetective} />
        <ActivityBar label={busy} progress={progress} />
      {otherWorktree && (
        <div className="wt-banner">
          Worktree <b>{otherWorktree.branch ?? otherWorktree.head.slice(0, 7)}</b> · {otherWorktree.path}
          <span style={{ flex: 1 }} />
          {data.worktrees
            .filter((w) => w.main)
            .map((w) => (
              <button key={w.path} className="small" onClick={() => onOpenRepo(w.path)}>
                Back to main worktree
              </button>
            ))}
        </div>
      )}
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
        <div className="center card">
          {center?.kind === 'diff' && center.diff.mode === 'conflict' && (
            <MergeEditor
              key={center.diff.req.path}
              repo={repo.path}
              path={center.diff.req.path}
              branch={data.status.branch}
              onClose={() => setCenter(null)}
              onChanged={refresh}
              onResolved={(done) => {
                const next = data.status.files.find((f) => f.conflicted && f.path !== done)
                if (next) setDiff({ req: { path: next.path }, mode: 'conflict' })
                else setCenter(null)
              }}
            />
          )}
          {center?.kind === 'diff' && center.diff.mode !== 'conflict' && (
            <DiffView
              repo={repo.path}
              open={center.diff}
              onClose={() => setCenter(null)}
              onChanged={refresh}
              onInvestigate={investigate}
            />
          )}
          {center?.kind === 'submodule' && (
            <SubmoduleView
              key={center.path + (center.staged ? ':s' : '') + (center.commit ?? '')}
              repo={repo.path}
              path={center.path}
              staged={center.staged}
              commit={center.commit}
              info={data.submodules.find((s) => s.path === center.path)}
              onClose={() => setCenter(null)}
              onChanged={refresh}
              onOpen={actions.openSubmodule}
              onUpdate={(paths, init) => actions.updateSubmodules(paths, init)}
            />
          )}
          {center?.kind === 'file' && (
            <FileViewer
              key={center.path + (center.rev ?? '')}
              repo={repo.path}
              path={center.path}
              rev={center.rev}
              onInvestigate={investigate}
              onClose={() => setCenter(null)}
              onOpenDiff={
                center.changed
                  ? () =>
                      center.rev
                        ? setDiff({ req: { path: center.path, commit: center.rev }, mode: 'commit' })
                        : openWorkingFile(center.path, true)
                  : undefined
              }
            />
          )}
          {center?.kind === 'detective' && (
            <FileHistory
              key={center.path + center.view + (center.rev ?? '')}
              repo={repo.path}
              path={center.path}
              initialView={center.view}
              initialRev={center.rev}
              onClose={() => setCenter(null)}
              onSelectCommit={(hash) => setSelection({ kind: 'commit', hash })}
            />
          )}
          {!center && (
            <CommitGraph
              repo={repo.path}
              data={data}
              actions={actions}
              selection={selection}
              onSelect={select}
              canLoadMore={data.commits.length >= limit}
              onLoadMore={() => setLimit((l) => l + 2000)}
            />
          )}
        </div>
        <div className="right card">
          {selection.kind === 'wip' && (
            <StagingPanel
              repo={repo.path}
              status={data.status}
              refresh={refresh}
              activePath={diff?.mode !== 'commit' ? diff?.req.path : undefined}
              onOpenDiff={setDiff}
              onInvestigate={investigate}
            />
          )}
          {selection.kind === 'files' && (
            <ProjectPanel
              repo={repo.path}
              status={data.status}
              activePath={center?.kind === 'file' ? center.path : center?.kind === 'diff' ? center.diff.req.path : undefined}
              onOpenFile={openWorkingFile}
              onInvestigate={investigate}
            />
          )}
          {selection.kind === 'commit' && (
            <CommitPanel
              onViewFile={(path, changed) => setCenter({ kind: 'file', path, rev: selection.hash, changed })}
              repo={repo.path}
              hash={selection.hash}
              activePath={diff?.mode === 'commit' ? diff.req.path : undefined}
              onOpenDiff={setDiff}
              onSelect={select}
              onInvestigate={investigate}
            />
          )}
          {selection.kind === 'commits' && (
            <MultiCommitPanel data={data} hashes={selection.hashes} actions={actions} onSelect={select} />
          )}
          {selection.kind === 'prs' && (
            <PullRequests
              repo={repo.path}
              data={data}
              actions={actions}
              initialBranch={selection.branch}
              onSettings={() => window.dispatchEvent(new Event('squidgit:open-settings'))}
            />
          )}
          {selection.kind !== 'wip' && changes > 0 && (
            <button className="wip-pill primary" onClick={() => select({ kind: 'wip' })}>
              {changes} uncommitted change{changes === 1 ? '' : 's'} →
            </button>
          )}
        </div>
      </div>
      </div>
    </div>
  )
}
