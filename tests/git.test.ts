import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir as osTmpdir } from 'node:os'
import { realpathSync } from 'node:fs'
// real path: macOS /var -> /private/var, Windows 8.3 names like RUNNER~1
const tmpdir = () => realpathSync.native(osTmpdir())
import { join } from 'node:path'
import * as git from './rust/git.ts'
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

test('a merge always makes a commit that names both branches', async () => {
  const repo = await newRepo()
  writeFileSync(join(repo, 'a.txt'), 'one\n')
  await git.stage(repo, ['a.txt'])
  await git.commit(repo, 'first', false)
  await git.createBranch(repo, 'feature/x', 'HEAD', true)
  writeFileSync(join(repo, 'b.txt'), 'b\n')
  await git.stage(repo, ['b.txt'])
  await git.commit(repo, 'feature work', false)
  await git.run(repo, ['tag', 'v1'])
  // main has nothing new, so git alone would just fast-forward
  await git.checkout(repo, 'main')
  await git.merge(repo, 'feature/x', true)
  const head = async () => (await git.run(repo, ['log', '-1', '--format=%s|%p'])).trim().split('|')
  let [subject, parents] = await head()
  assert.equal(subject, "Merge branch 'feature/x' into main")
  assert.equal(parents.split(' ').length, 2, 'a merge commit, not a fast-forward')

  // other kinds of ref, and the drag-and-drop merge that checks out the target first
  await git.createBranch(repo, 'release', 'HEAD~1', false)
  await git.mergeInto(repo, 'v1', 'release', true)
  ;[subject, parents] = await head()
  assert.equal(subject, "Merge tag 'v1' into release")
  assert.equal(parents.split(' ').length, 2)
  assert.equal((await git.status(repo)).branch, 'release')
})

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

test('auto-stash: carry and keep modes', async () => {
  const repo = await newRepo()
  writeFileSync(join(repo, 'a.txt'), 'a\n')
  writeFileSync(join(repo, 'b.txt'), 'b\n')
  await git.stage(repo, ['a.txt', 'b.txt'])
  await git.commit(repo, 'init', false)
  await git.createBranch(repo, 'other', 'HEAD', false)

  // off: git refuses nothing here because changes don't conflict, they just come along
  // carry: changes follow you
  writeFileSync(join(repo, 'a.txt'), 'changed\n')
  const msg = await git.checkout(repo, 'other', 'carry')
  assert.match(msg, /came with you/)
  assert.equal((await git.status(repo)).branch, 'other')
  assert.equal(readFileSync(join(repo, 'a.txt'), 'utf8'), 'changed\n')
  assert.equal((await git.stashes(repo)).length, 0)

  // keep: changes stay parked on "other" and come back when we return
  const m2 = await git.checkout(repo, 'main', 'keep')
  assert.match(m2, /parked on other/)
  assert.equal(readFileSync(join(repo, 'a.txt'), 'utf8'), 'a\n')
  assert.equal((await git.stashes(repo)).length, 1)
  const m3 = await git.checkout(repo, 'other', 'keep')
  assert.match(m3, /Restored/)
  assert.equal(readFileSync(join(repo, 'a.txt'), 'utf8'), 'changed\n')
  assert.equal((await git.stashes(repo)).length, 0)
})

test('auto-stash: checkout that would overwrite changes', async () => {
  const repo = await newRepo()
  writeFileSync(join(repo, 'f.txt'), 'base\n')
  await git.stage(repo, ['f.txt'])
  await git.commit(repo, 'base', false)
  await git.createBranch(repo, 'other', 'HEAD', true)
  writeFileSync(join(repo, 'f.txt'), 'other\n')
  await git.stage(repo, ['f.txt'])
  await git.commit(repo, 'other', false)
  await git.checkout(repo, 'main')
  writeFileSync(join(repo, 'f.txt'), 'local edit\n')
  // plain git refuses
  await assert.rejects(git.checkout(repo, 'other', 'off'))
  // keep mode parks the edit and switches
  await git.checkout(repo, 'other', 'keep')
  assert.equal(readFileSync(join(repo, 'f.txt'), 'utf8'), 'other\n')
  await git.checkout(repo, 'main', 'keep')
  assert.equal(readFileSync(join(repo, 'f.txt'), 'utf8'), 'local edit\n')
})

