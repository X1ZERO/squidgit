/**
 * Custom colours on top of a theme. Users pick up to four colours; every other shade the
 * UI uses (hover, selection, borders, muted text…) is derived from them, so it stays even.
 */
export interface Palette {
  accent?: string
  /** window background */
  bg?: string
  /** cards, sidebar and panels */
  panel?: string
  text?: string
}

export const PALETTE_KEYS = ['accent', 'bg', 'panel', 'text'] as const

/** One-click accents; they work with every theme. */
export const PRESETS: { id: string; label: string; palette: Palette }[] = [
  { id: 'lavender', label: 'Lavender', palette: {} },
  { id: 'ocean', label: 'Ocean', palette: { accent: '#3b82f6' } },
  { id: 'mint', label: 'Mint', palette: { accent: '#10b981' } },
  { id: 'peach', label: 'Peach', palette: { accent: '#f59e0b' } },
  { id: 'rose', label: 'Rose', palette: { accent: '#e5487f' } },
  { id: 'graphite', label: 'Graphite', palette: { accent: '#64748b' } }
]

const HEX = /^#[0-9a-f]{6}$/i
export const isHex = (v: unknown): v is string => typeof v === 'string' && HEX.test(v)

/** Keep only valid #rrggbb colours (prefs come from a file the user can edit). */
export function sanitizePalette(p: unknown): Palette {
  const out: Palette = {}
  if (p && typeof p === 'object') for (const k of PALETTE_KEYS) if (isHex((p as Palette)[k])) out[k] = (p as Palette)[k]!.toLowerCase()
  return out
}

/** Relative luminance, 0 (black) … 1 (white). */
export function luminance(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}

const mix = (a: string, pa: number, b: string) => `color-mix(in srgb, ${a} ${pa}%, ${b})`

/** CSS variables for a palette. Unset colours leave the theme's own values alone. */
export function paletteVars(p: Palette): Record<string, string> {
  const v: Record<string, string> = {}
  const text = p.text ?? 'var(--text)'
  const panel = p.panel ?? 'var(--bg2)'
  if (p.accent) {
    v['--accent'] = p.accent
    v['--accent-hover'] = mix(p.accent, 85, '#ffffff')
    v['--accent-dim'] = mix(p.accent, 20, panel)
    v['--accent-text'] = mix(p.accent, 75, text)
    v['--on-accent'] = luminance(p.accent) > 0.45 ? '#1d1a33' : '#ffffff'
    v['--sel-bg'] = mix(p.accent, 28, panel)
    v['--hover'] = mix(p.accent, 7, 'transparent')
  }
  if (p.bg) {
    v['--bg'] = p.bg
    v['--bg0'] = mix(p.bg, 92, text)
    v['--glow'] = 'none'
  }
  if (p.panel) {
    v['--bg2'] = p.panel
    v['--bg3'] = mix(p.panel, 94, text)
    v['--bg4'] = mix(p.panel, 86, text)
    v['--line'] = mix(p.panel, 84, text)
  }
  if (p.text) {
    v['--text'] = p.text
    v['--muted'] = mix(p.text, 62, panel)
  }
  return v
}
