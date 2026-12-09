import { useState, type ReactNode } from 'react'
import type { Branch } from '@shared/types'
import type { Actions } from '../lib/actions'
import { api, type RepoData } from '../lib/repo'
import { useUi, type MenuItem } from '../lib/ui'
import type { Selection } from './RepoView'

interface Props {
  data: RepoData
  actions: Actions
  onSelect: (s: Selection) => void
}

function Section(props: { title: string; count?: number; extra?: ReactNode; children: ReactNode; startOpen?: boolean }) {
  const [open, setOpen] = useState(props.startOpen ?? true)
  return (
    <div className="sb-section">
      <div className="sb-head" onClick={() => setOpen(!open)}>
        <span className="chev">{open ? '▾' : '▸'}</span>
        <span className="sb-title">{props.title}</span>
        {props.count !== undefined && <span className="sb-count">{props.count}</span>}
        <span onClick={(e) => e.stopPropagation()}>{props.extra}</span>
      </div>
      {open && <div className="sb-body">{props.children}</div>}
    </div>
  )
}

export function Sidebar({ data, actions, onSelect }: Props) {
  const ui = useUi()
  const [filter, setFilter] = useState('')
  const [openRemotes, setOpenRemotes] = useState<Record<string, boolean>>({})
  const match = (s: string) => !filter || s.toLowerCase().includes(filter.toLowerCase())

  const local = data.branches.filter((b) => !b.remote && match(b.name))
  const current = data.status.branch
  const providerOf = (remote: string) => data.providers.find((p) => p.remote === remote)

  const localMenu = (b: Branch): MenuItem[] => [
    b.worktreePath && !b.current
      ? { label: 'Open its worktree', onClick: () => actions.offerWorktree(b) }
      : { label: 'Check out', onClick: () => actions.checkout(b.name), disabled: b.current },
    { label: 'Open in new worktree…', onClick: () => actions.addWorktree({ branch: b.name }), disabled: b.current || !!b.worktreePath },
    { separator: true },
    { label: `Merge ${b.name} into ${current ?? 'HEAD'}`, onClick: () => actions.merge(b.name), disabled: b.current || !current },
    { label: `Rebase ${current ?? 'HEAD'} onto ${b.name}`, onClick: () => actions.rebase(b.name), disabled: b.current || !current },
    { separator: true },
    { label: 'Push', onClick: () => actions.push(false, b.name) },
    { label: 'Push to…', onClick: () => actions.pushTo(b.name) },
    { label: 'Push & set upstream…', onClick: () => actions.pushSetUpstream(b.name) },
    { label: 'Set upstream…', onClick: () => actions.setUpstream(b.name) },
    { label: 'Create pull request…', onClick: () => onSelect({ kind: 'prs', branch: b.name }) },
    { separator: true },
    { label: 'Create branch here…', onClick: () => actions.createBranch(b.name, b.name) },
    { label: 'Create tag here…', onClick: () => actions.createTag(b.name, b.name) },
    { label: 'Rename…', onClick: () => actions.renameBranch(b.name) },
    { label: 'Copy name', onClick: () => actions.copy(b.name) },
    { separator: true },
    { label: 'Delete', danger: true, onClick: () => actions.deleteBranch(b.name), disabled: b.current || !!b.worktreePath }
  ]

  const remoteBranchMenu = (b: Branch): MenuItem[] => [
    { label: `Check out as local ${b.shortName}`, onClick: () => actions.checkoutRemote(b) },
    { label: 'Open in new worktree…', onClick: () => actions.addWorktree({ branch: b.name }) },
    { separator: true },
    { label: `Merge into ${current ?? 'HEAD'}`, onClick: () => actions.merge(b.name), disabled: !current },
    { label: `Rebase ${current ?? 'HEAD'} onto it`, onClick: () => actions.rebase(b.name), disabled: !current },
    { label: 'Create branch here…', onClick: () => actions.createBranch(b.name, b.name) },
    { label: 'Copy name', onClick: () => actions.copy(b.name) },
    { separator: true },
    { label: 'Delete on remote', danger: true, onClick: () => actions.deleteRemoteBranch(b) }
  ]

  return (
    <div className="sidebar">
      <input
        className="sb-filter"
        placeholder="Filter branches…"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
      />
      <div className="sb-scroll">
        <Section
          title="Local"
          count={local.length}
          extra={
            <button className="icon-btn" title="New branch" onClick={() => actions.createBranch()}>
              +
            </button>
          }
        >
          {local.map((b) => (
            <div
              key={b.name}
              className={`sb-item ${b.current ? 'current' : ''}`}
              title={b.upstream ? `${b.name} → ${b.upstream}` : b.name}
              onDoubleClick={() => !b.current && actions.checkout(b.name)}
              onContextMenu={(e) => ui.menu(e, localMenu(b))}
            >
              <span className="sb-icon" title={b.worktreePath && !b.current ? `open in worktree ${b.worktreePath}` : undefined}>
                {b.current ? '●' : b.worktreePath ? '⧉' : '⑂'}
              </span>
              <span className="sb-name">{b.name}</span>
              {b.ahead > 0 && <span className="ab up">↑{b.ahead}</span>}
              {b.behind > 0 && <span className="ab down">↓{b.behind}</span>}
            </div>
          ))}
        </Section>

        <Section
          title="Remotes"
          count={data.remotes.length}
          extra={
            <button className="icon-btn" title="Add remote" onClick={() => actions.addRemote()}>
              +
            </button>
          }
        >
          {data.remotes.length === 0 && <div className="sb-empty">No remotes</div>}
          {data.remotes.map((r) => {
            const open = openRemotes[r.name] ?? true
            const items = data.branches.filter((b) => b.remote === r.name && match(b.shortName))
            const prov = providerOf(r.name)
            const ra = data.repoAccounts.find((x) => x.remotes.includes(r.name))
            const acc = ra?.accountId === 'system' ? null : data.accounts.find((x) => x.id === ra?.accountId)
            const accLabel = ra?.accountId === 'system' ? 'system' : acc ? acc.label : ''
            return (
              <div key={r.name}>
                <div
                  className="sb-item remote"
                  title={r.fetchUrl}
                  onClick={() => setOpenRemotes({ ...openRemotes, [r.name]: !open })}
                  onContextMenu={(e) =>
                    ui.menu(e, [
                      { label: `Fetch ${r.name}`, onClick: () => actions.fetchRemote(r.name) },
                      { label: 'Edit…', onClick: () => actions.editRemote(r.name) },
                      ...(ra ? [{ label: `Account: ${accLabel || 'none'}…`, onClick: () => actions.chooseAccount(ra.host) }] : []),
                      { label: 'Copy URL', onClick: () => actions.copy(r.fetchUrl) },
                      ...(prov?.webUrl ? [{ label: 'Open on web', onClick: () => api.openExternal(prov.webUrl) }] : []),
                      { separator: true },
                      { label: 'Remove', danger: true, onClick: () => actions.removeRemote(r.name) }
                    ])
                  }
                >
                  <span className="chev">{open ? '▾' : '▸'}</span>
                  <span className={`sb-icon prov ${prov?.kind ?? ''}`}>{prov?.kind === 'github' ? '◆' : prov?.kind === 'gitlab' ? '▲' : '☁'}</span>
                  <span className="sb-name">{r.name}</span>
                  {ra && (
                    <span
                      className={`acc-chip ${accLabel ? '' : 'none'}`}
                      title={`Account for ${ra.host} — click to change`}
                      onClick={(e) => {
                        e.stopPropagation()
                        actions.chooseAccount(ra.host)
                      }}
                    >
                      {accLabel || 'no account'}
                    </span>
                  )}
                  <span className="sb-count">{items.length}</span>
                </div>
                {open &&
                  items.map((b) => (
                    <div
                      key={b.name}
                      className="sb-item nested"
                      title={b.name}
                      onDoubleClick={() => actions.checkoutRemote(b)}
                      onContextMenu={(e) => ui.menu(e, remoteBranchMenu(b))}
                    >
                      <span className="sb-icon">⑂</span>
                      <span className="sb-name">{b.shortName}</span>
                    </div>
                  ))}
              </div>
            )
          })}
        </Section>

        <Section
          title="Worktrees"
          count={data.worktrees.length}
          extra={
            <button className="icon-btn" title="New worktree" onClick={() => actions.addWorktree()}>
              +
            </button>
          }
        >
          {data.worktrees.map((w) => (
            <div
              key={w.path}
              className={`sb-item ${w.current ? 'current' : ''}`}
              title={w.path}
              onDoubleClick={() => !w.current && actions.openWorktree(w)}
              onContextMenu={(e) =>
                ui.menu(e, [
                  { label: 'Open', onClick: () => actions.openWorktree(w), disabled: w.current },
                  { label: 'Show in folder', onClick: () => api.showInFolder(w.path) },
                  { label: 'Copy path', onClick: () => actions.copy(w.path) },
                  { separator: true },
                  { label: w.locked ? 'Unlock' : 'Lock', onClick: () => actions.lockWorktree(w), disabled: w.main },
                  { label: 'Prune stale worktrees', onClick: () => actions.pruneWorktrees() },
                  { separator: true },
                  { label: 'Remove…', danger: true, onClick: () => actions.removeWorktree(w), disabled: w.main || w.current }
                ])
              }
            >
              <span className="sb-icon">{w.current ? '●' : '⧉'}</span>
              <span className="sb-name">
                {w.branch ?? `detached ${w.head.slice(0, 7)}`}
                <span className="wt-dir"> {w.main ? 'main' : w.path.split(/[\\/]/).pop()}</span>
              </span>
              {w.locked && <span title="locked">🔒</span>}
              {w.prunable && <span className="ab down" title="folder is missing">stale</span>}
            </div>
          ))}
        </Section>

        <Section title="Pull requests" startOpen>
          <div className="sb-item" onClick={() => onSelect({ kind: 'prs' })}>
            <span className="sb-icon">⇄</span>
            <span className="sb-name">View & create</span>
          </div>
        </Section>

        <Section title="Tags" count={data.tags.length} startOpen={false}>
          {data.tags.filter((t) => match(t.name)).map((t) => (
            <div
              key={t.name}
              className="sb-item"
              onClick={() => onSelect({ kind: 'commit', hash: t.hash })}
              onContextMenu={(e) =>
                ui.menu(e, [
                  { label: 'Check out (detached)', onClick: () => actions.checkout(t.name) },
                  { label: 'Push tag…', onClick: () => actions.pushTag(t.name) },
                  { label: 'Copy name', onClick: () => actions.copy(t.name) },
                  { separator: true },
                  { label: 'Delete', danger: true, onClick: () => actions.deleteTag(t.name) }
                ])
              }
            >
              <span className="sb-icon">⌂</span>
              <span className="sb-name">{t.name}</span>
            </div>
          ))}
        </Section>

        <Section title="Stashes" count={data.stashes.length}>
          {data.stashes.length === 0 && <div className="sb-empty">No stashes</div>}
          {data.stashes.map((s) => (
            <div
              key={s.ref}
              className="sb-item"
              title={s.message}
              onClick={() => onSelect({ kind: 'commit', hash: s.hash })}
              onContextMenu={(e) =>
                ui.menu(e, [
                  { label: 'Pop', onClick: () => actions.stashApply(s.index, true) },
                  { label: 'Apply (keep stash)', onClick: () => actions.stashApply(s.index, false) },
                  { separator: true },
                  { label: 'Delete', danger: true, onClick: () => actions.stashDrop(s.index) }
                ])
              }
            >
              <span className="sb-icon">⇩</span>
              <span className="sb-name">{s.message}</span>
            </div>
          ))}
        </Section>
      </div>
    </div>
  )
}
