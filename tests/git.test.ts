import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as git from '../src/main/git.ts'
import { parseDiff, buildPatch } from '../src/shared/diff.ts'
import { layoutGraph } from '../src/shared/graph.ts'
import { parseRemoteUrl } from '../src/shared/remoteUrl.ts'

async function newRepo(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'squidgit-'))
  await git.run(dir, ['init', '-q', '-b', 'main'])
  await git.run(dir, ['config', 'user.name', 'Test'])
  await git.run(dir, ['config', 'user.email', 't@example.com'])
  return dir
}

test('commit, branch, merge and graph', async () => {
  const repo = await newRepo()
  writeFileSync(join(repo, 'a.txt'), 'one\n')
  let st = await git.status(repo)
  assert.equal(st.files[0].untracked, true)
  await git.stage(repo, ['a.txt'])
  await git.commit(repo, 'first', false)

  await git.createBranch(repo, 'feature/x', 'HEAD', true)
  writeFileSync(join(repo, 'b.txt'), 'b\n')
  await git.stage(repo, ['b.txt'])
  await git.commit(repo, 'feature work', false)

  await git.checkout(repo, 'main')
  writeFileSync(join(repo, 'c.txt'), 'c\n')
  await git.stage(repo, ['c.txt'])
  await git.commit(repo, 'main work', false)
  await git.merge(repo, 'feature/x', true)

  const commits = await git.log(repo, 100)
  assert.equal(commits.length, 4)
  assert.equal(commits[0].parents.length, 2)
  assert.ok(commits[0].refs.some((r) => r.includes('main')))

  const { rows, maxWidth } = layoutGraph(commits)
  assert.equal(rows.length, 4)
  assert.equal(maxWidth, 2)
  assert.equal(rows[0].parentsOut.length, 2)

  const br = await git.branches(repo)
  assert.deepEqual(br.map((b) => b.name).sort(), ['feature/x', 'main'])
  assert.equal(br.find((b) => b.current)?.name, 'main')

  const details = await git.commitDetails(repo, commits[0].hash)
  assert.deepEqual(details.files.map((f) => f.path), ['b.txt'])

  st = await git.status(repo)
  assert.equal(st.branch, 'main')
  assert.equal(st.files.length, 0)
})

test('line-level staging and unstaging', async () => {
  const repo = await newRepo()
  writeFileSync(join(repo, 'f.txt'), 'a\nb\nc\nd\n')
  await git.stage(repo, ['f.txt'])
  await git.commit(repo, 'init', false)

  writeFileSync(join(repo, 'f.txt'), 'a\nB\nc\nD\nextra\n')
  const d = parseDiff(await git.diff(repo, { path: 'f.txt' }))
  assert.equal(d.hunks.length, 1)
  // select only the change of b -> B (the "-b" and "+B" lines)
  const idx = new Set<number>()
  d.hunks[0].lines.forEach((l, i) => {
    if (l.text === 'b' || l.text === 'B') idx.add(i)
  })
  const patch = buildPatch(d, 0, idx, false)!
  await git.applyPatch(repo, patch, { cached: true, reverse: false })

  const staged = await git.run(repo, ['show', ':f.txt'])
  assert.equal(staged, 'a\nB\nc\nd\n')

  // now unstage it again by line
  const sd = parseDiff(await git.diff(repo, { path: 'f.txt', staged: true }))
  const p2 = buildPatch(sd, 0, null, true)!
  await git.applyPatch(repo, p2, { cached: true, reverse: true })
  assert.equal(await git.run(repo, ['show', ':f.txt']), 'a\nb\nc\nd\n')

  // discard only the "extra" line from the worktree
  const wd = parseDiff(await git.diff(repo, { path: 'f.txt' }))
  const sel = new Set<number>()
  wd.hunks[0].lines.forEach((l, i) => l.text === 'extra' && sel.add(i))
  await git.applyPatch(repo, buildPatch(wd, 0, sel, true)!, { cached: false, reverse: true })
  assert.equal(readFileSync(join(repo, 'f.txt'), 'utf8'), 'a\nB\nc\nD\n')
})

test('conflicts are reported, then abort', async () => {
  const repo = await newRepo()
  writeFileSync(join(repo, 'x.txt'), 'base\n')
  await git.stage(repo, ['x.txt'])
  await git.commit(repo, 'base', false)
  await git.createBranch(repo, 'other', 'HEAD', true)
  writeFileSync(join(repo, 'x.txt'), 'other\n')
  await git.stage(repo, ['x.txt'])
  await git.commit(repo, 'other', false)
  await git.checkout(repo, 'main')
  writeFileSync(join(repo, 'x.txt'), 'mine\n')
  await git.stage(repo, ['x.txt'])
  await git.commit(repo, 'mine', false)

  const msg = await git.merge(repo, 'other', false)
  assert.match(msg, /conflict/i)
  const st = await git.status(repo)
  assert.equal(st.operation, 'merge')
  assert.equal(st.files[0].conflicted, true)

  await git.resolveConflict(repo, 'x.txt', 'theirs')
  await git.continueOperation(repo)
  assert.equal((await git.status(repo)).operation, null)
  assert.equal(readFileSync(join(repo, 'x.txt'), 'utf8'), 'other\n')
})

test('remotes, push, stash, tags', async () => {
  const bare = mkdtempSync(join(tmpdir(), 'squidgit-bare-'))
  await git.run(bare, ['init', '-q', '--bare'])
  const repo = await newRepo()
  writeFileSync(join(repo, 'r.txt'), 'r\n')
  await git.stage(repo, ['r.txt'])
  await git.commit(repo, 'r', false)
  await git.addRemote(repo, 'origin', bare)
  await git.addRemote(repo, 'backup', bare)
  assert.equal((await git.remotes(repo)).length, 2)
  await git.push(repo, 'origin', 'main', { force: false, setUpstream: true })
  await git.fetch(repo, null, true)
  const br = await git.branches(repo)
  assert.ok(br.some((b) => b.remote === 'origin' && b.shortName === 'main'))
  assert.equal(br.find((b) => b.name === 'main')?.upstream, 'origin/main')

  writeFileSync(join(repo, 'r.txt'), 'changed\n')
  await git.stashSave(repo, 'wip', false)
  assert.equal((await git.stashes(repo))[0].message.includes('wip'), true)
  await git.stashApply(repo, 0, true)
  assert.equal(readFileSync(join(repo, 'r.txt'), 'utf8'), 'changed\n')

  await git.createTag(repo, 'v1.0', 'HEAD', 'release')
  const tags = await git.tags(repo)
  assert.equal(tags[0].name, 'v1.0')
  assert.equal(tags[0].hash, (await git.log(repo, 1))[0].hash)
})

test('remote url parsing', () => {
  assert.deepEqual(parseRemoteUrl('git@github.com:mez/app.git'), { host: 'github.com', path: 'mez/app' })
  assert.deepEqual(parseRemoteUrl('https://gitlab.company.co.th/group/sub/app.git'), {
    host: 'gitlab.company.co.th',
    path: 'group/sub/app'
  })
  assert.deepEqual(parseRemoteUrl('ssh://git@gitlab.com:2222/g/p.git'), { host: 'gitlab.com', path: 'g/p' })
})
