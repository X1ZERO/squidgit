// Write latest.yml and latest-mac.yml: the update feeds Squidgit 1.x (Electron) reads, so
// 1.x installs update themselves to this release.
//   Windows 1.x downloads the installer named in latest.yml, checks its sha512 and runs it.
//   macOS 1.x downloads Squidgit-<version>-mac-<arch>.zip from latest-mac.yml, checks it,
//   and swaps the .app bundle in place.
//   node scripts/legacy-feeds.mjs <tag> <owner/repo>   (needs `gh`; writes both files here)
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export const isWindowsInstaller = (name) => /_x64-setup\.exe$/i.test(name)
export const isMacZip = (name) => /-mac-(arm64|x64)\.zip$/.test(name)

/** Both feeds, from the assets 1.x needs ({ name, sha512 (base64), size }). */
export function legacyFeeds({ version, releaseDate, files }) {
  const win = files.filter((f) => isWindowsInstaller(f.name))
  const mac = files.filter((f) => isMacZip(f.name))
  if (win.length !== 1) throw new Error(`Expected one Windows installer, found ${win.length}`)
  if (mac.length !== 2) throw new Error(`Expected the arm64 and x64 macOS zips, found ${mac.length}`)
  const feed = (list) =>
    [
      `version: ${version}`,
      'files:',
      ...list.flatMap((f) => [`  - url: ${f.name}`, `    sha512: ${f.sha512}`, `    size: ${f.size}`]),
      `path: ${list[0].name}`,
      `sha512: ${list[0].sha512}`,
      `releaseDate: '${releaseDate}'`,
      ''
    ].join('\n')
  return { 'latest.yml': feed(win), 'latest-mac.yml': feed(mac) }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [tag, repo] = process.argv.slice(2)
  if (!tag || !repo) {
    console.error('usage: node scripts/legacy-feeds.mjs <tag> <owner/repo>')
    process.exit(1)
  }
  const dir = mkdtempSync(join(tmpdir(), 'squidgit-feeds-'))
  const names = JSON.parse(execFileSync('gh', ['release', 'view', tag, '--repo', repo, '--json', 'assets'], { encoding: 'utf8' }))
    .assets.map((a) => a.name)
    .filter((n) => isWindowsInstaller(n) || isMacZip(n))
  const files = names.map((name) => {
    execFileSync('gh', ['release', 'download', tag, '--repo', repo, '--pattern', name, '--dir', dir])
    const path = join(dir, name)
    return { name, sha512: createHash('sha512').update(readFileSync(path)).digest('base64'), size: statSync(path).size }
  })
  const feeds = legacyFeeds({ version: tag.replace(/^v/, ''), releaseDate: new Date().toISOString(), files })
  for (const [name, text] of Object.entries(feeds)) writeFileSync(name, text)
  console.log(`Wrote latest.yml and latest-mac.yml for ${names.join(', ')}`)
}
