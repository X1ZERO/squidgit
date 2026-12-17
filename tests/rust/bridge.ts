// Starts the Rust test bridge (src-tauri/examples/git_rpc.rs) and sends it calls.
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

export function call(method: string, args: unknown[]): Promise<any> {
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

