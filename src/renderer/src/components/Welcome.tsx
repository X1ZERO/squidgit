import { useEffect, useState } from 'react'
import type { RepoInfo } from '@shared/types'
import { api } from '../lib/repo'
import { errorText, useUi } from '../lib/ui'
import { Settings } from './Settings'
import { CloneDialog } from './CloneDialog'

export function Welcome({ onOpen, onOpened }: { onOpen: (path: string) => void; onOpened: (r: RepoInfo) => void }) {
  const ui = useUi()
  const [recent, setRecent] = useState<RepoInfo[]>([])
  const [cloning, setCloning] = useState(false)
  const [settings, setSettings] = useState(false)

  const load = () => api.recentRepos().then(setRecent)
  useEffect(() => {
    load()
  }, [])

  const openFolder = async () => {
    const dir = await api.pickFolder()
    if (dir) onOpen(dir)
  }

  const init = async () => {
    const dir = await api.pickFolder()
    if (!dir) return
    try {
      onOpened(await api.initRepo(dir))
    } catch (e) {
      ui.toast(errorText(e), 'error')
    }
  }

  return (
    <div className="welcome">
      <div className="welcome-card">
        <div className="logo">
          <span className="logo-mark">◉</span> Squidgit
        </div>
        <p className="muted">A small, free Git client.</p>
        <div className="welcome-actions">
          <button className="primary" onClick={openFolder}>
            Open repository
          </button>
          <button onClick={() => setCloning(true)}>Clone</button>
          <button onClick={init}>Init new</button>
          <button onClick={() => setSettings(true)}>Settings</button>
        </div>
        {recent.length > 0 && (
          <>
            <h4>Recent</h4>
            <ul className="recent">
              {recent.map((r) => (
                <li
                  key={r.path}
                  onClick={() => onOpen(r.path)}
                  onContextMenu={(e) =>
                    ui.menu(e, [
                      { label: 'Open', onClick: () => onOpen(r.path) },
                      { label: 'Show in folder', onClick: () => api.showInFolder(r.path) },
                      { separator: true },
                      { label: 'Remove from list', onClick: () => api.forgetRepo(r.path).then(load) }
                    ])
                  }
                >
                  <b>{r.name}</b>
                  <span className="muted">{r.path}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      {settings && <Settings onClose={() => setSettings(false)} />}
      {cloning && <CloneDialog onClose={() => setCloning(false)} onCloned={onOpened} />}
    </div>
  )
}
