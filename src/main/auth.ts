/**
 * Per-repository credentials for git network commands.
 *
 * HTTPS: a token is sent as an `Authorization: Basic` header scoped to the
 * account's host, passed through GIT_CONFIG_COUNT/KEY/VALUE environment
 * variables, so the token never appears in the process list or in .git/config.
 * SSH:   the account's private key is used via GIT_SSH_COMMAND with
 * IdentitiesOnly, so the right GitHub/GitLab user is picked even when you have
 * several keys for the same host.
 */
import * as git from './git'
import { resolveAccount, type FullAccount } from './settings'
import { parseRemoteUrl } from '../shared/remoteUrl'

function basicUser(a: FullAccount): string {
  if (a.username) return a.username
  return a.kind === 'gitlab' ? 'oauth2' : 'x-access-token'
}

const sshQuote = (p: string) => `"${p.replace(/\\/g, '/').replace(/"/g, '\\"')}"`

/** Environment for a set of accounts. `sshAccount` decides which key ssh uses. */
export function envFor(accounts: FullAccount[], sshAccount: FullAccount | null): Record<string, string> {
  const env: Record<string, string> = {}
  let i = 0
  const seen = new Set<string>()
  for (const a of accounts) {
    if (!a.token || seen.has(a.host)) continue
    seen.add(a.host)
    const basic = Buffer.from(`${basicUser(a)}:${a.token}`).toString('base64')
    env[`GIT_CONFIG_KEY_${i}`] = `http.https://${a.host}/.extraHeader`
    env[`GIT_CONFIG_VALUE_${i}`] = `Authorization: Basic ${basic}`
    i++
  }
  if (i > 0) env.GIT_CONFIG_COUNT = String(i)
  if (sshAccount?.sshKeyPath) {
    env.GIT_SSH_COMMAND = `ssh -i ${sshQuote(sshAccount.sshKeyPath)} -o IdentitiesOnly=yes`
  }
  return env
}

/** Credentials for a command in `repo` that talks to `remote` (null = every remote). */
export async function envForRepo(repo: string, remote: string | null): Promise<Record<string, string>> {
  const remotes = await git.remotes(repo).catch(() => [])
  const targets = remote ? remotes.filter((r) => r.name === remote) : remotes
  const accounts: FullAccount[] = []
  const sshAccounts: FullAccount[] = []
  for (const r of targets) {
    for (const url of new Set([r.fetchUrl, r.pushUrl])) {
      const parsed = parseRemoteUrl(url)
      if (!parsed) continue
      const { account } = resolveAccount(repo, parsed.host)
      if (!account) continue
      accounts.push(account)
      if (!/^https?:/i.test(url) && account.sshKeyPath) sshAccounts.push(account)
    }
  }
  // Only set an ssh key when it is unambiguous for this command.
  const keys = new Set(sshAccounts.map((a) => a.sshKeyPath))
  return envFor(accounts, keys.size === 1 ? sshAccounts[0] : null)
}

/** Credentials for cloning `url` with a specific account. */
export function envForClone(url: string, account: FullAccount | null): Record<string, string> {
  if (!account) return {}
  return envFor([account], /^https?:/i.test(url) ? null : account)
}
