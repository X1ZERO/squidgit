/**
 * Author photos for the commit graph: Gravatar (by email hash) or the GitHub
 * avatar for GitHub "noreply" commit emails. Results (including "no photo")
 * are cached on disk so each email is looked up at most once a week.
 */
import { app } from 'electron'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const WEEK = 7 * 24 * 3600 * 1000
const memory = new Map<string, string | null>()
const pending = new Map<string, Promise<string | null>>()

const dir = () => {
  const d = join(app.getPath('userData'), 'avatars')
  mkdirSync(d, { recursive: true })
  return d
}

function urlsFor(email: string): string[] {
  const e = email.trim().toLowerCase()
  const urls: string[] = []
  // 12345+name@users.noreply.github.com or name@users.noreply.github.com
  const gh = /^(?:(\d+)\+)?([^@]+)@users\.noreply\.github\.com$/.exec(e)
  if (gh) urls.push(gh[1] ? `https://avatars.githubusercontent.com/u/${gh[1]}?s=96` : `https://github.com/${gh[2]}.png?size=96`)
  urls.push(`https://www.gravatar.com/avatar/${createHash('md5').update(e).digest('hex')}?s=96&d=404`)
  return urls
}

async function download(url: string): Promise<string | null> {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), 5000)
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'Squidgit' } })
    if (!res.ok) return null
    const type = res.headers.get('content-type') ?? 'image/png'
    if (!type.startsWith('image/')) return null
    const buf = Buffer.from(await res.arrayBuffer())
    return `data:${type};base64,${buf.toString('base64')}`
  } catch {
    return null
  } finally {
    clearTimeout(t)
  }
}

async function lookup(email: string): Promise<string | null> {
  const key = createHash('sha1').update(email.trim().toLowerCase()).digest('hex')
  const file = join(dir(), key + '.txt')
  if (existsSync(file) && Date.now() - statSync(file).mtimeMs < WEEK) {
    const v = readFileSync(file, 'utf8')
    return v === 'none' ? null : v
  }
  let found: string | null = null
  for (const u of urlsFor(email)) {
    found = await download(u)
    if (found) break
  }
  writeFileSync(file, found ?? 'none')
  return found
}

/** Photos for the given emails (data: URLs), null where none exists. */
export async function avatars(emails: string[]): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {}
  const todo = [...new Set(emails.filter(Boolean).map((e) => e.trim().toLowerCase()))]
  let i = 0
  await Promise.all(
    Array.from({ length: Math.min(4, todo.length) }, async () => {
      while (i < todo.length) {
        const e = todo[i++]
        if (memory.has(e)) {
          out[e] = memory.get(e)!
          continue
        }
        let p = pending.get(e)
        if (!p) {
          p = lookup(e).catch(() => null)
          pending.set(e, p)
        }
        const v = await p
        pending.delete(e)
        memory.set(e, v)
        out[e] = v
      }
    })
  )
  return out
}
