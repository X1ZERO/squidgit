// Stand-in for src/main/git.ts that runs the Rust port (src-tauri/src/git.rs) through the
// git_rpc example, so the existing tests check the Rust code. Loaded by tests/rust/hooks.mjs.
import { spawn, execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const root = join(import.meta.dirname, '../..')
const targetDir = process.env.CARGO_TARGET_DIR ?? join(root, 'src-tauri/target')
const exe = join(targetDir, 'debug/examples', process.platform === 'win32' ? 'git_rpc.exe' : 'git_rpc')

if (!process.env.SQUIDGIT_RPC_BUILT) {
  execFileSync('cargo', ['build', '-q', '--example', 'git_rpc'], { cwd: join(root, 'src-tauri'), stdio: 'inherit' })
  process.env.SQUIDGIT_RPC_BUILT = '1'
}

const child = spawn(exe, [], { stdio: ['pipe', 'pipe', 'inherit'] })
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
let nextId = 1
// let the test process exit while the bridge idles; ref it only while calls are in flight
const idle = () => {
  child.unref()
  ;(child.stdout as unknown as { unref(): void }).unref()
  ;(child.stdin as unknown as { unref(): void }).unref()
}
const busy = () => {
  child.ref()
  ;(child.stdout as unknown as { ref(): void }).ref()
  ;(child.stdin as unknown as { ref(): void }).ref()
}
idle()
createInterface({ input: child.stdout }).on('line', (line) => {
  const msg = JSON.parse(line) as { id: number; ok?: unknown; err?: string }
  const p = pending.get(msg.id)
  if (!p) return
  pending.delete(msg.id)
  if (!pending.size) idle()
  if ('err' in msg) p.reject(new Error(msg.err))
  else p.resolve(msg.ok ?? undefined)
})

function call(method: string, args: unknown[]): Promise<any> {
  const id = nextId++
  // JSON has no undefined: undefined arguments become null, which the Rust side treats as "not given"
  // tests switch these on and off while running; the bridge applies them before each call
  const env = Object.fromEntries(FORWARDED_ENV.map((k) => [k, process.env[k] ?? null]))
  const line = JSON.stringify({ id, method, env, args: args.map((a) => (a === undefined ? null : a)) })
  return new Promise((resolve, reject) => {
    if (!pending.size) busy()
    pending.set(id, { resolve, reject })
    child.stdin.write(line + '\n')
  })
}

const FORWARDED_ENV = ['SQUIDGIT_WSL_EXE', 'SQUIDGIT_TEST_WSL_ROOT', 'FAKE_WSL_LOG']

const fn =
  (method: string) =>
  (...args: unknown[]) =>
    call(method, args)

export const run = fn('run')
export const repoRoot = fn('repoRoot')
export const init = fn('init')
export const clone = fn('clone')
export const hasHead = fn('hasHead')
export const currentOperation = fn('currentOperation')
export const log = fn('log')
export const commitDetails = fn('commitDetails')
export const diff = fn('diff')
export const status = fn('status')
export const remotes = fn('remotes')
export const branches = fn('branches')
export const stashes = fn('stashes')
export const tags = fn('tags')
export const lastCommitMessage = fn('lastCommitMessage')
export const stage = fn('stage')
export const unstage = fn('unstage')
export const discard = fn('discard')
export const resolveConflict = fn('resolveConflict')
export const applyPatch = fn('applyPatch')
export const commit = fn('commit')
export const checkout = fn('checkout')
export const checkoutRemoteBranch = fn('checkoutRemoteBranch')
export const createBranch = fn('createBranch')
export const deleteBranch = fn('deleteBranch')
export const deleteRemoteBranch = fn('deleteRemoteBranch')
export const renameBranch = fn('renameBranch')
export const setUpstream = fn('setUpstream')
export const moveBranch = fn('moveBranch')
export const merge = fn('merge')
export const rebase = fn('rebase')
export const mergeInto = fn('mergeInto')
export const rebaseBranch = fn('rebaseBranch')
export const cherryPick = fn('cherryPick')
export const revert = fn('revert')
export const reset = fn('reset')
export const continueOperation = fn('continueOperation')
export const abortOperation = fn('abortOperation')
export const fetch = fn('fetch')
export const pull = fn('pull')
export const push = fn('push')
export const addRemote = fn('addRemote')
export const removeRemote = fn('removeRemote')
export const renameRemote = fn('renameRemote')
export const setRemoteUrl = fn('setRemoteUrl')
export const stashSave = fn('stashSave')
export const stashApply = fn('stashApply')
export const stashDrop = fn('stashDrop')
export const createTag = fn('createTag')
export const deleteTag = fn('deleteTag')
export const pushTag = fn('pushTag')
export const fetchAndCheckout = fn('fetchAndCheckout')
export const worktrees = fn('worktrees')
export const addWorktree = fn('addWorktree')
export const removeWorktree = fn('removeWorktree')
export const lockWorktree = fn('lockWorktree')
export const pruneWorktrees = fn('pruneWorktrees')
export const fileHistory = fn('fileHistory')
export const blame = fn('blame')
export const listTree = fn('listTree')
export const readWorkingFile = fn('readWorkingFile')
export const conflictFile = fn('conflictFile')
export const saveResolution = fn('saveResolution')
export const restartConflict = fn('restartConflict')
export const resolveDelete = fn('resolveDelete')
export const hasSubmodules = fn('hasSubmodules')
export const submodules = fn('submodules')
export const submoduleUpdate = fn('submoduleUpdate')
export const syncSubmodulesAfterChange = fn('syncSubmodulesAfterChange')
export const submoduleDiff = fn('submoduleDiff')
export const listFiles = fn('listFiles')
export const fileAt = fn('fileAt')
export const searchChanges = fn('searchChanges')

// git.ts's synchronous helpers stay TypeScript here (a sync bridge call isn't worth it);
// their Rust versions have their own unit tests in src-tauri.
export { repoNameFromUrl, wslEnv, fsPath, fromGit, toGit, repoJoin } from '../../src/main/git.ts'

/** Hooks the TS version exposes; the Rust side takes no TS callbacks. */
export function setProgressSink() {}
export function setAuthResolver() {}
