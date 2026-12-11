import { useMemo } from 'react'
import { AVATAR_SVG, ICON_SVG, MARK_CALM_SVG, MARK_SVG } from '../lib/logo'

let seq = 0

/** The Squidgit mascot: a lavender squid waving over a code laptop. */
export function SquidMark({ className = '', icon = false, calm = false }: { className?: string; icon?: boolean; calm?: boolean }) {
  const html = useMemo(() => {
    const uid = `sq${++seq}`
    return (icon ? ICON_SVG : calm ? MARK_CALM_SVG : MARK_SVG).replace(/UID/g, uid)
  }, [icon, calm])
  return <span className={`squid-mark ${className}`} dangerouslySetInnerHTML={{ __html: html }} />
}

export function Wordmark({ tagline = false }: { tagline?: boolean }) {
  return (
    <span className="logo">
      <SquidMark />
      <span className="logo-words">
        <span>
          Squid<span className="logo-git">git</span>
        </span>
        {tagline && <span className="logo-tagline">Git made friendly</span>}
      </span>
    </span>
  )
}

/** The mascot in a round badge (a mini app icon), used as the commit author avatar. */
export function SquidAvatar({ color, size = 30 }: { color: string; size?: number }) {
  const html = useMemo(() => AVATAR_SVG.replace(/UID/g, `av${++seq}`).replace(/RINGCOLOR/g, color), [color])
  return <span className="squid-avatar" style={{ width: size, height: size }} dangerouslySetInnerHTML={{ __html: html }} />
}
