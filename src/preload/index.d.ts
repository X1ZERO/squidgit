import type { Api } from '../shared/api'

declare global {
  interface Window {
    api: Api
    platform: string
    onZoom: (cb: (percent: number) => void) => () => void
    onZoom: (cb: (percent: number) => void) => () => void
  }
}

export {}
