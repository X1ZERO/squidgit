// Self-update for unsigned macOS builds: download the release zip, verify it, unpack it
// next to the installed app, and swap the bundles once the app has quit.
// (Files downloaded by the app itself get no quarantine flag, so Gatekeeper lets them run.)
import { app, net } from 'electron'
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { access, mkdir, readdir, rm } from 'node:fs/promises'
import { constants } from 'node:fs'
import { dirname, join } from 'node:path'
import { appBundleOf, assetUrl, canReplaceInPlace, pickMacZip, SWAP_SCRIPT, type UpdateFile } from '../shared/macUpdate.ts'
import { repoUrl } from '../shared/release.ts'

export interface Staged {
  bundle: string
  fresh: string
  stage: string
}

/** The installed bundle if this app can replace itself (not on a disk image, folder writable). */
export async function selfUpdatableBundle(): Promise<string | null> {
  const bundle = appBundleOf(app.getPath('exe'))
  if (!bundle || !canReplaceInPlace(bundle)) return null
  try {
    await access(dirname(bundle), constants.W_OK)
    await access(bundle, constants.W_OK)
    return bundle
  } catch {
    return null
  }
}

const run = (cmd: string, args: string[]) =>
  new Promise<void>((resolve, reject) => execFile(cmd, args, (e, _o, err) => (e ? reject(new Error(String(err || e.message))) : resolve())))

/** Download and unpack the update; resolves with what install() needs. */
export async function download(bundle: string, version: string, files: UpdateFile[], onProgress: (percent: number) => void): Promise<Staged> {
  const file = pickMacZip(files, process.arch)
  if (!file) throw new Error(`This release has no macOS ${process.arch} zip.`)
  // stage next to the app so the final move stays on one volume
  const stage = join(dirname(bundle), '.Squidgit-update')
  await rm(stage, { recursive: true, force: true })
  await mkdir(stage, { recursive: true })
  const zip = join(stage, 'update.zip')

  const res = await net.fetch(assetUrl(repoUrl(), version, file.url))
  if (!res.ok || !res.body) throw new Error(`Download failed (HTTP ${res.status}).`)
  const total = Number(res.headers.get('content-length')) || file.size || 0
  const hash = createHash('sha512')
  const out = createWriteStream(zip)
  let got = 0
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    hash.update(value)
    got += value.length
    if (!out.write(value)) await new Promise((r) => out.once('drain', r))
    if (total) onProgress(Math.min(99, Math.round((got / total) * 100)))
  }
  await new Promise<void>((resolve, reject) => out.end((e?: Error | null) => (e ? reject(e) : resolve())))
  if (hash.digest('base64') !== file.sha512) {
    await rm(stage, { recursive: true, force: true })
    throw new Error('The downloaded update did not match its checksum, so it was not installed.')
  }

  await run('/usr/bin/ditto', ['-x', '-k', zip, stage])
  await rm(zip, { force: true })
  const name = (await readdir(stage)).find((n) => n.endsWith('.app'))
  if (!name) throw new Error('The update zip has no app in it.')
  const fresh = join(stage, name)
  await run('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', fresh]).catch(() => {})
  onProgress(100)
  return { bundle, fresh, stage }
}

/** Quit, let a detached script swap the bundles, and start the new version. */
export function install(s: Staged) {
  spawn('/bin/bash', ['-c', SWAP_SCRIPT, 'squidgit-update', String(process.pid), s.bundle, s.fresh, s.stage], {
    detached: true,
    stdio: 'ignore'
  }).unref()
  app.quit()
}
