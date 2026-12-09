import { useEffect, useState } from 'react'
import type { RepoInfo } from '@shared/types'
import { Welcome } from './components/Welcome'
import { RepoView } from './components/RepoView'
import { api } from './lib/repo'
import { errorText, useUi } from './lib/ui'

const LAST_KEY = 'squidgit:lastRepo'

export function App() {
  const ui = useUi()
  const [repo, setRepo] = useState<RepoInfo | null>(null)
  const [ready, setReady] = useState(false)

  // reopen the last repository on start
  useEffect(() => {
    const last = localStorage.getItem(LAST_KEY)
    if (!last) return setReady(true)
    api
      .openRepo(last)
      .then(setRepo)
      .catch(() => localStorage.removeItem(LAST_KEY))
      .finally(() => setReady(true))
  }, [])

  const open = async (path: string) => {
    try {
      const info = await api.openRepo(path)
      localStorage.setItem(LAST_KEY, info.path)
      setRepo(info)
    } catch (e) {
      ui.toast(errorText(e), 'error')
    }
  }

  if (!ready) return null
  if (!repo)
    return (
      <Welcome
        onOpen={open}
        onOpened={(info) => {
          localStorage.setItem(LAST_KEY, info.path)
          setRepo(info)
        }}
      />
    )
  return (
    <RepoView
      key={repo.path}
      repo={repo}
      onOpenRepo={open}
      onClose={() => {
        localStorage.removeItem(LAST_KEY)
        setRepo(null)
      }}
    />
  )
}
