import { useEffect, useState } from 'react'
import type { ThemePref } from '@shared/types'

let current: ThemePref = 'light'
const media = window.matchMedia('(prefers-color-scheme: dark)')

function resolve(pref: ThemePref): 'light' | 'dark' {
  return pref === 'system' ? (media.matches ? 'dark' : 'light') : pref
}

/** Apply the pastel light or dark theme to the whole window. */
export function applyTheme(pref: ThemePref) {
  current = pref
  const t = resolve(pref)
  document.documentElement.dataset.theme = t
  window.dispatchEvent(new CustomEvent('squidgit:theme', { detail: t }))
}

media.addEventListener('change', () => current === 'system' && applyTheme('system'))

export const isDark = () => document.documentElement.dataset.theme === 'dark'

/** Current resolved theme; re-renders the caller when it changes (graph and blame colours). */
export function useTheme(): string {
  const [t, setT] = useState(document.documentElement.dataset.theme ?? 'light')
  useEffect(() => {
    const on = (e: Event) => setT((e as CustomEvent<string>).detail)
    window.addEventListener('squidgit:theme', on)
    return () => window.removeEventListener('squidgit:theme', on)
  }, [])
  return t
}
