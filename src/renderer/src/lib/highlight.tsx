import type { ReactNode } from 'react'

const KEYWORDS = new Set(
  'const let var function return if else for while import export from class new true false null undefined await async def public private static void int string bool echo fn use struct type interface extends implements'.split(' ')
)
const TOKEN = /(\/\/.*$|#.*$|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][\w$]*\b|[{}()[\];,.=<>+\-*/!&|?:])/gm

/** Tiny, language-agnostic highlighter for diff previews: keywords, strings, numbers, comments. */
export function highlight(text: string): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  let i = 0
  for (const m of text.matchAll(TOKEN)) {
    const t = m[0]
    if (m.index! > last) out.push(text.slice(last, m.index))
    let cls = ''
    if (t.startsWith('//') || (t.startsWith('#') && t.length > 1)) cls = 'hl-com'
    else if (/^["'`]/.test(t)) cls = 'hl-str'
    else if (/^\d/.test(t)) cls = 'hl-num'
    else if (KEYWORDS.has(t)) cls = 'hl-kw'
    else if (/^[{}()[\];,.=<>+\-*/!&|?:]$/.test(t)) cls = 'hl-pun'
    else if (/^[A-Z]/.test(t)) cls = 'hl-type'
    out.push(cls ? <span key={i++} className={cls}>{t}</span> : t)
    last = m.index! + t.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}
