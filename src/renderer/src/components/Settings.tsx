import { useEffect, useState } from 'react'
import type { Account, ProviderKind } from '@shared/types'
import { api } from '../lib/repo'
import { errorText, useUi } from '../lib/ui'

export function Settings({ onClose }: { onClose: () => void }) {
  const ui = useUi()
  const [accounts, setAccounts] = useState<Account[]>([])
  const [host, setHost] = useState('github.com')
  const [kind, setKind] = useState<ProviderKind>('github')
  const [token, setToken] = useState('')

  const load = () => api.accounts().then(setAccounts)
  useEffect(() => {
    load()
  }, [])

  const save = async () => {
    if (!host.trim() || !token.trim()) return ui.toast('Host and token are required', 'error')
    try {
      await api.saveAccount(host, kind, token)
      setToken('')
      ui.toast(`Saved token for ${host}`)
      load()
    } catch (e) {
      ui.toast(errorText(e), 'error')
    }
  }

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog wide">
        <h3>Accounts</h3>
        <p className="muted small">
          Tokens are encrypted with your OS keychain and used only for pull/merge requests. Push and pull keep using your
          normal git credentials (SSH keys or the system credential manager).
        </p>
        {accounts.length === 0 && <p className="muted">No accounts yet.</p>}
        <ul className="accounts">
          {accounts.map((a) => (
            <li key={a.host}>
              <span className={`badge ${a.kind}`}>{a.kind === 'github' ? 'GitHub' : 'GitLab'}</span>
              <b>{a.host}</b>
              <button className="small danger" onClick={() => api.removeAccount(a.host).then(load)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
        <h4>Add / replace</h4>
        <div className="row-fields">
          <label className="field">
            <span>Type</span>
            <select
              value={kind}
              onChange={(e) => {
                const k = e.target.value as ProviderKind
                setKind(k)
                if (k === 'github' && host === 'gitlab.com') setHost('github.com')
                if (k === 'gitlab' && host === 'github.com') setHost('gitlab.com')
              }}
            >
              <option value="github">GitHub</option>
              <option value="gitlab">GitLab (cloud or self-hosted)</option>
            </select>
          </label>
          <label className="field">
            <span>Host</span>
            <input value={host} onChange={(e) => setHost(e.target.value)} spellCheck={false} />
          </label>
        </div>
        <label className="field">
          <span>
            Personal access token{' '}
            <span className="muted small">
              {kind === 'github' ? '(scope: repo, or fine-grained with Pull requests: write)' : '(scope: api)'}
            </span>
          </span>
          <input type="password" value={token} onChange={(e) => setToken(e.target.value)} spellCheck={false} />
        </label>
        <div className="dialog-buttons">
          <button
            onClick={() =>
              api.openExternal(
                kind === 'github'
                  ? 'https://github.com/settings/tokens'
                  : `https://${host || 'gitlab.com'}/-/user_settings/personal_access_tokens`
              )
            }
          >
            Create token…
          </button>
          <span style={{ flex: 1 }} />
          <button onClick={onClose}>Close</button>
          <button className="primary" onClick={save}>
            Save
          </button>
        </div>
      </div>
    </div>
  )
}