test('worktrees', async () => {
  const repo = await newRepo()
  writeFileSync(join(repo, 'a.txt'), 'a\n')
  await git.stage(repo, ['a.txt'])
  await git.commit(repo, 'init', false)
  const wtPath = join(repo + '-wt', 'task-1')
  const created = await git.addWorktree(repo, wtPath, { branch: 'task-1', newBranch: true, startPoint: 'HEAD' })
  let list = await git.worktrees(repo)
  assert.equal(list.length, 2)
  assert.equal(list[0].main, true)
  assert.equal(list[0].current, true)
  assert.equal(list[1].branch, 'task-1')
  const br = await git.branches(repo)
  assert.equal(br.find((b) => b.name === 'task-1')?.worktreePath, created)
  assert.equal((await git.worktrees(created)).find((w) => w.current)?.branch, 'task-1')
  await git.lockWorktree(repo, created, true)
  assert.equal((await git.worktrees(repo))[1].locked, true)
  await git.lockWorktree(repo, created, false)
  await git.removeWorktree(repo, created, false)
  list = await git.worktrees(repo)
  assert.equal(list.length, 1)
})

test('multi cherry-pick, revert, move branch', async () => {
  const repo = await newRepo()
  writeFileSync(join(repo, 'a.txt'), '1\n')
  await git.stage(repo, ['a.txt'])
  await git.commit(repo, 'c1', false)
  await git.createBranch(repo, 'feat', 'HEAD', true)
  for (const n of ['x', 'y']) {
    writeFileSync(join(repo, n + '.txt'), n)
    await git.stage(repo, [n + '.txt'])
    await git.commit(repo, 'add ' + n, false)
  }
  const [y, x] = await git.log(repo, 2)
  await git.checkout(repo, 'main')
  await git.cherryPick(repo, [x.hash, y.hash])
  const log = await git.log(repo, 3)
  assert.deepEqual(log.filter((c) => c.refs.some((r) => r.includes('main'))).map((c) => c.subject), ['add y'])
  await git.revert(repo, [(await git.log(repo, 1))[0].hash])
  assert.equal((await git.status(repo)).files.length, 0)
  await git.moveBranch(repo, 'feat', 'main')
  const br = await git.branches(repo)
  assert.equal(br.find((b) => b.name === 'feat')?.hash, br.find((b) => b.name === 'main')?.hash)
})

test('detective: history across renames, blame, pickaxe', async () => {
  const repo = await newRepo()
  writeFileSync(join(repo, 'old.txt'), 'hello\n')
  await git.stage(repo, ['old.txt'])
  await git.commit(repo, 'create', false)
  await git.run(repo, ['mv', 'old.txt', 'new.txt'])
  await git.commit(repo, 'rename', false)
  writeFileSync(join(repo, 'new.txt'), 'hello\nSECRET_TOKEN=1\n')
  await git.stage(repo, ['new.txt'])
  await git.commit(repo, 'add token', false)

  const h = await git.fileHistory(repo, 'new.txt', 50)
  assert.deepEqual(h.map((e) => e.commit.subject), ['add token', 'rename', 'create'])
  assert.equal(h[1].status, 'R')
  assert.equal(h[1].oldPath, 'old.txt')
  assert.equal(h[2].path, 'old.txt')

  const b = await git.blame(repo, 'new.txt', null)
  assert.equal(b.length, 2)
  assert.equal(b[1].summary, 'add token')
  assert.equal(b[0].summary, 'create')

  const found = await git.searchChanges(repo, 'SECRET_TOKEN', false, null, 50)
  assert.deepEqual(found.map((c) => c.subject), ['add token'])
  assert.equal(await git.fileAt(repo, h[2].commit.hash, 'old.txt'), 'hello\n')
})

test('clone creates nested folders', async () => {
  const src = await newRepo()
  writeFileSync(join(src, 'a.txt'), 'a')
  await git.stage(src, ['a.txt'])
  await git.commit(src, 'a', false)
  const target = join(mkdtempSync(join(tmpdir(), 'squidgit-c-')), 'host', 'owner', 'proj')
  await git.clone(src, target)
  assert.equal((await git.log(target, 5)).length, 1)
  assert.equal(await git.repoNameFromUrl('git@github.com:mez/my-app.git'), 'my-app')
  assert.equal(await git.repoNameFromUrl('https://gitlab.com/g/sub/x/'), 'x')
})

