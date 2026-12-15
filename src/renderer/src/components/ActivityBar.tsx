import { useEffect, useRef, useState } from 'react'
import type { GitProgress } from '@shared/types'
import { SquidMark } from './Logo'

/** git's phase names, said more plainly */
const PHASES: Record<string, string> = {
  Connecting: 'Connecting to the server',
  'Enumerating objects': 'Counting changes',
  'Counting objects': 'Counting changes',
  'Compressing objects': 'Packing changes',
  'Writing objects': 'Uploading',
  'Receiving objects': 'Downloading',
  'Resolving deltas': 'Unpacking',
  'Updating files': 'Updating files',
  'Checking out files': 'Updating files',
  'Packing on the server': 'Server is packing changes',
  Finishing: 'Finishing up'
}

/** Hook: git progress for one repo (fetch/pull/push) or clone target. */
export function useGitProgress(key: string | null): GitProgress | null {
  const [p, setP] = useState<GitProgress | null>(null)
  useEffect(() => {
    if (!key) return
    setP(null)
    return window.onGitProgress?.((k, prog) => {
      if (k === key) setP(prog)
    })
  }, [key])
  return p
}

interface Props {
  /** what's running, e.g. "Fetching all remotes"; null hides the bar */
  label: string | null
  progress: GitProgress | null
}

export function ActivityBar({ label, progress }: Props) {
  const [shown, setShown] = useState<string | null>(null)
  const [secs, setSecs] = useState(0)
  const started = useRef(0)
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  // keep the bar up briefly after quick actions so it doesn't just flicker
  useEffect(() => {
    clearTimeout(hideTimer.current)
    if (label) {
      if (!shown) started.current = Date.now()
      setShown(label)
    } else if (shown) {
      const left = Math.max(0, 450 - (Date.now() - started.current))
      hideTimer.current = setTimeout(() => setShown(null), left)
    }
    return () => clearTimeout(hideTimer.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [label])

  useEffect(() => {
    if (!shown) return
    setSecs(0)
    const t = setInterval(() => setSecs(Math.floor((Date.now() - started.current) / 1000)), 500)
    return () => clearInterval(t)
  }, [shown])

  if (!shown) return null
  const done = !label
  // a finished phase rolls over to what git does next, so the bar never sits at 100%
  let step: { phase: string; percent: number | null } | null = progress
  if (progress && progress.percent === 100) {
    const up = progress.command === 'push'
    const next: Record<string, string> = {
      'Enumerating objects': 'Counting objects',
      'Counting objects': up ? 'Compressing objects' : 'Packing on the server',
      'Compressing objects': up ? 'Writing objects' : 'Receiving objects',
      'Writing objects': 'Finishing',
      'Receiving objects': 'Resolving deltas',
      'Resolving deltas': 'Finishing',
      'Updating files': 'Finishing'
    }
    step = { phase: next[progress.phase] ?? 'Finishing', percent: null }
  }
  const pct = done ? 100 : step?.percent ?? null
  const phase = done ? 'Done' : step ? (PHASES[step.phase] ?? step.phase) : 'Working'
  return (
    <div className={`activity ${done ? 'done' : ''}`} role="status" aria-live="polite">
      <SquidMark className="activity-squid" calm />
      <div className="activity-text">
        <div className="activity-title">{shown}…</div>
        <div className="activity-sub">
          {phase}
          {pct !== null && !done && <b> · {pct}%</b>}
          {secs >= 2 && !done && <span className="activity-time"> · {secs}s</span>}
        </div>
      </div>
      <div className={`activity-bar ${pct === null ? 'indeterminate' : ''}`}>
        <span style={pct === null ? undefined : { width: `${pct}%` }} />
      </div>
    </div>
  )
}
