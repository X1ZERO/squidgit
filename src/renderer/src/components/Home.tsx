import { useCallback, useEffect, useState } from 'react'
import type { RepoInfo, RepoSummary, Workspace } from '@shared/types'
import { api, relativeTime } from '../lib/repo'
import { errorText, useUi } from '../lib/ui'
import { Settings } from './Settings'
import { CloneDialog } from './CloneDialog'

type Ui = ReturnType<typeof useUi>

/** Ask which workspace to add repos to (or create one). Returns true when saved. */
export async function addToWorkspace(ui: Ui, paths: string[]): Promise<boolean> {
  const list = await api.workspaces()
  const v = await ui.ask({
    title: paths.length === 1 ? 'Add to workspace' : `Add ${paths.length} repos to workspace`,
    fields: [
      {
        name: 'ws',
        label: 'Workspace',
        type: 'select',
        value: list[0]?.id ?? '__new',
        options: [...list.map((w) => ({ value: w.id, label: w.name })), { value: '__new', label: '+ New workspace…' }]
      },
      { name: 'name', label: 'Name for a new workspace', placeholder: 'Client X' }
    ],
    okLabel: 'Add'
  })
  if (!v) return false
  const ws = list.find((w) => w.id === v.ws)
  if (ws) await api.saveWorkspace({ ...ws, repos: [...ws.repos, ...paths] })
  else await api.saveWorkspace({ name: String(v.name) || 'Workspace', repos: paths })
  ui.toast('Added to workspace')
  window.dispatchEvent(new Event('squidgit:workspaces'))
  return true
}

/** Run async jobs with limited parallelism (WSL and network calls are slow). */
async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>) {
  let i = 0
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) await fn(items[i++])
    })
  )
}

interface Props {
  onOpen: (path: string, opts?: { newTab?: boolean }) => void
  onOpenMany: (paths: string[]) => void
  openPaths: string[]
}

