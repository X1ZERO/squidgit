import type { RepoInfo } from '@shared/types'
import type { Actions } from '../lib/actions'
import type { RepoData } from '../lib/repo'
import { useUi } from '../lib/ui'

interface Props {
  repo: RepoInfo
  data: RepoData
  busy: string | null
  actions: Actions
  onSwitchRepo: () => void
  onSettings: () => void
  onPRs: () => void
  onDetective: () => void
  onRefresh: () => void
}

export function Toolbar({ repo, data, busy, actions, onSwitchRepo, onSettings, onPRs, onDetective, onRefresh }: Props) {
  const ui = useUi()
  const st = data.status
  const caret = (items: Parameters<typeof ui.menu>[1]) => (e: React.MouseEvent) => {
    e.stopPropagation()
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    ui.menu({ clientX: r.left, clientY: r.bottom + 4, preventDefault: () => {} }, items)
  }

  return (
    <div className="toolbar">
      <div className="tb-left">
        <button className="tb-repo" onClick={onSwitchRepo} title={repo.path}>
          <span className="muted small">repository</span>
          <b>{repo.name}</b>
        </button>
        <div className="tb-branch" title={st.upstream ? `tracking ${st.upstream}` : 'no upstream'}>
          <span className="muted small">
            branch{data.worktrees.length > 1 && <> · worktree {data.worktrees.findIndex((w) => w.current) + 1}/{data.worktrees.length}</>}
          </span>
          <b>{st.branch ?? `detached @ ${st.head?.slice(0, 7) ?? '—'}`}</b>
        </div>
      </div>

      <div className="tb-actions">
        <div className="split">
          <button onClick={() => actions.pull(false)} title="Pull from upstream">
            <span className="icon">↓</span>
            Pull{st.behind > 0 && <span className="count">{st.behind}</span>}
          </button>
          <button
            className="caret"
            onClick={caret([
              { label: 'Pull (merge)', onClick: () => actions.pull(false) },
              { label: 'Pull (rebase)', onClick: () => actions.pull(true) },
              { label: 'Pull from…', onClick: () => actions.pullFrom() },
              { separator: true },
              { label: `Reset ${st.branch ?? 'branch'} to ${st.upstream ?? 'upstream'} (hard)…`, danger: true, disabled: !st.upstream, onClick: () => actions.resetToUpstream() },
              { separator: true },
              { label: 'Fetch all', onClick: () => actions.fetchAll() },
              ...data.remotes.map((r) => ({ label: `Fetch ${r.name}`, onClick: () => actions.fetchRemote(r.name) }))
            ])}
          >
            ▾
          </button>
        </div>
        <div className="split">
          <button onClick={() => actions.push(false)} title="Push current branch">
            <span className="icon">↑</span>
            Push{st.ahead > 0 && <span className="count">{st.ahead}</span>}
          </button>
          <button
            className="caret"
            onClick={caret([
              { label: 'Push', onClick: () => actions.push(false) },
              { label: 'Push & set upstream…', onClick: () => actions.pushSetUpstream(), disabled: !st.branch },
              { label: 'Push to…', onClick: () => st.branch && actions.pushTo(st.branch), disabled: !st.branch },
              { label: 'Force push (with lease)', danger: true, onClick: () => actions.push(true) }
            ])}
          >
            ▾
          </button>
        </div>
        <button onClick={() => actions.fetchAll()} title="Fetch all remotes">
          <span className="icon">⟳</span>Fetch
        </button>
        <span className="tb-sep" />
        <button onClick={() => actions.createBranch()}>
          <span className="icon">⑂</span>Branch
        </button>
        <button onClick={() => actions.stash()} disabled={st.files.length === 0}>
          <span className="icon">⇩</span>Stash
        </button>
        <button onClick={() => actions.stashApply(0, true)} disabled={data.stashes.length === 0}>
          <span className="icon">⇧</span>Pop
        </button>
        <span className="tb-sep" />
        <button onClick={() => actions.addWorktree()} title="New worktree">
          <span className="icon">⧉</span>Worktree
        </button>
        <span className="tb-sep" />
        <button onClick={onPRs}>
          <span className="icon">⇄</span>Pull requests
        </button>
        <button onClick={onDetective} title="File history, blame, find text in changes">
          <span className="icon">🔍</span>Detective
        </button>
      </div>

      <div className="tb-right">
        {busy && <span className="busy">{busy}…</span>}
        <button className="ghost" onClick={onRefresh} title="Refresh (Ctrl/Cmd+R)">
          ↻
        </button>
        <button className="ghost" onClick={onSettings} title="Accounts">
          ⚙
        </button>
      </div>
    </div>
  )
}
