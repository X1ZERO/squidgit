import { useEffect, useState } from 'react'
import { api } from './repo'
import { SquidAvatar } from '../components/Logo'

/** Distinct pastels, ordered so neighbours differ strongly (lilac, mint, pink, sky, butter, ...). */
const PASTELS = ['#b9a0ff', '#8fe3c0', '#ff9cc8', '#8ecbff', '#ffd27a', '#e0a8ff', '#7fdfe6', '#ffb49a', '#c5e88a', '#f7b0e0', '#a8b8ff', '#ffc4a8']
const assigned = new Map<string, string>()

/**
 * Colour per author. Colours are handed out in the order authors first appear
 * (newest commits first), so the people in one repo never share a colour
 * until there are more of them than colours.
 */
export function authorColor(nameOrEmail: string): string {
  const key = nameOrEmail.trim().toLowerCase()
  let c = assigned.get(key)
  if (!c) {
    c = PASTELS[assigned.size % PASTELS.length]
    assigned.set(key, c)
  }
  return c
}

export function initials(name: string): string {
  const words = name.replace(/[<>()[\]"']/g, ' ').split(/[\s._-]+/).filter(Boolean)
  if (!words.length) return '?'
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()
  return (words[0][0] + words[words.length - 1][0]).toUpperCase()
}

// ---- photo cache shared by every avatar in the window, fetched in batches
const photos = new Map<string, string | null>()
const listeners = new Set<() => void>()
let queue = new Set<string>()
let timer: ReturnType<typeof setTimeout> | null = null

function request(email: string) {
  const e = email.trim().toLowerCase()
  if (!e || photos.has(e) || queue.has(e)) return
  queue.add(e)
  if (timer) return
  timer = setTimeout(async () => {
    const batch = [...queue]
    queue = new Set()
    timer = null
    for (const e of batch) photos.set(e, null) // don't ask twice while loading
    try {
      const res = await api.avatars(batch)
      for (const [k, v] of Object.entries(res)) photos.set(k, v)
    } catch {
      /* offline: keep initials */
    }
    listeners.forEach((l) => l())
  }, 60)
}

/** Clear the cache, e.g. after the "author photos" setting changes. */
export function resetAuthorPhotos() {
  photos.clear()
  listeners.forEach((l) => l())
}

function usePhoto(email: string): string | null {
  const [, force] = useState(0)
  useEffect(() => {
    // also ask again after resetAuthorPhotos() emptied the cache (photos switched back on)
    const l = () => {
      request(email)
      force((n) => n + 1)
    }
    listeners.add(l)
    request(email)
    return () => {
      listeners.delete(l)
    }
  }, [email])
  return photos.get(email.trim().toLowerCase()) ?? null
}

/**
 * Who made a commit, at a glance: their photo (Gravatar / GitHub) when one
 * exists, else coloured initials. `mascot` shows the Squidgit badge instead of
 * initials when there is no photo (used in the commit details panel).
 */
export function AuthorAvatar({
  name,
  email,
  size = 22,
  ring,
  mascot = false
}: {
  name: string
  email: string
  size?: number
  ring?: string
  mascot?: boolean
}) {
  const photo = usePhoto(email)
  const color = authorColor(email || name)
  if (!photo && mascot) return <SquidAvatar color={color} size={size} />
  return (
    <span
      className="author-av"
      title={`${name} <${email}>`}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(8, Math.round(size * 0.42)),
        background: photo ? undefined : color,
        // gap + coloured ring, thinner on the small graph-node avatars
        boxShadow: ring ? (size <= 16 ? `0 0 0 1.5px var(--bg2), 0 0 0 3px ${ring}` : `0 0 0 2px var(--bg2), 0 0 0 ${size > 26 ? 4 : 3.5}px ${ring}`) : undefined
      }}
    >
      {photo ? <img src={photo} alt="" draggable={false} /> : initials(name)}
    </span>
  )
}
