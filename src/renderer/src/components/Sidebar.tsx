import { useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import {
  Archive,
  ChevronDown,
  FolderTree,
  Cloud,
  FileDiff,
  FolderGit2,
  FolderOpen,
  GitBranch,
  Plus,
  RotateCw,
  Settings as Gear,
  Tag,
  Box,
  Boxes,
  RefreshCw
} from 'lucide-react'
import type { Branch, RepoInfo } from '@shared/types'
import type { Actions } from '../lib/actions'
import { api, type RepoData } from '../lib/repo'
import { useUi, type MenuItem } from '../lib/ui'
import type { Selection } from './RepoView'
import { SquidMark } from './Logo'
import { dragRef, dropRef } from '../lib/dnd'

type Nav = 'changes' | 'branches' | 'tags' | 'remotes' | 'stashes' | 'worktrees' | 'submodules'

interface Props {
  repo: RepoInfo
  data: RepoData
  actions: Actions
  selection: Selection
  onSelect: (s: Selection) => void
  onOpenRepo: (path: string) => void
  onHome: () => void
  onRefresh: () => void
}

function NavItem(p: { icon: ReactNode; label: string; count?: number; badge?: boolean; on: boolean; onClick: () => void }) {
  return (
    <button className={`nav-item ${p.on ? 'on' : ''}`} onClick={p.onClick} aria-current={p.on ? 'page' : undefined}>
      <span className="nav-ic">{p.icon}</span>
      <span className="nav-label">{p.label}</span>
      {p.count !== undefined && p.count > 0 && <span className={p.badge ? 'nav-badge' : 'nav-count'}>{p.count}</span>}
    </button>
  )
}

function PanelHead(p: { title: string; action?: ReactNode }) {
  return (
    <div className="panel-head">
      <span>{p.title}</span>
      {p.action}
    </div>
  )
}

/** Height of the section menu (Changes … Settings); null = its natural height. */
const NAV_H_KEY = 'squidgit.sidebarNavHeight'
const NAV_MIN = 72
/** room always left for the list below it */
const PANEL_MIN = 120

function loadNavHeight(): number | null {
  try {
    const v = Number(localStorage.getItem(NAV_H_KEY))
    return v > 0 ? v : null
  } catch {
    return null
  }
}
function saveNavHeight(h: number | null) {
  try {
    if (h == null) localStorage.removeItem(NAV_H_KEY)
    else localStorage.setItem(NAV_H_KEY, String(Math.round(h)))
  } catch {
    /* storage unavailable */
  }
}

export function Sidebar({ repo, data, actions, selection, onSelect, onOpenRepo, onHome, onRefresh }: Props) {
  /** single click on a branch or tag: jump to its commit in the graph */
  const goto = (hash: string) =>
    window.dispatchEvent(new CustomEvent('squidgit:goto', { detail: { repo: repo.path, kind: 'commit', value: hash } }))
  const ui = useUi()
  const [nav, setNav] = useState<Nav>('branches')
  const [navH, setNavH] = useState<number | null>(loadNavHeight)
  const navRef = useRef<HTMLElement>(null)

  /** drag the bar under the section menu to trade height between the menu and the list */
  const startNavResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    const nav = navRef.current
    const side = nav?.closest('.sidebar') as HTMLElement | null
    if (!nav || !side) return
    e.preventDefault()
    const bar = e.currentTarget
    bar.setPointerCapture(e.pointerId)
    const startY = e.clientY
    const startH = nav.getBoundingClientRect().height
    // the menu may not grow past what leaves PANEL_MIN for the list
    const max = side.getBoundingClientRect().bottom - nav.getBoundingClientRect().top - PANEL_MIN
    let h = startH
    document.body.classList.add('row-resizing')
    const move = (ev: PointerEvent) => {
      h = Math.max(NAV_MIN, Math.min(max, startH + ev.clientY - startY))
      setNavH(h)
    }
    const up = () => {
      bar.removeEventListener('pointermove', move)
      bar.removeEventListener('pointerup', up)
      bar.removeEventListener('pointercancel', up)
      document.body.classList.remove('row-resizing')
      saveNavHeight(h)
    }
    bar.addEventListener('pointermove', move)
    bar.addEventListener('pointerup', up)
    bar.addEventListener('pointercancel', up)
  }
  const [filter, setFilter] = useState('')
  const [openRemotes, setOpenRemotes] = useState<Record<string, boolean>>({})
  const match = (s: string) => !filter || s.toLowerCase().includes(filter.toLowerCase())

  const local = data.branches.filter((b) => !b.remote && match(b.name))
  const current = data.status.branch
  const providerOf = (remote: string) => data.providers.find((p) => p.remote === remote)
  const changes = data.status.files.length
  const showChanges = selection.kind === 'wip' && nav === 'changes'

  const menuBelow = (el: HTMLElement, items: MenuItem[]) => {
    const r = el.getBoundingClientRect()
    ui.menu({ clientX: r.left, clientY: r.bottom + 6, preventDefault: () => {} }, items)
  }

  const repoMenu = async (el: HTMLElement) => {
    const recent = (await api.recentRepos()).filter((r) => r.path !== repo.path).slice(0, 10)
    menuBelow(el, [
      ...recent.map((x) => ({ label: `${x.wslDistro ? '🐧 ' : ''}${x.name}`, onClick: () => onOpenRepo(x.path) })),
      ...(recent.length ? [{ separator: true }] : []),
      {
        label: 'Open repository…',
        onClick: async () => {
          const d = await api.pickFolder()
          if (d) onOpenRepo(d)
        }
      },
      { label: 'Show in folder', onClick: () => api.showInFolder(repo.path) },
      { label: 'Close repo (back to Home)', onClick: onHome }
    ])
  }

  const branchMenu = (el: HTMLElement) =>
    menuBelow(el, [
      ...data.branches
        .filter((b) => !b.remote)
        .slice(0, 15)
        .map((b) => ({ label: `${b.current ? '✓ ' : '    '}${b.name}`, onClick: () => actions.checkout(b.name), disabled: b.current })),
      { separator: true },
      { label: 'New branch…', onClick: () => actions.createBranch() },
      { label: 'All branches', onClick: () => setNav('branches') }
    ])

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


  // the chosen height only applies while a list shares the sidebar; alone, the menu shows in full
  const sizedNav = navH != null && nav !== 'changes'

  return (
    <aside className="sidebar">
      <div className="sb-top">
        <div className="sb-label">Repository</div>
        <button className="picker" onClick={(e) => repoMenu(e.currentTarget)} title={repo.path}>
          <FolderOpen size={16} aria-hidden="true" />
          <span className="picker-name">
            {repo.wslDistro && <span className="wsl-badge">🐧 </span>}
            {repo.name}
          </span>
          <ChevronDown size={15} aria-hidden="true" />
        </button>
        <div className="picker-row">
          <button
            className="picker"
            onClick={(e) => branchMenu(e.currentTarget)}
            title={data.status.upstream ? `tracking ${data.status.upstream}` : 'no upstream'}
          >
            <GitBranch size={16} aria-hidden="true" />
            <span className="picker-name">{current ?? `detached @ ${data.status.head?.slice(0, 7) ?? '—'}`}</span>
            <ChevronDown size={15} aria-hidden="true" />
          </button>
          <button className="picker-icon" onClick={onRefresh} title="Refresh (Ctrl/Cmd+R)" aria-label="Refresh">
            <RotateCw size={15} />
          </button>
        </div>
      </div>

      <nav
        className={`sb-nav ${sizedNav ? 'sized' : ''}`}
        ref={navRef}
        style={sizedNav ? { height: navH } : undefined}
        aria-label="Repository sections"
      >
        <NavItem
          icon={<FileDiff size={17} />}
          label="Changes"
          count={changes}
          badge
          on={showChanges}
          onClick={() => {
            setNav('changes')
            onSelect({ kind: 'wip' })
          }}
        />
        <NavItem
          icon={<FolderTree size={17} />}
          label="Files"
          on={selection.kind === 'files'}
          onClick={() => {
            setNav('changes')
            onSelect({ kind: 'files' })
          }}
        />
        <NavItem icon={<GitBranch size={17} />} label="Branches" count={data.branches.filter((b) => !b.remote).length} on={nav === 'branches'} onClick={() => setNav('branches')} />
        <NavItem icon={<Tag size={17} />} label="Tags" count={data.tags.length} on={nav === 'tags'} onClick={() => setNav('tags')} />
        <NavItem icon={<Cloud size={17} />} label="Remotes" count={data.remotes.length} on={nav === 'remotes'} onClick={() => setNav('remotes')} />
        <NavItem icon={<Archive size={17} />} label="Stashes" count={data.stashes.length} on={nav === 'stashes'} onClick={() => setNav('stashes')} />
        <NavItem
          icon={<FolderGit2 size={17} />}
          label="Worktrees"
          count={data.worktrees.length > 1 ? data.worktrees.length : undefined}
          on={nav === 'worktrees'}
          onClick={() => setNav('worktrees')}
        />
        {data.submodules.length > 0 && (
          <NavItem
            icon={<Boxes size={17} />}
            label="Submodules"
            count={data.submodules.filter((s) => s.state !== 'ok' || s.modified).length || data.submodules.length}
            on={nav === 'submodules'}
            onClick={() => setNav('submodules')}
          />
        )}
        <NavItem icon={<Gear size={17} />} label="Settings" on={false} onClick={() => window.dispatchEvent(new Event('squidgit:open-settings'))} />
      </nav>

      {nav !== 'changes' && (
        <div
          className="sb-resizer"
          role="separator"
          aria-orientation="horizontal"
          title="Drag to resize · double-click to reset"
          onPointerDown={startNavResize}
          onDoubleClick={() => {
            setNavH(null)
            saveNavHeight(null)
          }}
        />
      )}

      {nav !== 'changes' && (
        <div className="sb-panel">
          {(nav === 'branches' || nav === 'tags') && (
            <input className="sb-filter" placeholder={nav === 'tags' ? 'Filter tags…' : 'Filter branches…'} value={filter} onChange={(e) => setFilter(e.target.value)} />
          )}
          <div className="sb-scroll">
            {nav === 'branches' && (
              <>
                <PanelHead
                  title="Local"
                  action={
                    <button className="icon-btn" title="New branch" aria-label="New branch" onClick={() => actions.createBranch()}>
                      <Plus size={14} />
                    </button>
                  }
                />
          {local.map((b) => (
            <div
              key={b.name}
              className={`sb-item ${b.current ? 'current' : ''}`}
              title={b.upstream ? `${b.name} → ${b.upstream}` : b.name}
              onClick={() => goto(b.hash)}
              onDoubleClick={() => !b.current && actions.checkout(b.name)}
              onContextMenu={(e) => ui.menu(e, localMenu(b))}
              {...dragRef({ name: b.name, remote: false })}
              {...dropRef((src, e) => actions.dropRef(src, { kind: 'branch', name: b.name }, e))}
            >
              <span className="sb-icon" title={b.worktreePath && !b.current ? `open in worktree ${b.worktreePath}` : undefined}>
                {b.current ? <span className="dot-current" /> : b.worktreePath ? <FolderGit2 size={13} /> : <GitBranch size={13} />}
              </span>
              <span className="sb-name">{b.name}</span>
              {b.ahead > 0 && <span className="ab up">↑{b.ahead}</span>}
              {b.behind > 0 && <span className="ab down">↓{b.behind}</span>}
            </div>
          ))}

                {data.branches.some((b) => b.remote && match(b.name)) && <PanelHead title="Remote" />}
                {data.branches
                  .filter((b) => b.remote && match(b.name))
                  .map((b) => (
                    <div
                      key={b.name}
                      className="sb-item"
                      title={b.name}
                      onClick={() => goto(b.hash)}
                      onDoubleClick={() => actions.checkoutRemote(b)}
                      onContextMenu={(e) => ui.menu(e, remoteBranchMenu(b))}
                      {...dragRef({ name: b.name, remote: true })}
                    >
                      <span className="sb-icon">
                        <Cloud size={13} />
                      </span>
                      <span className="sb-name">{b.name}</span>
                    </div>
                  ))}
              </>
            )}
            {nav === 'remotes' && (
              <>
                <PanelHead
                  title="Remotes"
                  action={
                    <button className="icon-btn" title="Add remote" aria-label="Add remote" onClick={() => actions.addRemote()}>
                      <Plus size={14} />
                    </button>
                  }
                />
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
                      onClick={() => goto(b.hash)}
                      onDoubleClick={() => actions.checkoutRemote(b)}
                      onContextMenu={(e) => ui.menu(e, remoteBranchMenu(b))}
                    >
                      <span className="sb-icon"><GitBranch size={13} /></span>
                      <span className="sb-name">{b.shortName}</span>
                    </div>
                  ))}
              </div>
            )
          })}

              </>
            )}
            {nav === 'worktrees' && (
              <>
                <PanelHead
                  title="Worktrees"
                  action={
                    <button className="icon-btn" title="New worktree" aria-label="New worktree" onClick={() => actions.addWorktree()}>
                      <Plus size={14} />
                    </button>
                  }
                />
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
              <span className="sb-icon">{w.current ? <span className="dot-current" /> : <FolderGit2 size={13} />}</span>
              <span className="sb-name">
                {w.branch ?? `detached ${w.head.slice(0, 7)}`}
                <span className="wt-dir"> {w.main ? 'main' : w.path.split(/[\\/]/).pop()}</span>
              </span>
              {w.locked && <span title="locked">🔒</span>}
              {w.prunable && <span className="ab down" title="folder is missing">stale</span>}
            </div>
          ))}

              </>
            )}
            {nav === 'submodules' && (
              <>
                <PanelHead
                  title="Submodules"
                  action={
                    <button className="icon-btn" title="Initialize and update all" aria-label="Update all submodules" onClick={() => actions.updateSubmodules([], true)}>
                      <RefreshCw size={13} />
                    </button>
                  }
                />
                {data.submodules.map((s) => {
                  const badge =
                    s.state === 'uninitialized'
                      ? { cls: 'muted', text: 'not set up', tip: 'Not downloaded yet. Double-click or right-click → Initialize.' }
                      : s.state === 'moved'
                        ? { cls: 'down', text: 'moved', tip: `Checked out ${s.current?.slice(0, 7)}, the repo records ${s.recorded?.slice(0, 7)}` }
                        : s.state === 'conflict'
                          ? { cls: 'down', text: 'conflict', tip: 'Merge conflict on the submodule commit' }
                          : s.modified || s.untracked
                            ? { cls: 'up', text: 'changes', tip: 'Has uncommitted changes inside. Open it to commit them.' }
                            : null
                  return (
                    <div
                      key={s.path}
                      className="sb-item"
                      title={`${s.path}\n${s.url}${s.describe ? `\n${s.describe}` : ''}`}
                      onClick={() => {
                        const f = data.status.files.find((x) => x.path === s.path)
                        if (f) window.dispatchEvent(new CustomEvent('squidgit:open-submodule-diff', { detail: { repo: repo.path, path: s.path, staged: !f.unstaged && f.staged } }))
                      }}
                      onDoubleClick={() => (s.state === 'uninitialized' ? actions.updateSubmodules([s.path], true) : actions.openSubmodule(s.path))}
                      onContextMenu={(e) =>
                        ui.menu(e, [
                          { label: 'Open in new tab', onClick: () => actions.openSubmodule(s.path), disabled: s.state === 'uninitialized' },
                          s.state === 'uninitialized'
                            ? { label: 'Initialize (download)', onClick: () => actions.updateSubmodules([s.path], true) }
                            : { label: 'Update to recorded commit', onClick: () => actions.updateSubmodules([s.path], false), disabled: s.state === 'ok' },
                          { separator: true },
                          { label: 'Show in folder', onClick: () => api.showInFolder(`${repo.path}/${s.path}`) },
                          { label: 'Copy path', onClick: () => actions.copy(s.path) },
                          { label: 'Copy URL', onClick: () => actions.copy(s.url), disabled: !s.url }
                        ])
                      }
                    >
                      <span className="sb-icon">
                        <Box size={13} />
                      </span>
                      <span className="sb-name">
                        {s.path.split('/').pop()}
                        {s.path.includes('/') && <span className="wt-dir"> {s.path.split('/').slice(0, -1).join('/')}</span>}
                      </span>
                      {badge && (
                        <span className={`ab ${badge.cls}`} title={badge.tip}>
                          {badge.text}
                        </span>
                      )}
                    </div>
                  )
                })}
                <div className="sb-hint">Double-click to open a submodule in its own tab.</div>
              </>
            )}
            {nav === 'tags' && (
              <>
                <PanelHead title="Tags" />
                {data.tags.length === 0 && <div className="sb-empty">No tags</div>}
          {data.tags.filter((t) => match(t.name)).map((t) => (
            <div
              key={t.name}
              className="sb-item"
              onClick={() => goto(t.hash)}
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
              <span className="sb-icon"><Tag size={13} /></span>
              <span className="sb-name">{t.name}</span>
            </div>
          ))}

              </>
            )}
            {nav === 'stashes' && (
              <>
                <PanelHead title="Stashes" />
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
              <span className="sb-icon"><Archive size={13} /></span>
              <span className="sb-name">{s.message}</span>
            </div>
          ))}

              </>
            )}
          </div>
        </div>
      )}

      <div className={`sb-art ${nav === 'changes' ? 'tall' : ''}`} aria-hidden="true">
        <svg className="sb-waves" viewBox="0 0 240 70" preserveAspectRatio="none">
          <path className="wave1" d="M0 30 C40 10 80 50 120 30 C160 10 200 50 240 28 V70 H0 Z" />
          <path className="wave2" d="M0 46 C40 30 80 62 120 46 C160 30 200 62 240 44 V70 H0 Z" />
        </svg>
        <span className="sb-spark s1" />
        <span className="sb-spark s2" />
        <SquidMark className="sb-squid" calm />
      </div>
    </aside>
  )
}
