import type { Api } from '../shared/api'

declare global {
  interface Window {
    api: Api
    platform: string
    onZoom: (cb: (percent: number) => void) => () => void
    onAppToast: (cb: (t: { text: string; kind: 'info' | 'error' }) => void) => () => void
    onUpdateState: (cb: (s: import('../shared/types').UpdateState) => void) => () => void
    onGitProgress: (cb: (key: string, p: import('../shared/types').GitProgress | null) => void) => () => void
    onZoom: (cb: (percent: number) => void) => () => void
  }
}

export {}
