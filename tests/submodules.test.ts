import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir as osTmpdir } from 'node:os'
import { join } from 'node:path'

// Local file:// submodules are blocked by default since git 2.38; allow them for these tests only.
process.env.GIT_CONFIG_COUNT = '1'
process.env.GIT_CONFIG_KEY_0 = 'protocol.file.allow'
process.env.GIT_CONFIG_VALUE_0 = 'always'
process.env.GIT_AUTHOR_NAME = process.env.GIT_COMMITTER_NAME = 'Test'
process.env.GIT_AUTHOR_EMAIL = process.env.GIT_COMMITTER_EMAIL = 't@example.com'

const git = await import('../src/main/git.ts')
const tmp = () => mkdtempSync(join(realpathSync.native(osTmpdir()), 'squidgit-sub-'))

async function repoWithCommit(file: string, text: string) {
  const dir = tmp()
  await git.run(dir, ['init', '-q', '-b', 'main'])
  writeFileSync(join(dir, file), text)
  await git.run(dir, ['add', '-A'])
  await git.run(dir, ['commit', '-qm', `add ${file}`])
  return dir
}

test('submodules: list, moved state, diff as commits, staging, discard, clone, follow checkout', async () => {
  const lib = await repoWithCommit('lib.txt', 'v1\n')
  const app = await repoWithCommit('app.txt', 'app\n')
  await git.run(app, ['submodule', 'add', '-q', lib, 'libs/lib'])
  await git.run(app, ['commit', '-qm', 'add lib submodule'])
  const v1 = (await git.run(lib, ['rev-parse', 'HEAD'])).trim()

  // 1. listed and up to date
  let subs = await git.submodules(app)
  assert.equal(subs.length, 1)
  assert.equal(subs[0].path, 'libs/lib')
  assert.equal(subs[0].state, 'ok')
  assert.equal(subs[0].recorded, v1)
  assert.equal(subs[0].current, v1)

  // 2. the library gets a new commit and the submodule pulls it: "moved"
  writeFileSync(join(lib, 'lib.txt'), 'v2\n')
  await git.run(lib, ['commit', '-qam', 'lib v2'])
  const v2 = (await git.run(lib, ['rev-parse', 'HEAD'])).trim()
  await git.run(join(app, 'libs/lib'), ['pull', '-q', 'origin', 'main'])
  subs = await git.submodules(app)
  assert.equal(subs[0].state, 'moved')
  const f = (await git.status(app)).files.find((x) => x.path === 'libs/lib')!
  assert.deepEqual(f.submodule, { commit: true, modified: false, untracked: false })
  let d = await git.submoduleDiff(app, { path: 'libs/lib' })
  assert.equal(d.from, v1)
  assert.equal(d.to, v2)
  assert.deepEqual(
    d.added.map((c) => c.subject),
    ['lib v2']
  )
  assert.equal(d.removed.length, 0)

  // 3. stage the new pointer and commit it
  await git.stage(app, ['libs/lib'])
  d = await git.submoduleDiff(app, { path: 'libs/lib', staged: true })
  assert.deepEqual([d.from, d.to], [v1, v2])
  await git.commit(app, 'bump lib', false)
  const bump = (await git.run(app, ['rev-parse', 'HEAD'])).trim()
  d = await git.submoduleDiff(app, { path: 'libs/lib', commit: bump })
  assert.deepEqual(d.added.map((c) => c.subject), ['lib v2'])

  // 4. moving the submodule back and discarding restores the recorded commit, files stay
  await git.run(join(app, 'libs/lib'), ['checkout', '-q', v1])
  d = await git.submoduleDiff(app, { path: 'libs/lib' })
  assert.deepEqual(d.removed.map((c) => c.subject), ['lib v2'])
  await git.discard(app, ['libs/lib'], [])
  assert.equal((await git.run(join(app, 'libs/lib'), ['rev-parse', 'HEAD'])).trim(), v2)
  assert.ok(existsSync(join(app, 'libs/lib/lib.txt')))

  // 5. clone brings the submodule along
  const target = join(tmp(), 'copy')
  await git.clone(app, target)
  assert.ok(existsSync(join(target, 'libs/lib/lib.txt')))
  subs = await git.submodules(target)
  assert.equal(subs[0].state, 'ok')
  // ...unless asked not to
  const bare = join(tmp(), 'nosub')
  await git.clone(app, bare, {}, { submodules: false })
  assert.equal((await git.submodules(bare))[0].state, 'uninitialized')

  // 6. after checking out an older parent commit, submodules follow
  await git.run(target, ['checkout', '-q', 'HEAD~1'])
  assert.equal((await git.submodules(target))[0].state, 'moved')
  await git.syncSubmodulesAfterChange(target)
  const after = (await git.submodules(target))[0]
  assert.equal(after.state, 'ok')
  assert.equal(after.current, v1)

  // 7. init an uninitialized one
  await git.submoduleUpdate(bare, [], true)
  assert.equal((await git.submodules(bare))[0].state, 'ok')
})

test('repos without submodules stay cheap', async () => {
  const plain = await repoWithCommit('a.txt', 'a\n')
  assert.deepEqual(await git.submodules(plain), [])
  await git.syncSubmodulesAfterChange(plain)
})
