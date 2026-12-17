// Write latest.json, the manifest Tauri's updater reads, for a published GitHub release.
// The release workflow runs this once, after every platform has uploaded its installer and
// signature, so parallel builds never overwrite each other's entries.
//   node scripts/updater-json.mjs <tag> <owner/repo> > latest.json   (needs `gh`)
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

/** Updater platform key for a release asset that carries a .sig, or null. */
export function platformOf(name) {
  if (/\.app\.tar\.gz$/.test(name)) {
    if (/aarch64|arm64/.test(name)) return 'darwin-aarch64'
    if (/x64|x86_64/.test(name)) return 'darwin-x86_64'
  }
  if (/x64-setup\.exe$/i.test(name)) return 'windows-x86_64'
  return null
}

/** latest.json from the release's asset names and a way to read each .sig file. */
export function manifest({ version, notes, pubDate, assetNames, baseUrl, readSig }) {
  const platforms = {}
  for (const name of assetNames) {
    const key = platformOf(name)
    if (!key || !assetNames.includes(`${name}.sig`)) continue
    platforms[key] = { signature: readSig(`${name}.sig`).trim(), url: `${baseUrl}/${encodeURIComponent(name)}` }
  }
  return { version, notes, pub_date: pubDate, platforms }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [tag, repo] = process.argv.slice(2)
  if (!tag || !repo) {
    console.error('usage: node scripts/updater-json.mjs <tag> <owner/repo>')
    process.exit(1)
  }
  const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' })
  const assetNames = JSON.parse(gh('release', 'view', tag, '--repo', repo, '--json', 'assets')).assets.map((a) => a.name)
  const out = manifest({
    version: tag.replace(/^v/, ''),
    notes: `See https://github.com/${repo}/releases/tag/${tag}`,
    pubDate: new Date().toISOString(),
    assetNames,
    baseUrl: `https://github.com/${repo}/releases/download/${tag}`,
    readSig: (name) => gh('release', 'download', tag, '--repo', repo, '--pattern', name, '--output', '-')
  })
  const missing = ['darwin-aarch64', 'darwin-x86_64', 'windows-x86_64'].filter((k) => !out.platforms[k])
  if (missing.length) {
    console.error(`No signed update for: ${missing.join(', ')}. Assets: ${assetNames.join(', ')}`)
    process.exit(1)
  }
  console.log(JSON.stringify(out, null, 2))
}
