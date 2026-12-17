// Point the project at a GitHub repo: node scripts/set-repo.mjs <owner> [repo]
import { readFileSync, writeFileSync } from 'node:fs'
const [owner, repo = 'squidgit'] = process.argv.slice(2)
if (!owner || !/^[\w.-]+$/.test(owner) || !/^[\w.-]+$/.test(repo)) {
  console.error('usage: node scripts/set-repo.mjs <owner> [repo]')
  process.exit(1)
}
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
const old = pkg.build.publish[0]
const from = `github.com/${old.owner}/${old.repo}`
const to = `github.com/${owner}/${repo}`
pkg.build.publish[0] = { ...old, owner, repo }
pkg.repository.url = `https://${to}.git`
pkg.homepage = `https://${to}`
writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n')
writeFileSync('src/shared/release.ts', readFileSync('src/shared/release.ts', 'utf8').replace(/owner: '[^']*', repo: '[^']*'/, `owner: '${owner}', repo: '${repo}'`))
for (const f of ['README.md', 'src-tauri/src/api.rs', 'src-tauri/tauri.conf.json']) writeFileSync(f, readFileSync(f, 'utf8').split(from).join(to))
console.log(`Now publishing to https://${to}`)