export function Home({ onOpen, onOpenMany, openPaths }: Props) {
  const ui = useUi()
  const [recent, setRecent] = useState<RepoInfo[]>([])
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [settings, setSettings] = useState(false)
  const [cloning, setCloning] = useState(false)
  const [distros, setDistros] = useState<string[]>([])

  const load = useCallback(() => {
    api.recentRepos().then(setRecent)
    api.workspaces().then(setWorkspaces)
  }, [])
  useEffect(() => {
    load()
    api.wslDistros().then(setDistros)
    window.addEventListener('squidgit:workspaces', load)
    return () => window.removeEventListener('squidgit:workspaces', load)
  }, [load])

  const openFolder = async () => {
    const dir = await api.pickFolder()
    if (dir) onOpen(dir)
  }

  const openWsl = async () => {
    let distro = distros[0]
    if (distros.length > 1) {
      const v = await ui.ask({
        title: 'Open a repo inside WSL',
        fields: [{ name: 'd', label: 'Distro', type: 'select', value: distros[0], options: distros.map((d) => ({ value: d, label: d })) }],
        okLabel: 'Choose folder…'
      })
      if (!v) return
      distro = String(v.d)
    }
    let home: string | undefined
    try {
      home = await api.wslHome(distro)
    } catch (e) {
      ui.toast(errorText(e), 'error')
    }
    const dir = await api.pickFolder(home)
    if (dir) onOpen(dir)
  }

  const init = async () => {
    const dir = await api.pickFolder()
    if (!dir) return
    try {
      onOpen((await api.initRepo(dir)).path)
    } catch (e) {
      ui.toast(errorText(e), 'error')
    }
  }

  const newWorkspace = async () => {
    const v = await ui.ask({ title: 'New workspace', fields: [{ name: 'n', label: 'Name', placeholder: 'Client X' }], okLabel: 'Create' })
    if (!v || !String(v.n).trim()) return
    await api.saveWorkspace({ name: String(v.n), repos: [] })
    load()
  }

  return (
    <div className="home">
      <div className="home-inner">
        <div className="home-head">
          <div className="logo">
            <span className="logo-mark">◉</span> Squidgit
          </div>
          <div className="welcome-actions">
            <button className="primary" onClick={openFolder}>
              Open repository
            </button>
            {distros.length > 0 && (
              <button onClick={openWsl} title={distros.join(', ')}>
                🐧 Open WSL repo
              </button>
            )}
            <button onClick={() => setCloning(true)}>Clone</button>
            <button onClick={init}>Init new</button>
            <button onClick={() => setSettings(true)}>Settings</button>
          </div>
        </div>

        <div className="home-cols">
          <section className="home-ws">
            <div className="home-sec-head">
              <h4>Workspaces</h4>
              <button className="small" onClick={newWorkspace}>
                + New workspace
              </button>
            </div>
            {workspaces.length === 0 && (
              <div className="empty-card muted">
                Group the repos you work on together, for example every repo of one client. Then you can open them all as
                tabs, fetch them all, and see their status in one place. Right-click a recent repo → <b>Add to workspace</b>.
              </div>
            )}
            {workspaces.map((w) => (
              <WorkspaceCard key={w.id + w.repos.join()} ws={w} openPaths={openPaths} onOpen={onOpen} onOpenMany={onOpenMany} onChanged={load} recent={recent} />
            ))}
          </section>

          <section className="home-recent">
            <div className="home-sec-head">
              <h4>Recent</h4>
            </div>
            {recent.length === 0 && <div className="muted small">Nothing yet.</div>}
            <ul className="recent">
              {recent.map((r) => (
                <li
                  key={r.path}
                  onClick={() => onOpen(r.path)}
                  onContextMenu={(e) =>
                    ui.menu(e, [
                      { label: 'Open', onClick: () => onOpen(r.path) },
                      { label: 'Open in new tab', onClick: () => onOpen(r.path, { newTab: true }) },
                      { label: 'Add to workspace…', onClick: () => addToWorkspace(ui, [r.path]).then(load) },
                      { label: 'Show in folder', onClick: () => api.showInFolder(r.path) },
                      { separator: true },
                      { label: 'Remove from list', onClick: () => api.forgetRepo(r.path).then(load) }
                    ])
                  }
                >
                  <b>
                    {r.wslDistro && <span className="wsl-badge">🐧 {r.wslDistro}</span>} {r.name}
                    {openPaths.includes(r.path) && <span className="open-dot" title="open in a tab" />}
                  </b>
                  <span className="muted">{r.path}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
      {settings && <Settings onClose={() => setSettings(false)} />}
      {cloning && (
        <CloneDialog
          onClose={() => setCloning(false)}
          onCloned={(info) => {
            setCloning(false)
            onOpen(info.path)
          }}
        />
      )}
    </div>
  )
}

function WorkspaceCard(props: {
  ws: Workspace
  recent: RepoInfo[]
  openPaths: string[]
  onOpen: (p: string, o?: { newTab?: boolean }) => void
  onOpenMany: (paths: string[]) => void
  onChanged: () => void
}) {
  const { ws } = props
  const ui = useUi()
  const [rows, setRows] = useState<Record<string, RepoSummary | undefined>>({})
  const [progress, setProgress] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setRows({})
    await pool(ws.repos, 4, async (p) => {
      const s = await api.repoSummary(p)
      setRows((r) => ({ ...r, [p]: s }))
    })
  }, [ws.repos])

  useEffect(() => {
    refresh()
  }, [refresh])

  const fetchAll = async () => {
    let done = 0
    const failed: string[] = []
    setProgress(`Fetching 0/${ws.repos.length}…`)
    await pool(ws.repos, 3, async (p) => {
      try {
        await api.fetch(p, null, true)
      } catch (e) {
        failed.push(`${p.split(/[\\/]/).pop()}: ${errorText(e).split('\n')[0]}`)
      }
      setProgress(`Fetching ${++done}/${ws.repos.length}…`)
    })
    setProgress(null)
    if (failed.length) ui.toast(`Fetch failed for:\n${failed.join('\n')}`, 'error')
    else ui.toast(`Fetched ${ws.repos.length} repos`)
    refresh()
  }

  const addRepos = async () => {
    const candidates = props.recent.filter((r) => !ws.repos.includes(r.path))
    const v = await ui.ask({
      title: `Add repo to ${ws.name}`,
      fields: [
        {
          name: 'p',
          label: 'Repository',
          type: 'select',
          value: candidates[0]?.path ?? '__browse',
          options: [...candidates.map((r) => ({ value: r.path, label: `${r.name} — ${r.path}` })), { value: '__browse', label: 'Browse for a folder…' }]
        }
      ],
      okLabel: 'Add'
    })
    if (!v) return
    let path = String(v.p)
    if (path === '__browse') {
      const dir = await api.pickFolder()
      if (!dir) return
      try {
        path = (await api.openRepo(dir)).path
      } catch (e) {
        return ui.toast(errorText(e), 'error')
      }
    }
    await api.saveWorkspace({ ...ws, repos: [...ws.repos, path] })
    props.onChanged()
  }

  const total = Object.values(rows).reduce(
    (acc, r) => ({
      changes: acc.changes + (r?.changes ? 1 : 0),
      behind: acc.behind + (r?.behind ? 1 : 0),
      ahead: acc.ahead + (r?.ahead ? 1 : 0)
    }),
    { changes: 0, behind: 0, ahead: 0 }
  )

  return (
    <div className="ws-card">
      <div className="ws-head">
        <b className="ws-name">{ws.name}</b>
        <span className="muted small">
          {ws.repos.length} repo{ws.repos.length === 1 ? '' : 's'}
          {total.changes > 0 && ` · ${total.changes} with changes`}
          {total.behind > 0 && ` · ${total.behind} behind`}
          {total.ahead > 0 && ` · ${total.ahead} to push`}
        </span>
        <span style={{ flex: 1 }} />
        {progress && <span className="busy">{progress}</span>}
        <button className="small primary" disabled={!ws.repos.length} onClick={() => props.onOpenMany(ws.repos)}>
          Open all
        </button>
        <button className="small" disabled={!ws.repos.length || !!progress} onClick={fetchAll}>
          Fetch all
        </button>
        <button className="small ghost" title="Refresh status" onClick={refresh}>
          ↻
        </button>
        <button
          className="small ghost"
          onClick={(e) =>
            ui.menu(e, [
              { label: 'Add repository…', onClick: addRepos },
              {
                label: 'Rename…',
                onClick: async () => {
                  const v = await ui.ask({ title: 'Rename workspace', fields: [{ name: 'n', label: 'Name', value: ws.name }] })
                  if (v) await api.saveWorkspace({ ...ws, name: String(v.n) }).then(props.onChanged)
                }
              },
              { separator: true },
              {
                label: 'Delete workspace',
                danger: true,
                onClick: async () => {
                  if (await ui.confirm(`Delete workspace ${ws.name}?`, 'The repositories themselves are not touched.', 'Delete', true))
                    await api.deleteWorkspace(ws.id).then(props.onChanged)
                }
              }
            ])
          }
        >
          ⋯
        </button>
      </div>
      {ws.repos.length === 0 && (
        <div className="muted small ws-empty">
          Empty. <a onClick={addRepos}>Add a repository</a>
        </div>
      )}
      <table className="ws-table">
        <tbody>
          {ws.repos.map((p) => {
            const r = rows[p]
            const name = r?.name ?? p.split(/[\\/]/).pop()
            return (
              <tr
                key={p}
                onClick={() => props.onOpen(p)}
                onContextMenu={(e) =>
                  ui.menu(e, [
                    { label: 'Open', onClick: () => props.onOpen(p) },
                    { label: 'Open in new tab', onClick: () => props.onOpen(p, { newTab: true }) },
                    { label: 'Fetch', onClick: () => api.fetch(p, null, true).then(refresh, (e) => ui.toast(errorText(e), 'error')) },
                    { label: 'Show in folder', onClick: () => api.showInFolder(p) },
                    { separator: true },
                    {
                      label: 'Remove from workspace',
                      onClick: () => api.saveWorkspace({ ...ws, repos: ws.repos.filter((x) => x !== p) }).then(props.onChanged)
                    }
                  ])
                }
              >
                <td className="ws-repo" title={p}>
                  {r?.wslDistro && <span className="wsl-badge">🐧</span>} <b>{name}</b>
                  {props.openPaths.includes(p) && <span className="open-dot" title="open in a tab" />}
                </td>
                <td className="ws-branch">
                  {r ? (r.error ? <span className="error-text small" title={r.error}>unavailable</span> : <code>{r.branch ?? `detached ${r.head?.slice(0, 7) ?? ''}`}</code>) : <span className="muted small">…</span>}
                </td>
                <td className="ws-sync">
                  {r?.ahead ? <span className="ab up">↑{r.ahead}</span> : null}
                  {r?.behind ? <span className="ab down">↓{r.behind}</span> : null}
                  {r && !r.error && !r.upstream && r.branch && <span className="muted small">no upstream</span>}
                </td>
                <td className="ws-state">
                  {r?.operation && <span className="badge warn">{r.operation}</span>}
                  {r?.conflicts ? <span className="badge danger">{r.conflicts} conflicts</span> : null}
                  {r?.changes ? <span className="badge">{r.changes} changed</span> : null}
                  {r?.stashes ? <span className="badge">{r.stashes} stash</span> : null}
                  {r && !r.error && !r.changes && !r.operation && <span className="muted small">clean</span>}
                </td>
                <td className="ws-last muted small" title={r?.lastCommit?.subject}>
                  {r?.lastCommit ? relativeTime(r.lastCommit.date) : ''}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
