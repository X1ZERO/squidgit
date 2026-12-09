import { app, safeStorage } from 'electron'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Account, ProviderKind } from '../shared/types'

interface StoredAccount {
  host: string
  kind: ProviderKind
  token: string // base64, encrypted with the OS keychain when available
  encrypted: boolean
}

interface Settings {
  recent: string[]
  accounts: StoredAccount[]
}

const file = () => join(app.getPath('userData'), 'settings.json')

function load(): Settings {
  try {
    if (existsSync(file())) {
      const s = JSON.parse(readFileSync(file(), 'utf8'))
      return { recent: s.recent ?? [], accounts: s.accounts ?? [] }
    }
  } catch {
    /* corrupted file: start fresh */
  }
  return { recent: [], accounts: [] }
}

function save(s: Settings) {
  mkdirSync(dirname(file()), { recursive: true })
  writeFileSync(file(), JSON.stringify(s, null, 2))
}

export function recentRepos(): string[] {
  return load().recent
}

export function addRecent(path: string) {
  const s = load()
  s.recent = [path, ...s.recent.filter((p) => p !== path)].slice(0, 20)
  save(s)
}

export function forgetRecent(path: string) {
  const s = load()
  s.recent = s.recent.filter((p) => p !== path)
  save(s)
}

export function accounts(): Account[] {
  return load().accounts.map((a) => ({ host: a.host, kind: a.kind, hasToken: !!a.token }))
}

export function saveAccount(host: string, kind: ProviderKind, token: string) {
  const s = load()
  const h = host.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
  const canEncrypt = safeStorage.isEncryptionAvailable()
  const stored: StoredAccount = {
    host: h,
    kind,
    token: canEncrypt
      ? safeStorage.encryptString(token.trim()).toString('base64')
      : Buffer.from(token.trim()).toString('base64'),
    encrypted: canEncrypt
  }
  s.accounts = [...s.accounts.filter((a) => a.host !== h), stored]
  save(s)
}

export function removeAccount(host: string) {
  const s = load()
  s.accounts = s.accounts.filter((a) => a.host !== host)
  save(s)
}

export function accountFor(host: string): { kind: ProviderKind; token: string | null } | null {
  const a = load().accounts.find((x) => x.host === host)
  if (!a) return null
  if (!a.token) return { kind: a.kind, token: null }
  const buf = Buffer.from(a.token, 'base64')
  return { kind: a.kind, token: a.encrypted ? safeStorage.decryptString(buf) : buf.toString('utf8') }
}