test('WSL2 repos run through wsl.exe with translated paths', { skip: process.platform === 'win32' ? 'fake wsl.exe is a node script' : false }, async () => {
  // path parsing itself is unit-tested in src-tauri/src/paths.rs; this builds test paths
  const toUnc = (distro: string, linux: string) => `\\\\wsl.localhost\\${distro}${linux.replace(/\/+$/, '').replace(/\//g, '\\')}`
  assert.equal(toUnc('Ubuntu', '/home/mez/'), '\\\\wsl.localhost\\Ubuntu\\home\\mez')
  assert.equal(await git.wslEnv('FOO/p', ['GIT_EDITOR', 'FOO']), 'FOO/p:GIT_EDITOR')

  const log = join(mkdtempSync(join(tmpdir(), 'squidgit-wsllog-')), 'calls.txt')
  process.env.SQUIDGIT_WSL_EXE = join(process.cwd(), 'tests', 'fake-wsl.mjs')
  process.env.SQUIDGIT_TEST_WSL_ROOT = '/'
  process.env.FAKE_WSL_LOG = log
  try {
    // a repo that lives "inside the distro"
    const linuxDir = await newRepo()
    const repo = toUnc('Ubuntu', linuxDir)
    assert.equal(await git.repoRoot(repo), repo)

    writeFileSync(join(linuxDir, 'a.txt'), 'a\n')
    assert.equal((await git.status(repo)).files[0].untracked, true)
    assert.match(await git.diff(repo, { path: 'a.txt', untracked: true }), /\+a/)
    await git.stage(repo, ['a.txt'])
    await git.commit(repo, 'from windows via wsl', false)
    assert.equal((await git.log(repo, 5))[0].subject, 'from windows via wsl')

    // worktrees come back as \\wsl.localhost paths and can be removed by that path
    const wt = toUnc('Ubuntu', linuxDir + '-wt/feature')
    const created = await git.addWorktree(repo, wt, { branch: 'feature', newBranch: true, startPoint: 'HEAD' })
    assert.equal(created, wt)
    const list = await git.worktrees(repo)
    assert.deepEqual(list.map((w) => w.path), [repo, wt])
    assert.equal((await git.branches(repo)).find((b) => b.name === 'feature')?.worktreePath, wt)
    await git.removeWorktree(repo, wt, false)

    // operations that inspect .git files through the share
    writeFileSync(join(linuxDir, 'junk.txt'), 'x')
    await git.discard(repo, [], ['junk.txt'])
    assert.equal((await git.status(repo)).files.length, 0)
    await assert.rejects(git.discard(repo, [], ['../escape']))

    // clone into a distro path, creating the folders
    const target = toUnc('Ubuntu', join(mkdtempSync(join(tmpdir(), 'squidgit-wslc-')), 'org', 'proj'))
    await git.clone(linuxDir, target)
    assert.equal((await git.log(target, 1))[0].subject, 'from windows via wsl')

    assert.match(readFileSync(log, 'utf8'), /^Ubuntu \//m)
  } finally {
    delete process.env.SQUIDGIT_WSL_EXE
    delete process.env.SQUIDGIT_TEST_WSL_ROOT
    delete process.env.FAKE_WSL_LOG
  }
})

test('listTree and readWorkingFile show every project file', async () => {
  const { mkdtempSync, writeFileSync, mkdirSync } = await import('node:fs')
    const { join } = await import('node:path')
  const { execFileSync } = await import('node:child_process')
  const git = await import('./rust/git.ts')
  const dir = mkdtempSync(join(tmpdir(), 'sq-tree-'))
  const run = (...a: string[]) => execFileSync('git', a, { cwd: dir })
  run('init', '-q', '-b', 'main')
  mkdirSync(join(dir, 'src/deep'), { recursive: true })
  writeFileSync(join(dir, 'src/deep/a.ts'), 'export const a = 1\n')
  writeFileSync(join(dir, 'logo.bin'), Buffer.from([0, 1, 2, 3]))
  run('add', '-A')
  run('-c', 'user.name=T', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'one')
  const tree = await git.listTree(dir, 'HEAD')
  assert.deepEqual(tree.sort(), ['logo.bin', 'src/deep/a.ts'])
  const txt = await git.readWorkingFile(dir, 'src/deep/a.ts')
  assert.equal(txt.text, 'export const a = 1\n')
  const bin = await git.readWorkingFile(dir, 'logo.bin')
  assert.equal(bin.binary, true)
  assert.equal(bin.text, null)
})
