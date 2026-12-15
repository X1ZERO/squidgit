import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir as osTmpdir } from 'node:os'
import { realpathSync } from 'node:fs'
// real path: macOS /var -> /private/var, Windows 8.3 names like RUNNER~1
const tmpdir = () => realpathSync.native(osTmpdir())
import { join } from 'node:path'
import * as git from '../src/main/git.ts'
import * as history from '../src/main/history.ts'

async function repo(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'squidgit-undo-'))
  await git.run(dir, ['init', '-q', '-b', 'main'])
  await git.run(dir, ['config', 'user.name', 'Test'])
  await git.run(dir, ['config', 'user.email', 't@example.com'])
  writeFileSync(join(dir, 'a.txt'), 'one\n')
  await git.stage(dir, ['a.txt'])
  await git.commit(dir, 'first', false)
  return dir
}
const head = async (r: string) => (await git.run(r, ['rev-parse', 'HEAD'])).trim()
const branch = async (r: string) => (await git.status(r)).branch
const read = (r: string, f: string) => readFileSync(join(r, f), 'utf8')

test('undo/redo a commit: changes come back staged', async () => {
  const r = await repo()
  const before = await head(r)
  writeFileSync(join(r, 'a.txt'), 'two\n')
  await git.stage(r, ['a.txt'])
  await history.record(r, 'Commit "second"', 'commit', () => git.commit(r, 'second', false))
  const after = await head(r)
  assert.notEqual(before, after)

  const st = await history.state(r)
  assert.equal(st.undo, 'Commit "second"')
  assert.equal(await history.undo(r), 'Undid: Commit "second"')
  assert.equal(await head(r), before)
  const s = await git.status(r)
  assert.equal(s.files[0].staged, true) // the change is back, staged
  assert.equal(read(r, 'a.txt'), 'two\n')

  assert.equal(await history.redo(r), 'Redid: Commit "second"')
  assert.equal(await head(r), after)
  assert.equal((await git.status(r)).files.length, 0)
})

test('undo checkout, branch create, delete and rename', async () => {
  const r = await repo()
  await history.record(r, 'Create branch feat', 'branch', () => git.createBranch(r, 'feat', 'HEAD', true))
  assert.equal(await branch(r), 'feat')
  await history.undo(r)
  assert.equal(await branch(r), 'main')
  assert.equal((await git.branches(r)).some((b) => b.name === 'feat'), false)
  await history.redo(r)
  assert.equal(await branch(r), 'feat')

  await history.record(r, 'Check out main', 'switch', () => git.checkout(r, 'main'))
  await history.undo(r)
  assert.equal(await branch(r), 'feat')
  await git.checkout(r, 'main')

  const featSha = (await git.branches(r)).find((b) => b.name === 'feat')!.hash
  await history.record(r, 'Delete branch feat', 'branch', () => git.deleteBranch(r, 'feat', true))
  await history.undo(r)
  assert.equal((await git.branches(r)).find((b) => b.name === 'feat')?.hash, featSha)

  await history.record(r, 'Rename', 'branch', () => git.renameBranch(r, 'feat', 'feature'))
  await history.undo(r)
  const names = (await git.branches(r)).map((b) => b.name).sort()
  assert.deepEqual(names, ['feat', 'main'])
})

test('undo merge (fast-forward and merge commit) and cherry-pick', async () => {
  const r = await repo()
  await git.createBranch(r, 'feat', 'HEAD', true)
  writeFileSync(join(r, 'b.txt'), 'b\n')
  await git.stage(r, ['b.txt'])
  await git.commit(r, 'feat work', false)
  await git.checkout(r, 'main')
  const mainBefore = await head(r)

  await history.record(r, 'Merge feat', 'history', () => git.merge(r, 'feat', true))
  assert.equal(existsSync(join(r, 'b.txt')), true)
  await history.undo(r)
  assert.equal(await head(r), mainBefore)
  assert.equal(existsSync(join(r, 'b.txt')), false)

  await history.record(r, 'Merge feat ff', 'history', () => git.merge(r, 'feat', false))
  await history.undo(r)
  assert.equal(await head(r), mainBefore)

  const featTip = (await git.branches(r)).find((b) => b.name === 'feat')!.hash
  await history.record(r, 'Cherry-pick', 'history', () => git.cherryPick(r, [featTip]))
  assert.notEqual(await head(r), mainBefore)
  await history.undo(r)
  assert.equal(await head(r), mainBefore)
})

