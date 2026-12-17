import { useEffect, useState } from 'react'
import type { ThemePref } from '@shared/types'
import { paletteVars, type Palette } from '@shared/palette'

export type ThemeName = 'light' | 'dark' | 'dark-plain'

export const THEMES: { id: ThemeName; label: string }[] = [
  { id: 'light', label: 'Pastel light' },
  { id: 'dark', label: 'Pastel dark' },
  { id: 'dark-plain', label: 'Dark' }
]

let current: ThemePref = 'light'
const media = window.matchMedia('(prefers-color-scheme: dark)')

function resolve(pref: ThemePref): ThemeName {
  return pref === 'system' ? (media.matches ? 'dark' : 'light') : pref
}

/** Apply a theme to the whole window. Both dark themes share data-theme="dark";
 *  the plain one adds data-palette="plain" on top. */
export function applyTheme(pref: ThemePref) {
  current = pref
  const t = resolve(pref)
  const root = document.documentElement
  root.dataset.theme = t === 'light' ? 'light' : 'dark'
  if (t === 'dark-plain') root.dataset.palette = 'plain'
  else delete root.dataset.palette
  window.dispatchEvent(new CustomEvent('squidgit:theme', { detail: t }))
}

let paletteKeys: string[] = []

/** Apply custom colours on top of the theme (empty palette = the theme's own colours). */
export function applyPalette(p: Palette) {
  const style = document.documentElement.style
  for (const k of paletteKeys) style.removeProperty(k)
  const vars = paletteVars(p)
  for (const [k, v] of Object.entries(vars)) style.setProperty(k, v)
  paletteKeys = Object.keys(vars)
}

media.addEventListener('change', () => current === 'system' && applyTheme('system'))

export const isDark = () => document.documentElement.dataset.theme === 'dark'
export const currentThemePref = () => current

function resolvedNow(): ThemeName {
  const r = document.documentElement
  return r.dataset.theme !== 'dark' ? 'light' : r.dataset.palette === 'plain' ? 'dark-plain' : 'dark'
}

/** Current theme; re-renders the caller when it changes (graph and blame colours). */
export function useTheme(): ThemeName {
  const [t, setT] = useState<ThemeName>(resolvedNow)
  useEffect(() => {
    const on = (e: Event) => setT((e as CustomEvent<ThemeName>).detail)
    window.addEventListener('squidgit:theme', on)
    return () => window.removeEventListener('squidgit:theme', on)
  }, [])
  return t
}
