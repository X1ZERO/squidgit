/** Parse git remote URLs (ssh, scp-like, https) into host + project path. */
export function parseRemoteUrl(url: string): { host: string; path: string } | null {
  const u = url.trim()
  // scp-like: git@github.com:owner/repo.git
  const scp = /^(?:[^@/]+@)?([^:/]+):(?!\/)(.+?)(?:\.git)?\/?$/.exec(u)
  if (scp && !u.includes('://')) return { host: scp[1].toLowerCase(), path: scp[2] }
  try {
    const parsed = new URL(u)
    const path = parsed.pathname.replace(/^\/+/, '').replace(/\.git\/?$/, '').replace(/\/+$/, '')
    if (!parsed.hostname || !path) return null
    return { host: parsed.hostname.toLowerCase(), path }
  } catch {
    return null
  }
}
