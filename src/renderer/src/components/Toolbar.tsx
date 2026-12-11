import type { ReactNode } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  FolderGit2,
  GitBranch,
  GitPullRequestArrow,
  PackageOpen,
  RefreshCw,
  ScanSearch,
  Archive,
  Undo2,
  Redo2
} from 'lucide-react'
import type { Actions } from '../lib/actions'
import type { RepoData } from '../lib/repo'
import { useUi, type MenuItem } from '../lib/ui'

interface Props {
  data: RepoData
  busy: string | null
  actions: Actions
  onPRs: () => void
  onDetective: () => void
}

function Tool(props: { icon: ReactNode; label: string; onClick: () => void; badge?: number; disabled?: boolean; title?: string; menu?: MenuItem[] }) {
  const ui = useUi()
  return (
    <div className="tool">
      <button className="tool-btn" onClick={props.onClick} disabled={props.disabled} title={props.title ?? props.label}>
        <span className="tool-ic">
          {props.icon}
          {!!props.badge && <span className="tool-badge">{props.badge}</span>}
        </span>
        <span className="tool-label">{props.label}</span>
      </button>
      {props.menu && (
        <button
          className="tool-caret"
          aria-label={`${props.label} options`}
          onClick={(e) => {
            e.stopPropagation()
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
            ui.menu({ clientX: r.left - 60, clientY: r.bottom + 6, preventDefault: () => {} }, props.menu!)
          }}
        >
          <ChevronDown size={12} />
        </button>
      )}
    </div>
  )
}

export function Toolbar({ data, busy, actions, onPRs, onDetective }: Props) {
  const st = data.status
  const S = 19
  const mod = window.platform === 'darwin' ? '⌘' : 'Ctrl'
  return (
    <div className="toolbar card">
      <div className="tool-group">
        <Tool
          icon={<Undo2 size={S} />}
          label="Undo"
          onClick={() => actions.undo()}
          disabled={!data.undo.undo}
          title={data.undo.undo ? `Undo: ${data.undo.undo} (${mod}+Z)` : 'Nothing to undo'}
        />
        <Tool
          icon={<Redo2 size={S} />}
          label="Redo"
          onClick={() => actions.redo()}
          disabled={!data.undo.redo}
          title={data.undo.redo ? `Redo: ${data.undo.redo} (${mod}+Shift+Z)` : 'Nothing to redo'}
        />
      </div>
      <span className="tool-sep" />
      <div className="tool-group">
        <Tool
          icon={<ArrowDown size={S} />}
          label="Pull"
          badge={st.behind}
          onClick={() => actions.pull(false)}
          title="Pull from upstream"
          menu={[
            { label: 'Pull (merge)', onClick: () => actions.pull(false) },
            { label: 'Pull (rebase)', onClick: () => actions.pull(true) },
            { label: 'Pull from…', onClick: () => actions.pullFrom() },
            { separator: true },
            {
              label: `Reset ${st.branch ?? 'branch'} to ${st.upstream ?? 'upstream'} (hard)…`,
              danger: true,
              disabled: !st.upstream,
              onClick: () => actions.resetToUpstream()
            }
          ]}
        />
        <Tool
          icon={<ArrowUp size={S} />}
          label="Push"
          badge={st.ahead}
          onClick={() => actions.push(false)}
          title="Push current branch"
          menu={[
            { label: 'Push', onClick: () => actions.push(false) },
            { label: 'Push & set upstream…', onClick: () => actions.pushSetUpstream(), disabled: !st.branch },
            { label: 'Push to…', onClick: () => st.branch && actions.pushTo(st.branch), disabled: !st.branch },
            { label: 'Force push (with lease)', danger: true, onClick: () => actions.push(true) }
          ]}
        />
        <Tool
          icon={<RefreshCw size={S} />}
          label="Fetch"
          onClick={() => actions.fetchAll()}
          title="Fetch all remotes"
          menu={[
            { label: 'Fetch all', onClick: () => actions.fetchAll() },
            ...data.remotes.map((r) => ({ label: `Fetch ${r.name}`, onClick: () => actions.fetchRemote(r.name) }))
          ]}
        />
      </div>
      <span className="tool-sep" />
      <div className="tool-group">
        <Tool icon={<GitBranch size={S} />} label="Branch" onClick={() => actions.createBranch()} />
        <Tool icon={<Archive size={S} />} label="Stash" onClick={() => actions.stash()} disabled={st.files.length === 0} />
        <Tool icon={<PackageOpen size={S} />} label="Pop" onClick={() => actions.stashApply(0, true)} disabled={data.stashes.length === 0} />
      </div>
      <span className="tool-sep" />
      <div className="tool-group">
        <Tool icon={<FolderGit2 size={S} />} label="Worktree" onClick={() => actions.addWorktree()} />
        <Tool icon={<GitPullRequestArrow size={S} />} label="Pull request" onClick={onPRs} />
        <Tool icon={<ScanSearch size={S} />} label="Detective" onClick={onDetective} title="File history, blame, find text in changes" />
      </div>
      <div className="tool-status">{busy && <span className="busy">{busy}…</span>}</div>
    </div>
  )
}
