import { ICON_SVG, MARK_SVG } from '../lib/logo'

/** The Squidgit mascot: a squid peeking over a code window. */
export function SquidMark({ className = '', icon = false }: { className?: string; icon?: boolean }) {
  return <span className={`squid-mark ${className}`} dangerouslySetInnerHTML={{ __html: icon ? ICON_SVG : MARK_SVG }} />
}

export function Wordmark() {
  return (
    <span className="logo">
      <SquidMark />
      <span>
        Squid<span className="logo-git">git</span>
      </span>
    </span>
  )
}
