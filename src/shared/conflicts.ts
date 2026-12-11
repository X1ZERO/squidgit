// Parse a file with git conflict markers into plain and conflicting parts,
// and build the resolved text back from the user's choices.

export interface CommonPart {
  kind: 'common'
  lines: string[]
}
export interface ConflictPart {
  kind: 'conflict'
  ours: string[]
  /** null when the file was written without the common ancestor (merge.conflictStyle=merge) */
  base: string[] | null
  theirs: string[]
  oursLabel: string
  baseLabel: string
  theirsLabel: string
}
export type Part = CommonPart | ConflictPart

export interface Parsed {
  parts: Part[]
  eol: '\n' | '\r\n'
  finalNewline: boolean
  conflicts: number
}

/** What the user picked for one conflict. */
export interface Choice {
  pickA: boolean[]
  pickB: boolean[]
  /** which side comes first when both are used */
  order: 'ab' | 'ba'
  /** hand-edited result; overrides the picks */
  custom: string[] | null
}

const START = /^<{7}(?: (.*))?$/
const BASE = /^\|{7}(?: (.*))?$/
const SEP = /^={7}$/
const END = /^>{7}(?: (.*))?$/

export function parseConflicts(text: string): Parsed {
  const eol: '\n' | '\r\n' = /\r\n/.test(text) ? '\r\n' : '\n'
  const finalNewline = /\r?\n$/.test(text)
  const body = finalNewline ? text.replace(/\r?\n$/, '') : text
  const lines = text === '' ? [] : body.split(/\r?\n/)
  const parts: Part[] = []
  let common: string[] = []
  let conflicts = 0
  const flush = () => {
    if (common.length) parts.push({ kind: 'common', lines: common })
    common = []
  }
  for (let i = 0; i < lines.length; i++) {
    const m = START.exec(lines[i])
    if (!m) {
      common.push(lines[i])
      continue
    }
    // find the end of this block; if it's malformed, treat the marker as text
    const ours: string[] = []
    let base: string[] | null = null
    const theirs: string[] = []
    let baseLabel = ''
    let section: 'ours' | 'base' | 'theirs' = 'ours'
    let end = -1
    let endLabel = ''
    for (let j = i + 1; j < lines.length; j++) {
      const l = lines[j]
      if (section === 'ours' && BASE.test(l)) {
        section = 'base'
        base = []
        baseLabel = BASE.exec(l)![1] ?? ''
      } else if (section !== 'theirs' && SEP.test(l)) section = 'theirs'
      else if (section === 'theirs' && END.test(l)) {
        end = j
        endLabel = END.exec(l)![1] ?? ''
        break
      } else if (section !== 'theirs' && START.test(l)) break // nested/garbled
      else (section === 'ours' ? ours : section === 'base' ? base! : theirs).push(l)
    }
    if (end < 0) {
      common.push(lines[i])
      continue
    }
    flush()
    parts.push({ kind: 'conflict', ours, base, theirs, oursLabel: m[1] ?? '', baseLabel, theirsLabel: endLabel })
    conflicts++
    i = end
  }
  flush()
  return { parts, eol, finalNewline, conflicts }
}

export function emptyChoice(c: ConflictPart): Choice {
  return { pickA: c.ours.map(() => false), pickB: c.theirs.map(() => false), order: 'ab', custom: null }
}

export function isResolved(ch: Choice): boolean {
  return ch.custom !== null || ch.pickA.some(Boolean) || ch.pickB.some(Boolean)
}

export function choiceLines(c: ConflictPart, ch: Choice): string[] {
  if (ch.custom !== null) return ch.custom
  const a = c.ours.filter((_, i) => ch.pickA[i])
  const b = c.theirs.filter((_, i) => ch.pickB[i])
  return ch.order === 'ab' ? [...a, ...b] : [...b, ...a]
}

/** The conflict written back with its markers (for parts the user hasn't resolved yet). */
export function markerLines(c: ConflictPart): string[] {
  const head = c.oursLabel ? `<<<<<<< ${c.oursLabel}` : '<<<<<<<'
  const tail = c.theirsLabel ? `>>>>>>> ${c.theirsLabel}` : '>>>>>>>'
  const base = c.base ? [c.baseLabel ? `||||||| ${c.baseLabel}` : '|||||||', ...c.base] : []
  return [head, ...c.ours, ...base, '=======', ...c.theirs, tail]
}

/** Build the file text. Unresolved conflicts keep their markers. */
export function buildResult(p: Parsed, choices: Choice[]): string {
  const out: string[] = []
  let k = 0
  for (const part of p.parts) {
    if (part.kind === 'common') out.push(...part.lines)
    else {
      const ch = choices[k++]
      out.push(...(ch && isResolved(ch) ? choiceLines(part, ch) : markerLines(part)))
    }
  }
  const text = out.join(p.eol)
  return p.finalNewline && out.length ? text + p.eol : text
}

/** Quick picks used by the buttons. */
export function pick(c: ConflictPart, how: 'a' | 'b' | 'ab' | 'ba' | 'base' | 'none'): Choice {
  if (how === 'base') return { ...emptyChoice(c), custom: [...(c.base ?? [])] }
  if (how === 'none') return { ...emptyChoice(c), custom: [] }
  return {
    pickA: c.ours.map(() => how !== 'b'),
    pickB: c.theirs.map(() => how !== 'a'),
    order: how === 'ba' ? 'ba' : 'ab',
    custom: null
  }
}
