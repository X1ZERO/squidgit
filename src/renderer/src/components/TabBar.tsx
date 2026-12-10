import { useState } from 'react'
import type { Tab } from '../App'
import { api } from '../lib/repo'
import { useUi } from '../lib/ui'
import { addToWorkspace } from './Home'
import { SquidMark } from './Logo'

interface Props {
  tabs: Tab[]
  active: number
  onActivate: (i: number) => void
  onClose: (i: number) => void
  onNew: () => void
  onReorder: (from: number, to: number) => void
  onCloseOthers: (i: number) => void
}

export function TabBar(p: Props) {
  const ui = useUi()
  const [drag, setDrag] = useState<number | null>(null)
  return (
    <div className="tabbar">
      {p.tabs.map((t, i) => (
        <div
          key={t.id}
          className={`tab ${i === p.active ? 'active' : ''}`}
          title={t.repo?.path ?? 'Home'}
          draggable
          onDragStart={() => setDrag(i)}
          onDragOver={(e) => e.preventDefault()}
          onDrop={() => {
            if (drag !== null && drag !== i) p.onReorder(drag, i)
            setDrag(null)
          }}
          onMouseDown={(e) => {
            if (e.button === 1) {
              e.preventDefault()
              p.onClose(i)
            } else if (e.button === 0) p.onActivate(i)
          }}
          onContextMenu={(e) =>
            ui.menu(e, [
              { label: 'Close tab', onClick: () => p.onClose(i) },
              { label: 'Close other tabs', onClick: () => p.onCloseOthers(i), disabled: p.tabs.length < 2 },
              ...(t.repo
                ? [
                    { separator: true },
                    { label: 'Add to workspace…', onClick: () => addToWorkspace(ui, [t.repo!.path]) },
                    { label: 'Show in folder', onClick: () => api.showInFolder(t.repo!.path) },
                    { label: 'Copy path', onClick: () => navigator.clipboard.writeText(t.repo!.path) }
                  ]
                : [])
            ])
          }
        >
          {t.repo ? (
            <>
              {t.repo.wslDistro && (
                <span className="wsl-badge" title={`WSL: ${t.repo.wslDistro}`}>
                  🐧
                </span>
              )}
              <span className="tab-name">{t.repo.name}</span>
            </>
          ) : (
            <>
              <SquidMark className="tab-mark" />
              <span className="tab-name muted">Home</span>
            </>
          )}
          <button
            className="tab-x"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              p.onClose(i)
            }}
          >
            ×
          </button>
        </div>
      ))}
      <button className="tab-new" title="New tab (Ctrl/Cmd+T)" onClick={p.onNew}>
        +
      </button>
      <div className="tab-fill" />
    </div>
  )
}
