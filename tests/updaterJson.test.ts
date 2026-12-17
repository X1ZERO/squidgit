import { test } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error plain JS script
import { manifest, platformOf } from '../scripts/updater-json.mjs'

test('release assets map to updater platforms', () => {
  assert.equal(platformOf('Squidgit_aarch64.app.tar.gz'), 'darwin-aarch64')
  assert.equal(platformOf('Squidgit_x64.app.tar.gz'), 'darwin-x86_64')
  assert.equal(platformOf('Squidgit_2.0.0_x64-setup.exe'), 'windows-x86_64')
  assert.equal(platformOf('Squidgit_2.0.0_aarch64.dmg'), null)
  assert.equal(platformOf('Squidgit_x64.app.tar.gz.sig'), null)
})

test('latest.json lists only signed assets, with their signatures and URLs', () => {
  const m = manifest({
    version: '2.0.0',
    notes: 'n',
    pubDate: 'd',
    assetNames: ['Squidgit_aarch64.app.tar.gz', 'Squidgit_aarch64.app.tar.gz.sig', 'Squidgit_x64.app.tar.gz', 'Squidgit_2.0.0_x64-setup.exe', 'Squidgit_2.0.0_x64-setup.exe.sig'],
    baseUrl: 'https://github.com/o/r/releases/download/v2.0.0',
    readSig: (n: string) => `sig of ${n}\n`
  })
  assert.deepEqual(m, {
    version: '2.0.0',
    notes: 'n',
    pub_date: 'd',
    platforms: {
      'darwin-aarch64': { signature: 'sig of Squidgit_aarch64.app.tar.gz.sig', url: 'https://github.com/o/r/releases/download/v2.0.0/Squidgit_aarch64.app.tar.gz' },
      'windows-x86_64': { signature: 'sig of Squidgit_2.0.0_x64-setup.exe.sig', url: 'https://github.com/o/r/releases/download/v2.0.0/Squidgit_2.0.0_x64-setup.exe' }
    }
  })
})
