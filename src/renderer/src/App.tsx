import { useCallback, useEffect, useRef, useState } from 'react'
import type { RepoInfo } from '@shared/types'
import { Home } from './components/Home'
import { RepoView } from './components/RepoView'
import { TitleBar } from './components/TitleBar'
import { Settings } from './components/Settings'
import { api } from './lib/repo'
import { errorText, useUi } from './lib/ui'
import type { ThemePref } from '@shared/types'
import { applyPalette, applyTheme, useTheme } from './lib/theme'

export interface Tab {
  id: number
  repo: RepoInfo | null // null = home / new tab
}

let nextId = 1
const newTab = (repo: RepoInfo | null = null): Tab => ({ id: nextId++, repo })

export function App() {
  const ui = useUi()
  const [tabs, setTabs] = useState<Tab[]>([])
  const [active, setActive] = useState(0)
  const [ready, setReady] = useState(false)

  const theme = useTheme()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [zoom, setZoom] = useState<number | null>(null)
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined
    const off = window.onZoom?.((p) => {
      setZoom(p)
      clearTimeout(t)
      t = setTimeout(() => setZoom(null), 1400)
    })
    return () => {
      off?.()
      clearTimeout(t)
    }
  }, [])

  useEffect(() => {
    api.prefs().then((p) => {
      applyTheme(p.theme)
      applyPalette(p.palette)
    })
    const open = () => setSettingsOpen(true)
    window.addEventListener('squidgit:open-settings', open)
    return () => window.removeEventListener('squidgit:open-settings', open)
  }, [])

  const setTheme = async (t: ThemePref) => {
    applyTheme(t)
    const next = await api.setPrefs({ theme: t })
    applyTheme(next.theme)
  }
  const tabsRef = useRef(tabs)
  tabsRef.current = tabs

  // restore tabs from the last session
  useEffect(() => {
    ;(async () => {
      const saved = await api.savedTabs()
      const restored = await Promise.all(
        saved.paths.map((p) => (p ? api.openRepo(p).then(newTab, () => null) : Promise.resolve(newTab())))
      )
      const list = restored.filter((t): t is Tab => t !== null)
      setTabs(list.length ? list : [newTab()])
      setActive(Math.min(Math.max(0, saved.active), Math.max(0, list.length - 1)))
      setReady(true)
    })()
  }, [])

  useEffect(() => {
    if (ready) api.saveTabs({ paths: tabs.map((t) => t.repo?.path ?? null), active })
  }, [tabs, active, ready])

  useEffect(() => {
    if (!tabs[active]?.repo) document.title = 'Squidgit'
  }, [tabs, active])

  const activeRef = useRef(active)
  activeRef.current = active

  /**
   * Open repos. A repo that is already open just gets focused. The first repo
   * replaces the current tab when that tab is a Home tab (unless newTab), the
   * rest are added as new tabs.
   */
  const openMany = useCallback(
    async (paths: string[], opts: { newTab?: boolean; background?: boolean } = {}) => {
      const infos: RepoInfo[] = []
      for (const r of await Promise.allSettled(paths.map((p) => api.openRepo(p)))) {
        if (r.status === 'fulfilled') infos.push(r.value)
        else ui.toast(errorText(r.reason), 'error')
      }
      if (!infos.length) return
      const cur = tabsRef.current
      const a = activeRef.current
      const next = [...cur]
      let focus = -1
      let reuseHome = !opts.newTab && !!next[a] && !next[a].repo
      for (const info of infos) {
        const existing = next.findIndex((t) => t.repo?.path === info.path)
        if (existing >= 0) {
          if (focus < 0) focus = existing
          continue
        }
        if (reuseHome) {
          next[a] = { ...next[a], repo: info }
          reuseHome = false
          if (focus < 0) focus = a
        } else {
          next.push(newTab(info))
          if (focus < 0) focus = next.length - 1
        }
      }
      tabsRef.current = next
      setTabs(next)
      if (!opts.background && focus >= 0) setActive(focus)
    },
    [ui]
  )
  const open = useCallback(
    (path: string, opts: { newTab?: boolean; background?: boolean } = {}) => openMany([path], opts),
    [openMany]
  )

  const closeTab = useCallback((i: number) => {
    const cur = tabsRef.current
    const next = cur.filter((_, k) => k !== i)
    if (!next.length) next.push(newTab())
    const a = activeRef.current
    tabsRef.current = next
    setTabs(next)
    setActive(Math.max(0, Math.min(a > i ? a - 1 : a, next.length - 1)))
  }, [])

  const addHomeTab = useCallback(() => {
    const next = [...tabsRef.current, newTab()]
    tabsRef.current = next
    setTabs(next)
    setActive(next.length - 1)
  }, [])

  // tab shortcuts: Cmd/Ctrl+T, Cmd/Ctrl+W, Ctrl+Tab, Cmd/Ctrl+1..9
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (document.querySelector('.overlay')) return
      if (mod && e.key.toLowerCase() === 't') {
        e.preventDefault()
        addHomeTab()
      } else if (mod && e.key.toLowerCase() === 'w') {
        e.preventDefault()
        closeTab(activeRef.current)
      } else if (e.ctrlKey && e.key === 'Tab') {
        e.preventDefault()
        const n = tabsRef.current.length
        setActive((a) => (a + (e.shiftKey ? n - 1 : 1)) % n)
      } else if (mod && /^[1-9]$/.test(e.key)) {
        e.preventDefault()
        const n = tabsRef.current.length
        setActive(e.key === '9' ? n - 1 : Math.min(Number(e.key) - 1, n - 1))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [addHomeTab, closeTab])

  if (!ready) return null

  return (
    <div className="app">
      {zoom !== null && <div className="zoom-badge" role="status">{zoom}%</div>}
      <TitleBar
        tabs={tabs}
        active={active}
        theme={theme}
        onSettings={() => setSettingsOpen(true)}
        onTheme={setTheme}
        onActivate={setActive}
        onClose={closeTab}
        onNew={addHomeTab}
        onReorder={(from, to) => {
          const next = [...tabsRef.current]
          const [t] = next.splice(from, 1)
          next.splice(to, 0, t)
          setTabs(next)
          setActive(to)
        }}
        onCloseOthers={(i) => {
          setTabs([tabsRef.current[i]])
          setActive(0)
        }}
      />
      {settingsOpen && (
        <Settings
          onClose={() => {
            setSettingsOpen(false)
            window.dispatchEvent(new Event('squidgit:refresh'))
          }}
        />
      )}
      <div className="app-body">
        {tabs.map((t, i) =>
          t.repo ? (
            <RepoView
              key={t.id}
              repo={t.repo}
              active={i === active}
              onOpenRepo={(p) => open(p, { newTab: true })}
              onClose={() => setTabs((cur) => cur.map((x) => (x.id === t.id ? { ...x, repo: null } : x)))}
            />
          ) : (
            i === active && (
              <Home
                key={t.id}
                onOpen={(p, o) => open(p, o)}
                onOpenMany={(ps) => openMany(ps)}
                openPaths={tabs.flatMap((x) => (x.repo ? [x.repo.path] : []))}
              />
            )
          )
        )}
      </div>
    </div>
  )
}
