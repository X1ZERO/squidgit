import { useEffect, useMemo, useState } from 'react'
import type { Account, Prefs, RepoInfo } from '@shared/types'
import { parseRemoteUrl } from '@shared/remoteUrl'
import { api } from '../lib/repo'
import { errorText, useEscapeToClose, useUi } from '../lib/ui'

/** Clone a repo into a folder that is created for it, optionally with a chosen account. */
export function CloneDialog({ onClose, onCloned }: { onClose: () => void; onCloned: (r: RepoInfo) => void }) {
  const ui = useUi()
  const [url, setUrl] = useState('')
  const [prefs, setPrefs] = useState<Prefs | null>(null)
  const [accounts, setAccounts] = useState<Account[]>([])
  const [parent, setParent] = useState('')
  const [byOwner, setByOwner] = useState(false)
  const [withSubs, setWithSubs] = useState(true)
  const [name, setName] = useState('')
  const [nameTouched, setNameTouched] = useState(false)
  const [accountId, setAccountId] = useState('')
  const [target, setTarget] = useState('')
  const [busy, setBusy] = useState(false)
  const [distros, setDistros] = useState<string[]>([])
  const [location, setLocation] = useState('windows')

  useEffect(() => {
    api.prefs().then((p) => {
      setPrefs(p)
      setParent(p.cloneDir)
      setByOwner(p.cloneByOwner)
    })
    api.accounts().then(setAccounts)
    api.wslDistros().then(setDistros)
  }, [])

  const chooseLocation = async (loc: string) => {
    setLocation(loc)
    if (loc === 'windows') setParent(prefs?.cloneDir ?? '')
    else {
      try {
        setParent(await api.joinPath(await api.wslHome(loc), 'Projects'))
      } catch (e) {
        ui.toast(errorText(e), 'error')
      }
    }
  }

  const parsed = useMemo(() => parseRemoteUrl(url), [url])
  const hostAccounts = accounts.filter((a) => a.host === parsed?.host)

  // suggest folder name and account from the URL
  useEffect(() => {
    if (!nameTouched) setName(parsed ? (parsed.path.split('/').pop() ?? '') : '')
    if (hostAccounts.length && !hostAccounts.some((a) => a.id === accountId)) setAccountId(hostAccounts[0].id)
    if (!hostAccounts.length) setAccountId('')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, accounts])

  // full destination path
  useEffect(() => {
    const parts = [parent]
    if (byOwner && parsed) {
      const segs = parsed.path.split('/')
      parts.push(parsed.host, ...segs.slice(0, -1))
    }
    parts.push(name || 'repo')
    api.joinPath(...parts).then(setTarget)
  }, [parent, byOwner, parsed, name])

  const clone = async () => {
    if (!url.trim()) return ui.toast('Enter a repository URL', 'error')
    setBusy(true)
    try {
      if (prefs && location === 'windows' && (parent !== prefs.cloneDir || byOwner !== prefs.cloneByOwner))
        await api.setPrefs({ cloneDir: parent, cloneByOwner: byOwner })
      onCloned(await api.cloneRepo(url.trim(), target, accountId || null, withSubs))
    } catch (e) {
      ui.toast(errorText(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  const overlay = useEscapeToClose(onClose, !busy)

  return (
    <div className="overlay" ref={overlay} onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <form
        className="dialog wide"
        onSubmit={(e) => {
          e.preventDefault()
          clone()
        }}
      >
        <h3>Clone repository</h3>
        <label className="field">
          <span>Repository URL</span>
          <input autoFocus placeholder="git@github.com:owner/repo.git or https://…" value={url} onChange={(e) => setUrl(e.target.value)} spellCheck={false} />
        </label>
        <label className="field">
          <span>Account</span>
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            {hostAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
                {a.username ? ` (${a.username})` : ''}
              </option>
            ))}
            <option value="">System git credentials</option>
          </select>
        </label>
        {distros.length > 0 && (
          <label className="field">
            <span>Location</span>
            <select value={location} onChange={(e) => chooseLocation(e.target.value)}>
              <option value="windows">Windows</option>
              {distros.map((d) => (
                <option key={d} value={d}>
                  🐧 WSL: {d}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="field">
          <span>Put it in</span>
          <div className="inline">
            <input value={parent} onChange={(e) => setParent(e.target.value)} spellCheck={false} />
            <button
              type="button"
              onClick={async () => {
                const d = await api.pickFolder(parent)
                if (d) setParent(d)
              }}
            >
              Browse…
            </button>
          </div>
        </label>
        <div className="row-fields">
          <label className="field">
            <span>Folder name</span>
            <input
              value={name}
              onChange={(e) => {
                setName(e.target.value)
                setNameTouched(true)
              }}
              spellCheck={false}
            />
          </label>
        </div>
        <label className="check">
          <input type="checkbox" checked={byOwner} onChange={(e) => setByOwner(e.target.checked)} /> Organize by host and owner
        </label>
        <label className="check" title="Also download sub repos (git submodules) the project uses">
          <input type="checkbox" checked={withSubs} onChange={(e) => setWithSubs(e.target.checked)} /> Include submodules
        </label>
        <div className="clone-target">
          <span className="muted small">Will create</span>
          <code>{target}</code>
        </div>
        <div className="dialog-buttons">
          <button type="button" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={busy || !url.trim()}>
            {busy ? 'Cloning…' : 'Clone'}
          </button>
        </div>
      </form>
    </div>
  )
}
