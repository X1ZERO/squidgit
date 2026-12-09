/**
 * WSL2 path helpers. Windows sees a distro's files as
 *   \\wsl.localhost\Ubuntu\home\mez\app   (or the older \\wsl$\Ubuntu\...)
 * while git inside the distro sees /home/mez/app.
 */

export interface WslPath {
  distro: string
  /** path inside the distro, always starting with "/" */
  linux: string
}

const UNC = /^(?:\\\\|\/\/)(?:wsl\$|wsl\.localhost)[\\/]([^\\/]+)(?:[\\/](.*))?$/i

export function parseWslPath(p: string): WslPath | null {
  const m = UNC.exec(p.trim())
  if (!m) return null
  const rest = (m[2] ?? '').replace(/\\/g, '/').replace(/\/+$/, '')
  return { distro: m[1], linux: '/' + rest }
}

export function isWslPath(p: string): boolean {
  return UNC.test(p.trim())
}

/** Canonical Windows form: \\wsl.localhost\<distro>\<path> */
export function toUnc(distro: string, linux: string): string {
  const rest = linux.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\//g, '\\')
  return `\\\\wsl.localhost\\${distro}${rest ? '\\' + rest : ''}`
}

/** Normalise any \\wsl$ / \\wsl.localhost / forward-slash variant to the canonical form. */
export function normalizeWslPath(p: string): string {
  const w = parseWslPath(p)
  return w ? toUnc(w.distro, w.linux) : p
}

/** C:\Users\mez\.ssh\id → /mnt/c/Users/mez/.ssh/id (what wslpath -u does for drive paths). */
export function windowsToMnt(p: string): string | null {
  const m = /^([a-zA-Z]):[\\/](.*)$/.exec(p)
  return m ? `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, '/')}` : null
}
