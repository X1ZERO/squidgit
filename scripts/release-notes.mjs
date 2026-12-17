// Print the CHANGELOG.md section for one version, plus install notes.
import { readFileSync } from 'node:fs'
const version = process.argv[2]
const log = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8')
const parts = log.split(/^## /m)
const mine = parts.find((p) => p.startsWith(`[${version}]`) || p.startsWith(version))
const body = mine ? mine.split('\n').slice(1).join('\n').trim() : 'See CHANGELOG.md.'
console.log(`${body}

---
### Install
- **Windows:** download \`Squidgit_${version}_x64-setup.exe\` and run it. It updates itself after that.
- **macOS (Apple Silicon / Intel):** download \`Squidgit_${version}_aarch64.dmg\` or \`Squidgit_${version}_x64.dmg\` and drag Squidgit to Applications. It updates itself after that.
  If macOS says the app "is damaged" or "can't be opened", run once in Terminal: \`xattr -cr /Applications/Squidgit.app\`
`)
