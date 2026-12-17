import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error plain JS script
import { legacyFeeds } from '../scripts/legacy-feeds.mjs'

const files = [
  { name: 'Squidgit_2.0.0_x64-setup.exe', sha512: 'W==', size: 10 },
  { name: 'Squidgit-2.0.0-mac-arm64.zip', sha512: 'A==', size: 20 },
  { name: 'Squidgit-2.0.0-mac-x64.zip', sha512: 'X==', size: 30 }
]

test('1.x feeds point at the Tauri installer and the zipped macOS apps', () => {
  const f = legacyFeeds({ version: '2.0.0', releaseDate: 'D', files })
  assert.equal(
    f['latest.yml'],
    "version: 2.0.0\nfiles:\n  - url: Squidgit_2.0.0_x64-setup.exe\n    sha512: W==\n    size: 10\npath: Squidgit_2.0.0_x64-setup.exe\nsha512: W==\nreleaseDate: 'D'\n"
  )
  // 1.x picks the zip ending in -mac-<arch>.zip (src/shared/macUpdate.ts in 1.x)
  assert.match(f['latest-mac.yml'], /url: Squidgit-2.0.0-mac-arm64.zip\n    sha512: A==\n    size: 20\n  - url: Squidgit-2.0.0-mac-x64.zip/)
})

test('a missing platform stops the release instead of stranding 1.x users', () => {
  assert.throws(() => legacyFeeds({ version: '2.0.0', releaseDate: 'D', files: files.slice(0, 2) }), /macOS zips/)
  assert.throws(() => legacyFeeds({ version: '2.0.0', releaseDate: 'D', files: files.slice(1) }), /Windows installer/)
})
