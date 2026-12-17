import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { appBundleOf, assetUrl, canReplaceInPlace, pickMacZip, SWAP_SCRIPT } from '../src/shared/macUpdate.ts'

const files = [
  { url: 'Squidgit-1.2.0-mac-arm64.zip', sha512: 'a' },
  { url: 'Squidgit-1.2.0-mac-x64.zip', sha512: 'b' },
  { url: 'Squidgit-1.2.0-mac-arm64.dmg', sha512: 'c' }
]

test('picks the zip for this Mac', () => {
  assert.equal(pickMacZip(files, 'arm64')?.sha512, 'a')
  assert.equal(pickMacZip(files, 'x64')?.sha512, 'b')
  assert.equal(pickMacZip(files, 'ia32'), null)
  assert.equal(pickMacZip([{ url: 'Squidgit-1.2.0-mac-arm64.dmg', sha512: 'c' }], 'arm64'), null)
})

test('asset url and bundle path', () => {
  assert.equal(assetUrl('https://github.com/o/r', '1.2.0', 'Squidgit-1.2.0-mac-x64.zip'), 'https://github.com/o/r/releases/download/v1.2.0/Squidgit-1.2.0-mac-x64.zip')
  assert.equal(appBundleOf('/Applications/Squidgit.app/Contents/MacOS/Squidgit'), '/Applications/Squidgit.app')
  assert.equal(appBundleOf('/usr/bin/node'), null)
  assert.equal(canReplaceInPlace('/Applications/Squidgit.app'), true)
  assert.equal(canReplaceInPlace('/Volumes/Squidgit 1.2.0/Squidgit.app'), false)
  assert.equal(canReplaceInPlace('/private/var/folders/x/AppTranslocation/ABC/d/Squidgit.app'), false)
})

test('swap script replaces the bundle once the app has quit', { skip: process.platform === 'win32' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'sq-swap-'))
  try {
    const app = join(d, 'Squidgit.app')
    const stage = join(d, '.update')
    const fresh = join(stage, 'Squidgit.app')
    mkdirSync(app); writeFileSync(join(app, 'v'), 'old')
    mkdirSync(fresh, { recursive: true }); writeFileSync(join(fresh, 'v'), 'new')
    // a pid that is not running; stub `open` and `xattr` so the test has no side effects
    const bin = join(d, 'bin'); mkdirSync(bin)
    writeFileSync(join(bin, 'open'), `#!/bin/sh\necho "$1" > "${join(d, 'opened')}"\n`, { mode: 0o755 })
    writeFileSync(join(bin, 'xattr'), '#!/bin/sh\n', { mode: 0o755 })
    execFileSync('/bin/bash', ['-c', SWAP_SCRIPT, 'swap', '999999', app, fresh, stage], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } })
    assert.equal(readFileSync(join(app, 'v'), 'utf8'), 'new')
    assert.equal(readFileSync(join(d, 'opened'), 'utf8').trim(), app)
    assert.equal(existsSync(stage), false)
  } finally {
    rmSync(d, { recursive: true, force: true })
  }
})
