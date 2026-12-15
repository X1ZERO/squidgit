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

function Tool(props: {
  icon: ReactNode
  label: string
  onClick: () => void
  badge?: number
  disabled?: boolean
  title?: string
  menu?: MenuItem[]
  /** this tool's action is running */
  running?: boolean
}) {
  const ui = useUi()
  return (
    <div className={`tool ${props.running ? 'running' : ''}`}>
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
          disabled={props.disabled}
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
  const b = !!busy
  const running = (word: string) => !!busy && busy.toLowerCase().startsWith(word)
  const mod = window.platform === 'darwin' ? '⌘' : 'Ctrl'
  return (
    <div className="toolbar card">
      <div className="tool-group">
        <Tool
          icon={<Undo2 size={S} />}
          label="Undo"
          onClick={() => actions.undo()}
          disabled={b || !data.undo.undo}
          title={data.undo.undo ? `Undo: ${data.undo.undo} (${mod}+Z)` : 'Nothing to undo'}
        />
        <Tool
          icon={<Redo2 size={S} />}
          label="Redo"
          onClick={() => actions.redo()}
          disabled={b || !data.undo.redo}
          title={data.undo.redo ? `Redo: ${data.undo.redo} (${mod}+Shift+Z)` : 'Nothing to redo'}
        />
      </div>
      <span className="tool-sep" />
      <div className="tool-group">
        <Tool disabled={b}
          icon={<ArrowDown size={S} />}
          label="Pull"
          running={running('pull')}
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
        <Tool disabled={b}
          icon={<ArrowUp size={S} />}
          label="Push"
          running={running('push')}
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
        <Tool disabled={b}
          icon={<RefreshCw size={S} />}
          label="Fetch"
          running={running('fetch')}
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
        <Tool disabled={b} icon={<GitBranch size={S} />} label="Branch" onClick={() => actions.createBranch()} />
        <Tool icon={<Archive size={S} />} label="Stash" onClick={() => actions.stash()} disabled={b || st.files.length === 0} />
        <Tool icon={<PackageOpen size={S} />} label="Pop" onClick={() => actions.stashApply(0, true)} disabled={b || data.stashes.length === 0} />
      </div>
      <span className="tool-sep" />
      <div className="tool-group">
        <Tool disabled={b} icon={<FolderGit2 size={S} />} label="Worktree" onClick={() => actions.addWorktree()} />
        <Tool icon={<GitPullRequestArrow size={S} />} label="Pull request" onClick={onPRs} />
        <Tool icon={<ScanSearch size={S} />} label="Detective" onClick={onDetective} title="File history, blame, find text in changes" />
      </div>
    </div>
  )
}
