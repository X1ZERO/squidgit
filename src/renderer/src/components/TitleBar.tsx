import { useState } from 'react'
import { Home as HomeIcon, Moon, Plus, Settings as Gear, Sun, X } from 'lucide-react'
import type { ThemePref } from '@shared/types'
import { THEMES, currentThemePref, type ThemeName } from '../lib/theme'
import type { Tab } from '../App'
import { api } from '../lib/repo'
import { useUi } from '../lib/ui'
import { addToWorkspace } from './Home'
import { SquidMark } from './Logo'
import { UpdatePill } from './Update'
import { GlobalSearch } from './GlobalSearch'

interface Props {
  tabs: Tab[]
  active: number
  theme: ThemeName
  onActivate: (i: number) => void
  onClose: (i: number) => void
  onNew: () => void
  onReorder: (from: number, to: number) => void
  onCloseOthers: (i: number) => void
  onSettings: () => void
  onTheme: (t: ThemePref) => void
}

/** Top bar: logo, repo tabs, global search, settings and the light/dark switch. */
export function TitleBar(p: Props) {
  const ui = useUi()
  const [drag, setDrag] = useState<number | null>(null)
  const activeRepo = p.tabs[p.active]?.repo ?? null
  return (
    <div className="titlebar">
      <div className="tb-brand">
        <SquidMark className="tb-brand-mark" />
        <span className="tb-brand-name">Squidgit</span>
      </div>
      <div className="tabs" role="tablist">
        {p.tabs.map((t, i) => (
          <div
            key={t.id}
            role="tab"
            aria-selected={i === p.active}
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
                <HomeIcon size={15} aria-hidden="true" />
                <span className="tab-name">Home</span>
              </>
            )}
            {p.tabs.length > 1 || t.repo ? (
              <button
                className="tab-x"
                aria-label="Close tab"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation()
                  p.onClose(i)
                }}
              >
                <X size={13} />
              </button>
            ) : null}
          </div>
        ))}
        <button className="tab-new" title="New tab (Ctrl/Cmd+T)" aria-label="New tab" onClick={p.onNew}>
          <Plus size={16} />
        </button>
      </div>
      <div className="tb-drag" />
      <UpdatePill />
      <GlobalSearch repo={activeRepo?.path ?? null} />
      <button className="tb-icon" title="Settings" aria-label="Settings" onClick={p.onSettings}>
        <Gear size={17} />
      </button>
      <button
        className="tb-icon"
        title={`Theme: ${THEMES.find((t) => t.id === p.theme)?.label} (click to choose)`}
        aria-label="Choose theme"
        onClick={(e) => {
          const cur = currentThemePref()
          ui.menu(e, [
            ...THEMES.map((t) => ({ label: `${cur === t.id ? '✓ ' : '\u2003 '}${t.label}`, onClick: () => p.onTheme(t.id) })),
            { separator: true },
            { label: `${cur === 'system' ? '✓ ' : '\u2003 '}Match my system`, onClick: () => p.onTheme('system') }
          ])
        }}
      >
        {p.theme === 'light' ? <Sun size={17} /> : <Moon size={17} className={p.theme === 'dark' ? 'moon-pastel' : ''} />}
      </button>
    </div>
  )
}
