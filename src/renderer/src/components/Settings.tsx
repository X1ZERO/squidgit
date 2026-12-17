import { useEffect, useState } from 'react'
import type { Account, AccountInput, Prefs, ProviderKind } from '@shared/types'
import { api } from '../lib/repo'
import { errorText, useEscapeToClose, useUi } from '../lib/ui'
import { applyPalette, applyTheme } from '../lib/theme'
import { isHex, PRESETS, type Palette } from '@shared/palette'
import { AboutPanel } from './Update'
import { resetAuthorPhotos } from '../lib/authors'

const EMPTY: AccountInput = {
  label: '',
  host: 'github.com',
  kind: 'github',
  username: '',
  token: '',
  sshKeyPath: '',
  wslSshKeyPath: '',
  name: '',
  email: ''
}

const KIND_LABEL: Record<ProviderKind, string> = { github: 'GitHub', gitlab: 'GitLab', other: 'Other git host' }

export function Settings({ onClose }: { onClose: () => void; repo?: string }) {
  const ui = useUi()
  const [tab, setTab] = useState<'accounts' | 'prefs' | 'about'>('accounts')
  const [accounts, setAccounts] = useState<Account[]>([])
  const [form, setForm] = useState<AccountInput | null>(null)
  const [prefs, setPrefs] = useState<Prefs | null>(null)

  const load = () => api.accounts().then(setAccounts)
  useEffect(() => {
    load()
    api.prefs().then(setPrefs)
  }, [])

  const save = async () => {
    if (!form) return
    if (!form.host.trim()) return ui.toast('Host is required', 'error')
    if (!form.id && !form.token.trim() && !form.sshKeyPath.trim())
      return ui.toast('Add a token (HTTPS + pull requests) and/or an SSH key', 'error')
    try {
      await api.saveAccount(form)
      ui.toast(`Saved ${form.label || form.host}`)
      setForm(null)
      load()
    } catch (e) {
      ui.toast(errorText(e), 'error')
    }
  }

  const updatePrefs = async (p: Partial<Prefs>) => {
    const next = await api.setPrefs(p)
    setPrefs(next)
    if (p.theme) applyTheme(next.theme)
    if (p.palette) applyPalette(next.palette)
    if (p.authorPhotos !== undefined) resetAuthorPhotos()
  }

  const overlay = useEscapeToClose(onClose)

  const tokenUrl =
    form?.kind === 'github'
      ? `https://${form.host === 'github.com' ? 'github.com' : form.host}/settings/tokens`
      : `https://${form?.host || 'gitlab.com'}/-/user_settings/personal_access_tokens`

  return (
    <div className="overlay" ref={overlay} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog wide settings">
        <div className="settings-head">
          <h3>Settings</h3>
          <div className="seg">
            <button className={tab === 'accounts' ? 'on' : ''} onClick={() => setTab('accounts')}>
              Accounts
            </button>
            <button className={tab === 'prefs' ? 'on' : ''} onClick={() => setTab('prefs')}>
              Preferences
            </button>
            <button className={tab === 'about' ? 'on' : ''} onClick={() => setTab('about')}>
              About
            </button>
          </div>
        </div>

        {tab === 'accounts' && !form && (
          <>
            <p className="muted small">
              Add as many accounts as you need, even several for the same host (for example a personal and a work
              GitHub). Each repo uses one account per host: pick it from the chip next to a remote in the sidebar. With
              only one account for a host, it's used automatically. Tokens are encrypted with your OS keychain.
            </p>
            {accounts.length === 0 && <p className="muted">No accounts yet. Git uses your system credentials.</p>}
            <ul className="accounts">
              {accounts.map((a) => (
                <li key={a.id}>
                  <span className={`badge ${a.kind}`}>{KIND_LABEL[a.kind]}</span>
                  <div className="acc-info">
                    <b>{a.label}</b>
                    <span className="muted small">
                      {a.username ? `${a.username} @ ` : ''}
                      {a.host}
                      {a.hasToken && ' · token'}
                      {a.sshKeyPath && ' · ssh key'}
                      {a.wslSshKeyPath && ' · WSL ssh key'}
                      {a.email && ` · commits as ${a.name || ''} <${a.email}>`}
                    </span>
                  </div>
                  <button className="small" onClick={() => setForm({ ...a, token: '' })}>
                    Edit
                  </button>
                  <button
                    className="small danger"
                    onClick={async () => {
                      if (await ui.confirm(`Remove ${a.label}?`, 'Repos using it fall back to system credentials.', 'Remove', true)) {
                        await api.removeAccount(a.id)
                        load()
                      }
                    }}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
            <div className="dialog-buttons">
              <button className="primary" onClick={() => setForm({ ...EMPTY })}>
                + Add account
              </button>
              <span style={{ flex: 1 }} />
              <button onClick={onClose}>Close</button>
            </div>
          </>
        )}

        {tab === 'accounts' && form && (
          <>
            <h4>{form.id ? `Edit ${form.label}` : 'New account'}</h4>
            <div className="row-fields">
              <label className="field">
                <span>Type</span>
                <select
                  value={form.kind}
                  onChange={(e) => {
                    const kind = e.target.value as ProviderKind
                    const host =
                      kind === 'github' && form.host === 'gitlab.com'
                        ? 'github.com'
                        : kind === 'gitlab' && form.host === 'github.com'
                          ? 'gitlab.com'
                          : form.host
                    setForm({ ...form, kind, host })
                  }}
                >
                  <option value="github">GitHub</option>
                  <option value="gitlab">GitLab (cloud or self-hosted)</option>
                  <option value="other">Other (Bitbucket, Gitea, …)</option>
                </select>
              </label>
              <label className="field">
                <span>Host</span>
                <input value={form.host} onChange={(e) => setForm({ ...form, host: e.target.value })} spellCheck={false} />
              </label>
            </div>
            <div className="row-fields">
              <label className="field">
                <span>Label</span>
                <input placeholder="Work GitHub" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
              </label>
              <label className="field">
                <span>Username</span>
                <input placeholder="optional" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} spellCheck={false} />
              </label>
            </div>
            <label className="field">
              <span>
                Personal access token {form.id && <span className="muted small">(leave empty to keep the current one)</span>}
                {form.kind !== 'other' && (
                  <>
                    {' '}
                    · <a onClick={() => api.openExternal(tokenUrl)}>create one</a>{' '}
                    <span className="muted small">{form.kind === 'github' ? '(scope: repo)' : '(scope: api)'}</span>
                  </>
                )}
              </span>
              <input type="password" value={form.token} onChange={(e) => setForm({ ...form, token: e.target.value })} spellCheck={false} />
            </label>
            <label className="field">
              <span>SSH private key (optional, for git@ remotes)</span>
              <div className="inline">
                <input placeholder="~/.ssh/id_ed25519_work" value={form.sshKeyPath} onChange={(e) => setForm({ ...form, sshKeyPath: e.target.value })} spellCheck={false} />
                <button
                  onClick={async () => {
                    const f = await api.pickFile()
                    if (f) setForm({ ...form, sshKeyPath: f })
                  }}
                >
                  Browse…
                </button>
              </div>
            </label>
            <label className="field">
              <span>
                SSH key inside WSL (optional) <span className="muted small">for repos in WSL2, e.g. ~/.ssh/id_ed25519_work</span>
              </span>
              <input placeholder="~/.ssh/id_ed25519" value={form.wslSshKeyPath} onChange={(e) => setForm({ ...form, wslSshKeyPath: e.target.value })} spellCheck={false} />
            </label>
            <div className="row-fields">
              <label className="field">
                <span>Commit name (optional)</span>
                <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </label>
              <label className="field">
                <span>Commit email (optional)</span>
                <input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} spellCheck={false} />
              </label>
            </div>
            <p className="muted small">
              The commit name and email are written to a repo's own git config when you pick this account for it, so
              work commits never use your personal email.
            </p>
            <div className="dialog-buttons">
              <button onClick={() => setForm(null)}>Back</button>
              <button className="primary" onClick={save}>
                Save account
              </button>
            </div>
          </>
        )}

        {tab === 'about' && prefs && <AboutPanel autoUpdate={prefs.autoUpdate} onAutoUpdate={(v) => updatePrefs({ autoUpdate: v })} />}
        {tab === 'prefs' && prefs && (
          <>
            <label className="field">
              <span>Theme</span>
              <select value={prefs.theme} onChange={(e) => updatePrefs({ theme: e.target.value as Prefs['theme'] })}>
                <option value="light">Pastel light</option>
                <option value="dark">Pastel dark</option>
                <option value="dark-plain">Dark</option>
                <option value="system">Match my system</option>
              </select>
            </label>
            <ColorsField palette={prefs.palette} onChange={(palette) => updatePrefs({ palette })} />
            <label className="field">
              <span>Submodules</span>
              <select value={prefs.submodules} onChange={(e) => updatePrefs({ submodules: e.target.value as Prefs['submodules'] })}>
                <option value="auto">Update them after checkout, pull, merge and reset</option>
                <option value="off">Leave them alone (update by hand)</option>
              </select>
            </label>
            <label className="field">
              <span>When switching branches with uncommitted changes</span>
              <select value={prefs.autoStash} onChange={(e) => updatePrefs({ autoStash: e.target.value as Prefs['autoStash'] })}>
                <option value="carry">Auto-stash and bring changes along (GitKraken style)</option>
                <option value="keep">Auto-stash and park changes on the old branch, restore when I return</option>
                <option value="off">Do nothing (plain git: refuse if files would be overwritten)</option>
              </select>
            </label>
            <p className="muted small">
              Pull, merge and rebase also use git's <code>--autostash</code> unless this is off.
            </p>
            <label className="check">
              <input type="checkbox" checked={prefs.authorPhotos} onChange={(e) => updatePrefs({ authorPhotos: e.target.checked })} />
              Show author photos (Gravatar / GitHub). Off = coloured initials only, nothing is looked up online.
            </label>
            <label className="field">
              <span>Default clone folder</span>
              <div className="inline">
                <input value={prefs.cloneDir} onChange={(e) => setPrefs({ ...prefs, cloneDir: e.target.value })} onBlur={() => updatePrefs({ cloneDir: prefs.cloneDir })} spellCheck={false} />
                <button
                  onClick={async () => {
                    const d = await api.pickFolder(prefs.cloneDir)
                    if (d) updatePrefs({ cloneDir: d })
                  }}
                >
                  Browse…
                </button>
              </div>
            </label>
            <label>
              Editor for "Open in editor"
              <input
                value={prefs.editor}
                placeholder="System default app — or e.g. code, cursor, webstorm"
                onChange={(e) => setPrefs({ ...prefs, editor: e.target.value })}
                onBlur={() => updatePrefs({ editor: prefs.editor })}
                spellCheck={false}
              />
              <span className="muted small">VS Code / Cursor open right at the conflict line. Use the full path if the command isn't found.</span>
            </label>
            <label className="check">
              <input type="checkbox" checked={prefs.cloneByOwner} onChange={(e) => updatePrefs({ cloneByOwner: e.target.checked })} />
              Organize clones by host and owner (…/github.com/owner/repo)
            </label>
            <div className="dialog-buttons">
              <button onClick={onClose}>Close</button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

const COLOR_FIELDS: { key: keyof Palette; label: string }[] = [
  { key: 'accent', label: 'Accent' },
  { key: 'bg', label: 'Background' },
  { key: 'panel', label: 'Panels' },
  { key: 'text', label: 'Text' }
]

/** Presets plus four colour pickers; unset colours keep the theme's own. */
function ColorsField({ palette, onChange }: { palette: Palette; onChange: (p: Palette) => void }) {
  const [draft, setDraft] = useState<Palette>(palette)
  useEffect(() => setDraft(palette), [palette])
  // the native picker fires on every drag step: show it live, save when the picker settles
  const preview = (p: Palette) => {
    setDraft(p)
    applyPalette(p)
  }
  const same = (a: Palette, b: Palette) => JSON.stringify(a) === JSON.stringify(b)
  const preset = PRESETS.find((x) => same(x.palette, palette))
  const themeColor = (key: keyof Palette) => {
    const css = { accent: '--accent', bg: '--bg', panel: '--bg2', text: '--text' }[key]
    const v = getComputedStyle(document.documentElement).getPropertyValue(css).trim()
    return isHex(v) ? v : '#888888'
  }
  return (
    <div className="field colors-field">
      <span>Colors</span>
      <div className="color-presets">
        {PRESETS.map((x) => (
          <button
            key={x.id}
            type="button"
            className={`color-preset ${preset?.id === x.id ? 'on' : ''}`}
            onClick={() => onChange(x.palette)}
            title={x.label}
          >
            <span className="swatch" style={{ background: x.palette.accent ?? 'var(--accent)' }} />
            {x.label}
          </button>
        ))}
      </div>
      <div className="color-pickers">
        {COLOR_FIELDS.map((f) => (
          <label key={f.key} className={`color-pick ${draft[f.key] ? 'set' : ''}`}>
            <input
              type="color"
              value={draft[f.key] ?? themeColor(f.key)}
              onInput={(e) => preview({ ...draft, [f.key]: (e.target as HTMLInputElement).value })}
              onChange={(e) => onChange({ ...draft, [f.key]: e.target.value })}
            />
            <span>{f.label}</span>
            {draft[f.key] && (
              <button
                type="button"
                className="color-clear"
                title={`Use the theme's ${f.label.toLowerCase()}`}
                aria-label={`Reset ${f.label}`}
                onClick={(e) => {
                  e.preventDefault()
                  const { [f.key]: _gone, ...rest } = draft
                  onChange(rest)
                }}
              >
                ×
              </button>
            )}
          </label>
        ))}
        {Object.keys(draft).length > 0 && (
          <button type="button" className="small" onClick={() => onChange({})}>
            Reset all
          </button>
        )}
      </div>
      <small className="muted">Pick a preset or your own colours. They work on top of the theme above; × goes back to the theme's colour.</small>
    </div>
  )
}
