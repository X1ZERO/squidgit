#!/usr/bin/env node
// Stand-in for wsl.exe in tests: `fake-wsl -d <distro> --cd <dir> --exec git ...args`.
// The "distro" filesystem is this machine's own filesystem (SQUIDGIT_TEST_WSL_ROOT=/).
import { spawnSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'

const a = process.argv.slice(2)
if (a[0] !== '-d' || a[2] !== '--cd' || a[4] !== '--exec') {
  process.stderr.write('fake-wsl: bad arguments ' + JSON.stringify(a))
  process.exit(2)
}
const [distro, dir, cmd, ...rest] = [a[1], a[3], a[5], ...a.slice(6)]
// real WSL only forwards variables listed in WSLENV
const forwarded = new Set((process.env.WSLENV ?? '').split(':').map((x) => x.split('/')[0]))
for (const k of ['GIT_TERMINAL_PROMPT', 'GIT_EDITOR', 'LC_ALL']) {
  if (!forwarded.has(k)) {
    process.stderr.write(`fake-wsl: ${k} not in WSLENV`)
    process.exit(3)
  }
}
if (process.env.FAKE_WSL_LOG) appendFileSync(process.env.FAKE_WSL_LOG, `${distro} ${dir} ${cmd} ${rest.slice(4, 6).join(' ')}\n`)
const r = spawnSync(cmd, rest, { cwd: dir, stdio: 'inherit', env: process.env })
process.exit(r.status ?? 1)
