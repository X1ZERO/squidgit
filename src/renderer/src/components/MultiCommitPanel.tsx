import type { Actions } from '../lib/actions'
import type { RepoData } from '../lib/repo'
import type { Selection } from './RepoView'

export function MultiCommitPanel(props: {
  data: RepoData
  hashes: string[]
  actions: Actions
  onSelect: (s: Selection) => void
}) {
  const { data, actions } = props
  const set = new Set(props.hashes)
  const commits = data.commits.filter((c) => set.has(c.hash))
  const branch = data.status.branch ?? 'HEAD'
  return (
    <div className="commit-panel">
      <div className="panel-pad">
        <h3 className="cp-subject">{commits.length} commits selected</h3>
        <p className="muted small">Ctrl/⌘-click toggles a commit, Shift-click selects a range.</p>
        <div className="multi-btns">
          <button className="primary" onClick={() => actions.cherryPick(commits)}>
            Cherry-pick onto {branch}
          </button>
          <button onClick={() => actions.revert(commits)}>Revert all</button>
          <button className="ghost" onClick={() => actions.copy(commits.map((c) => c.hash).join('\n'))}>
            Copy SHAs
          </button>
        </div>
      </div>
      <div className="ps-head">
        <span>Oldest at the bottom; cherry-pick applies bottom → top</span>
      </div>
      <div className="file-list">
        {commits.map((c) => (
          <div key={c.hash} className="file" onClick={() => props.onSelect({ kind: 'commit', hash: c.hash })}>
            <code className="muted">{c.hash.slice(0, 7)}</code>
            <span className="fpath">
              <span className="fname">{c.subject}</span>
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}