test('undo hard reset brings back uncommitted work; soft and mixed resets too', async () => {
  const r = await repo()
  const first = await head(r)
  writeFileSync(join(r, 'a.txt'), 'two\n')
  await git.stage(r, ['a.txt'])
  await git.commit(r, 'second', false)
  const second = await head(r)
  writeFileSync(join(r, 'a.txt'), 'local edit\n')

  await history.record(r, 'Reset hard', 'reset', () => git.reset(r, first, 'hard'), { move: 'keep', hardReset: true })
  assert.equal(read(r, 'a.txt'), 'one\n')
  await history.undo(r)
  assert.equal(await head(r), second)
  assert.equal(read(r, 'a.txt'), 'local edit\n')
  await history.redo(r)
  assert.equal(await head(r), first)
  assert.equal(read(r, 'a.txt'), 'one\n')
  await history.undo(r)
  await git.discard(r, ['a.txt'], [])

  await history.record(r, 'Reset soft', 'reset', () => git.reset(r, first, 'soft'), { move: 'soft' })
  await history.undo(r)
  assert.equal(await head(r), second)
  assert.equal((await git.status(r)).files.length, 0)

  await history.record(r, 'Reset mixed', 'reset', () => git.reset(r, first, 'mixed'), { move: 'mixed' })
  await history.undo(r)
  assert.equal(await head(r), second)
  assert.equal((await git.status(r)).files.length, 0)
})

test('undo discard restores tracked edits and deleted untracked files', async () => {
  const r = await repo()
  writeFileSync(join(r, 'a.txt'), 'precious edit\n')
  writeFileSync(join(r, 'new.txt'), 'untracked\n')
  await history.record(r, 'Discard', 'discard', () => git.discard(r, ['a.txt'], ['new.txt']), {
    discard: { paths: ['a.txt'], untracked: ['new.txt'] }
  })
  assert.equal(read(r, 'a.txt'), 'one\n')
  assert.equal(existsSync(join(r, 'new.txt')), false)
  await history.undo(r)
  assert.equal(read(r, 'a.txt'), 'precious edit\n')
  assert.equal(read(r, 'new.txt'), 'untracked\n')
  await history.redo(r)
  assert.equal(read(r, 'a.txt'), 'one\n')
  assert.equal(existsSync(join(r, 'new.txt')), false)
})

test('drag-and-drop merge into another branch is one undo step', async () => {
  const r = await repo()
  await git.createBranch(r, 'feat', 'HEAD', true)
  writeFileSync(join(r, 'f.txt'), 'f\n')
  await git.stage(r, ['f.txt'])
  await git.commit(r, 'f', false)
  await git.createBranch(r, 'other', 'main', true)
  const mainBefore = (await git.branches(r)).find((b) => b.name === 'main')!.hash

  await history.record(r, 'Merge feat into main', 'history', () => git.mergeInto(r, 'feat', 'main', true))
  assert.equal(await branch(r), 'main')
  assert.notEqual(await head(r), mainBefore)
  await history.undo(r)
  assert.equal(await branch(r), 'other') // back where we were
  assert.equal((await git.branches(r)).find((b) => b.name === 'main')!.hash, mainBefore)

  await history.record(r, 'Rebase other onto feat', 'history', () => git.rebaseBranch(r, 'other', 'feat'))
  assert.equal((await git.branches(r)).find((b) => b.name === 'other')!.hash, (await git.branches(r)).find((b) => b.name === 'feat')!.hash)
  await history.undo(r)
  assert.equal((await git.branches(r)).find((b) => b.name === 'other')!.hash, mainBefore)
})

test('a new action clears redo; undo refuses during a merge; pushed commits are flagged', async () => {
  const r = await repo()
  writeFileSync(join(r, 'a.txt'), 'x\n')
  await git.stage(r, ['a.txt'])
  await history.record(r, 'c1', 'commit', () => git.commit(r, 'c1', false))
  await history.undo(r)
  assert.equal((await history.state(r)).redo, 'c1')
  await history.record(r, 'Create b', 'branch', () => git.createBranch(r, 'b', 'HEAD', false))
  assert.equal((await history.state(r)).redo, null)

  // pushed?
  const bare = mkdtempSync(join(tmpdir(), 'squidgit-undo-bare-'))
  await git.run(bare, ['init', '-q', '--bare'])
  await git.addRemote(r, 'origin', bare)
  await history.record(r, 'c2', 'commit', () => git.commit(r, 'c2', false))
  await git.push(r, 'origin', 'main', { force: false, setUpstream: true })
  await git.fetch(r, 'origin', false)
  assert.equal((await history.state(r)).undoPushed, true)

  // conflict in progress
  await git.createBranch(r, 'x', 'HEAD~1', true)
  writeFileSync(join(r, 'a.txt'), 'theirs\n')
  await git.stage(r, ['a.txt'])
  await git.commit(r, 'x', false)
  await git.checkout(r, 'main')
  writeFileSync(join(r, 'a.txt'), 'ours\n')
  await git.stage(r, ['a.txt'])
  await history.record(r, 'ours', 'commit', () => git.commit(r, 'ours', false))
  await git.merge(r, 'x', false)
  await assert.rejects(history.undo(r), /in progress/)
  await git.abortOperation(r)
  await history.undo(r)
})
