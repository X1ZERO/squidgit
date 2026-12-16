/** Which zoom shortcut (if any) a key press is.
 *  Uses the physical key (code) so it works with any keyboard layout, e.g. Thai Kedmanee,
 *  where the "=" and "-" keys type Thai letters. */
export interface KeyInput {
  type: string
  key: string
  code: string
  control: boolean
  meta: boolean
  alt: boolean
}

export function zoomAction(input: KeyInput, platform: string): 'in' | 'out' | 'reset' | null {
  if (input.type !== 'keyDown' || input.alt) return null
  const mod = platform === 'darwin' ? input.meta : input.control
  if (!mod) return null
  const { key, code } = input
  if (code === 'Equal' || code === 'NumpadAdd' || key === '+' || key === '=') return 'in'
  if (code === 'Minus' || code === 'NumpadSubtract' || key === '-' || key === '_') return 'out'
  if (code === 'Digit0' || code === 'Numpad0' || key === '0') return 'reset'
  return null
}

export const ZOOM_MIN = -3
export const ZOOM_MAX = 4
export const ZOOM_STEP = 0.5
/** Electron zoom level → percent (each level is 20%). */
export const zoomPercent = (level: number) => Math.round(Math.pow(1.2, level) * 100)
