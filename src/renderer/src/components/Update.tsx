import { useEffect, useState } from 'react'
import { Bug, Download, ExternalLink, RefreshCw, RotateCw, Sparkles } from 'lucide-react'
import type { UpdateState } from '@shared/types'
import { api } from '../lib/repo'
import { SquidMark } from './Logo'

export function useUpdateState(): UpdateState | null {
  const [s, setS] = useState<UpdateState | null>(null)
  useEffect(() => {
    api.updateState().then(setS, () => {})
    return window.onUpdateState?.(setS)
  }, [])
  return s
}

/** Small pill in the title bar when a new version is around. */
export function UpdatePill() {
  const s = useUpdateState()
  if (!s) return null
  if (s.status === 'ready')
    return (
      <button className="update-pill ready" onClick={() => api.installUpdate()} title={`Restart to update to ${s.version}`}>
        <Sparkles size={14} /> Restart to update
      </button>
    )
  if (s.status === 'available')
    return (
      <button className="update-pill" onClick={() => api.installUpdate()} title="Open the download page">
        <Download size={14} /> {s.version} available
      </button>
    )
  if (s.status === 'downloading')
    return (
      <span className="update-pill muted" title={`Downloading ${s.version ?? 'update'}`}>
        <RefreshCw size={13} className="spin" /> Updating {s.percent ?? 0}%
      </span>
    )
  return null
}

function statusText(s: UpdateState): string {
  switch (s.status) {
    case 'disabled':
      return 'Updates are checked only in installed builds (not in development or the portable zip).'
    case 'checking':
      return 'Checking for updates…'
    case 'none':
      return "You're on the latest version."
    case 'available':
      return `Version ${s.version} is available.`
    case 'downloading':
      return `Downloading ${s.version} · ${s.percent ?? 0}%`
    case 'ready':
      return `Version ${s.version} is ready. Restart to finish updating.`
    case 'error':
      return s.error ?? 'Update check failed.'
    default:
      return 'Squidgit checks for updates a few seconds after it starts, then every few hours.'
  }
}

/** Settings → About */
export function AboutPanel(props: { autoUpdate: boolean; onAutoUpdate: (v: boolean) => void }) {
  const s = useUpdateState()
  const [info, setInfo] = useState<Awaited<ReturnType<typeof api.appInfo>> | null>(null)
  useEffect(() => {
    api.appInfo().then(setInfo, () => {})
  }, [])
  return (
    <div className="about">
      <div className="about-head">
        <SquidMark className="about-squid" />
        <div>
          <div className="about-name">Squidgit</div>
          <div className="muted small">
            Version {info?.version ?? '…'} · Electron {info?.electron} · {info?.platform} {info?.arch}
          </div>
        </div>
      </div>

      <div className={`about-update ${s?.status ?? ''}`}>
        <div>{s ? statusText(s) : '…'}</div>
        <div className="about-btns">
          {s?.status === 'ready' && (
            <button className="primary" onClick={() => api.installUpdate()}>
              <RotateCw size={14} /> Restart and update
            </button>
          )}
          {s?.status === 'available' && (
            <button className="primary" onClick={() => api.installUpdate()}>
              <Download size={14} /> Download {s.version}
            </button>
          )}
          <button disabled={!s || s.status === 'disabled' || s.status === 'checking' || s.status === 'downloading'} onClick={() => api.checkForUpdates()}>
            <RefreshCw size={14} /> Check now
          </button>
        </div>
        <label className="check">
          <input type="checkbox" checked={props.autoUpdate} onChange={(e) => props.onAutoUpdate(e.target.checked)} /> Check for updates automatically
        </label>
      </div>

      <div className="about-btns">
        <button onClick={() => api.reportProblem()}>
          <Bug size={14} /> Report a problem
        </button>
        {info && (
          <>
            <button onClick={() => window.open(`${info.repoUrl}/releases`)}>
              <ExternalLink size={14} /> Release notes
            </button>
            <button onClick={() => window.open(info.repoUrl)}>
              <ExternalLink size={14} /> Project page
            </button>
          </>
        )}
      </div>
    </div>
  )
}
