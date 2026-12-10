import { useMemo } from 'react'
import { ICON_SVG, MARK_CALM_SVG, MARK_SVG } from '../lib/logo'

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

/** A little squid head in the author's colour, used as the commit avatar. */
export function SquidAvatar({ color, size = 30 }: { color: string; size?: number }) {
  return (
    <svg className="squid-avatar" width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <circle cx="20" cy="20" r="19" fill={color} opacity="0.22" />
      <path
        d="M20 6 C24 6 27 10 29 15 C32 14 35 16 34 19 C33 21 31 21 30 21 C30 27 26 31 20 31 C14 31 10 27 10 21 C9 21 7 21 6 19 C5 16 8 14 11 15 C13 10 16 6 20 6 Z"
        fill={color}
        stroke="#2e2660"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <circle cx="16.5" cy="21" r="2.3" fill="#1f1a3d" />
      <circle cx="23.5" cy="21" r="2.3" fill="#1f1a3d" />
      <circle cx="17.3" cy="20.1" r="0.8" fill="#fff" />
      <circle cx="24.3" cy="20.1" r="0.8" fill="#fff" />
      <path d="M18.3 25 Q20 26.6 21.7 25" fill="none" stroke="#1f1a3d" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  )
}
