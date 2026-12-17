import { app, safeStorage } from 'electron'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { Account, AccountInput, Prefs, Workspace } from '../shared/types'
import { sanitizePalette } from '../shared/palette.ts'


interface StoredAccount extends Omit<Account, 'hasToken'> {
  token: string // base64, encrypted with the OS keychain when available
  encrypted: boolean
}

interface Settings {
  recent: string[]
  accounts: StoredAccount[]
  /** repo path -> host -> account id */
  repoAccounts: Record<string, Record<string, string>>
  prefs: Partial<Prefs>
  workspaces: Workspace[]
  /** renderer tab state, restored on start */
  tabs: { paths: (string | null)[]; active: number }
}

const file = () => join(app.getPath('userData'), 'settings.json')

function load(): Settings {
  let s: Partial<Settings> & { accounts?: Partial<StoredAccount>[] } = {}
  try {
    if (existsSync(file())) s = JSON.parse(readFileSync(file(), 'utf8'))
  } catch {
    /* corrupted file: start fresh */
  }
  return {
    recent: s.recent ?? [],
    // older versions stored one account per host without an id/label
    accounts: (s.accounts ?? []).map((a) => ({
      id: a.id ?? a.host ?? randomUUID(),
      label: a.label ?? a.host ?? 'Account',
      host: a.host ?? '',
      kind: a.kind ?? 'github',
      username: a.username ?? '',
      sshKeyPath: a.sshKeyPath ?? '',
      wslSshKeyPath: a.wslSshKeyPath ?? '',
      name: a.name ?? '',
      email: a.email ?? '',
      token: a.token ?? '',
      encrypted: a.encrypted ?? false
    })),
    repoAccounts: s.repoAccounts ?? {},
    prefs: s.prefs ?? {},
    workspaces: s.workspaces ?? [],
    tabs: s.tabs ?? { paths: [], active: 0 }
  }
}

function save(s: Settings) {
  mkdirSync(dirname(file()), { recursive: true })
  writeFileSync(file(), JSON.stringify(s, null, 2))
}

// ---------------------------------------------------------------- recent repos

export function recentRepos(): string[] {
  return load().recent
}

export function addRecent(path: string) {
  const s = load()
  s.recent = [path, ...s.recent.filter((p) => p !== path)].slice(0, 30)
  save(s)
}

export function forgetRecent(path: string) {
  const s = load()
  s.recent = s.recent.filter((p) => p !== path)
  save(s)
}

// ---------------------------------------------------------------- preferences

export function prefs(): Prefs {
  const p = load().prefs
  return {
    theme: (['light', 'dark', 'dark-plain', 'system'] as const).includes(p.theme as never) ? p.theme! : 'light',
    authorPhotos: p.authorPhotos ?? true,
    autoStash: p.autoStash ?? 'carry',
    cloneDir: p.cloneDir || join(app.getPath('home'), 'Projects'),
    cloneByOwner: p.cloneByOwner ?? false,
    editor: typeof p.editor === 'string' ? p.editor : '',
    autoUpdate: p.autoUpdate ?? true,
    submodules: p.submodules === 'off' ? 'off' : 'auto',
    zoom: typeof p.zoom === 'number' ? Math.max(-3, Math.min(4, p.zoom)) : 0,
    palette: sanitizePalette(p.palette)
  }
}

export function setPrefs(patch: Partial<Prefs>): Prefs {
  const s = load()
  s.prefs = { ...s.prefs, ...patch }
  save(s)
  return prefs()
}

// ---------------------------------------------------------------- accounts

const normHost = (h: string) =>
  h.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/^[^@]+@/, '').replace(/[/:].*$/, '')

const toPublic = (a: StoredAccount): Account => {
  const { token, encrypted: _e, ...rest } = a
  return { ...rest, hasToken: !!token }
}

export function accounts(): Account[] {
  return load().accounts.map(toPublic)
}

