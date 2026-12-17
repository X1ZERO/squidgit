// Point the project at a GitHub repo: node scripts/set-repo.mjs <owner> [repo]
// Updates every place that names it: the app's repo link, the updater's release feed,
// package.json and the README.
import { readFileSync, writeFileSync } from 'node:fs'
const [owner, repo = 'squidgit'] = process.argv.slice(2)
if (!owner || !/^[\w.-]+$/.test(owner) || !/^[\w.-]+$/.test(repo)) {
  console.error('usage: node scripts/set-repo.mjs <owner> [repo]')
  process.exit(1)
}
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
const from = pkg.homepage.replace(/^https:\/\//, '')
const to = `github.com/${owner}/${repo}`
for (const f of ['package.json', 'README.md', 'src-tauri/src/api.rs', 'src-tauri/tauri.conf.json']) {
  writeFileSync(f, readFileSync(f, 'utf8').split(from).join(to))
}
console.log(`Now publishing to https://${to}`)