export function saveAccount(input: AccountInput): Account {
  const s = load()
  const existing = input.id ? s.accounts.find((a) => a.id === input.id) : undefined
  const host = normHost(input.host)
  if (!host) throw new Error('Host is required')
  let token = existing?.token ?? ''
  let encrypted = existing?.encrypted ?? false
  if (input.token.trim()) {
    encrypted = safeStorage.isEncryptionAvailable()
    token = encrypted
      ? safeStorage.encryptString(input.token.trim()).toString('base64')
      : Buffer.from(input.token.trim()).toString('base64')
  }
  const stored: StoredAccount = {
    id: existing?.id ?? randomUUID(),
    label: input.label.trim() || `${input.username || 'account'}@${host}`,
    host,
    kind: input.kind,
    username: input.username.trim(),
    sshKeyPath: input.sshKeyPath.trim(),
    wslSshKeyPath: (input.wslSshKeyPath ?? '').trim(),
    name: input.name.trim(),
    email: input.email.trim(),
    token,
    encrypted
  }
  s.accounts = existing ? s.accounts.map((a) => (a.id === stored.id ? stored : a)) : [...s.accounts, stored]
  save(s)
  return toPublic(stored)
}

export function removeAccount(id: string) {
  const s = load()
  s.accounts = s.accounts.filter((a) => a.id !== id)
  for (const repo of Object.keys(s.repoAccounts)) {
    for (const [host, acc] of Object.entries(s.repoAccounts[repo])) if (acc === id) delete s.repoAccounts[repo][host]
  }
  save(s)
}

/** Repo-level choice meaning "don't use a saved account, use git's own credentials". */
export const SYSTEM = 'system'

export interface FullAccount extends Account {
  token: string | null
}

function decrypt(a: StoredAccount): FullAccount {
  let token: string | null = null
  if (a.token) {
    const buf = Buffer.from(a.token, 'base64')
    token = a.encrypted ? safeStorage.decryptString(buf) : buf.toString('utf8')
  }
  return { ...toPublic(a), token }
}

export function accountById(id: string): FullAccount | null {
  const a = load().accounts.find((x) => x.id === id)
  return a ? decrypt(a) : null
}

export function accountsForHost(host: string): Account[] {
  const h = normHost(host)
  return accounts().filter((a) => a.host === h)
}

/** The account the repo uses for `host`: chosen explicitly, or the only one for that host. */
export function resolveAccount(repo: string | null, host: string): { account: FullAccount | null; auto: boolean } {
  const h = normHost(host)
  const s = load()
  const chosen = repo ? s.repoAccounts[repo]?.[h] : undefined
  if (chosen === SYSTEM) return { account: null, auto: false }
  if (chosen) {
    const a = s.accounts.find((x) => x.id === chosen)
    if (a) return { account: decrypt(a), auto: false }
  }
  const candidates = s.accounts.filter((a) => a.host === h)
  if (candidates.length === 1) return { account: decrypt(candidates[0]), auto: true }
  return { account: null, auto: false }
}

export function setRepoAccount(repo: string, host: string, accountId: string | null) {
  const s = load()
  const h = normHost(host)
  s.repoAccounts[repo] = { ...(s.repoAccounts[repo] ?? {}) }
  if (accountId) s.repoAccounts[repo][h] = accountId
  else delete s.repoAccounts[repo][h]
  save(s)
}

export function repoAccountMap(repo: string): Record<string, string> {
  return load().repoAccounts[repo] ?? {}
}

// ---------------------------------------------------------------- workspaces & tabs

export function workspaces(): Workspace[] {
  return load().workspaces
}

export function saveWorkspace(w: { id?: string; name: string; repos: string[] }): Workspace {
  const s = load()
  const ws: Workspace = { id: w.id ?? randomUUID(), name: w.name.trim() || 'Workspace', repos: [...new Set(w.repos)] }
  s.workspaces = s.workspaces.some((x) => x.id === ws.id)
    ? s.workspaces.map((x) => (x.id === ws.id ? ws : x))
    : [...s.workspaces, ws]
  save(s)
  return ws
}

export function deleteWorkspace(id: string) {
  const s = load()
  s.workspaces = s.workspaces.filter((x) => x.id !== id)
  save(s)
}

export function tabs() {
  return load().tabs
}

export function setTabs(t: { paths: (string | null)[]; active: number }) {
  const s = load()
  s.tabs = t
  save(s)
}
