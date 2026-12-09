/** Unified diff parsing and partial-patch building (hunk / line staging). */

export type LineType = 'add' | 'del' | 'ctx' | 'meta'

export interface DiffLine {
  type: LineType
  text: string // without the leading +/-/space
  oldNo: number | null
  newNo: number | null
  /** "\ No newline at end of file" follows this line */
  noNewline: boolean
}

export interface Hunk {
  header: string
  oldStart: number
  newStart: number
  lines: DiffLine[]
}

export interface FileDiff {
  headerLines: string[]
  hunks: Hunk[]
  binary: boolean
}

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/

/** Parse the diff of a single file. */
export function parseDiff(text: string): FileDiff {
  const out: FileDiff = { headerLines: [], hunks: [], binary: false }
  if (!text) return out
  const lines = text.split('\n')
  if (lines[lines.length - 1] === '') lines.pop()

  let hunk: Hunk | null = null
  let oldNo = 0
  let newNo = 0
  for (const raw of lines) {
    const m = HUNK_RE.exec(raw)
    if (m) {
      oldNo = Number(m[1])
      newNo = Number(m[3])
      hunk = { header: raw, oldStart: oldNo, newStart: newNo, lines: [] }
      out.hunks.push(hunk)
      continue
    }
    if (!hunk) {
      out.headerLines.push(raw)
      if (raw.startsWith('Binary files') || raw === 'GIT binary patch') out.binary = true
      continue
    }
    const c = raw[0]
    const body = raw.slice(1)
    if (c === '+') hunk.lines.push({ type: 'add', text: body, oldNo: null, newNo: newNo++, noNewline: false })
    else if (c === '-') hunk.lines.push({ type: 'del', text: body, oldNo: oldNo++, newNo: null, noNewline: false })
    else if (c === ' ' || raw === '')
      hunk.lines.push({ type: 'ctx', text: body, oldNo: oldNo++, newNo: newNo++, noNewline: false })
    else if (c === '\\') {
      const prev = hunk.lines[hunk.lines.length - 1]
      if (prev) prev.noNewline = true
    }
  }
  return out
}

/**
 * Build a patch containing only the selected lines of one hunk.
 *
 * Forward (stage from worktree): unselected additions are dropped,
 * unselected deletions become context.
 * Reverse (unstage from index / discard from worktree, applied with -R):
 * unselected additions become context, unselected deletions are dropped.
 *
 * Pass `selected = null` to take the whole hunk.
 */
export function buildPatch(
  file: FileDiff,
  hunkIndex: number,
  selected: Set<number> | null,
  reverse: boolean
): string | null {
  const hunk = file.hunks[hunkIndex]
  if (!hunk) return null

  const body: string[] = []
  let oldCount = 0
  let newCount = 0
  let changes = 0

  hunk.lines.forEach((l, i) => {
    const take = selected === null || selected.has(i)
    let emit: ' ' | '+' | '-' | null
    if (l.type === 'ctx') emit = ' '
    else if (l.type === 'add') emit = take ? '+' : reverse ? ' ' : null
    else if (l.type === 'del') emit = take ? '-' : reverse ? null : ' '
    else emit = null
    if (emit === null) return
    if (emit !== ' ') changes++
    if (emit !== '+') oldCount++
    if (emit !== '-') newCount++
    body.push(emit + l.text)
    if (l.noNewline) body.push('\\ No newline at end of file')
  })

  if (changes === 0) return null

  // Only the "diff --git", "new/deleted file", "---" and "+++" lines matter to git apply.
  const header = file.headerLines.filter(
    (h) =>
      h.startsWith('diff --git') ||
      h.startsWith('--- ') ||
      h.startsWith('+++ ') ||
      h.startsWith('new file mode') ||
      h.startsWith('deleted file mode') ||
      h.startsWith('old mode') ||
      h.startsWith('new mode')
  )
  const tail = HUNK_RE.exec(hunk.header)?.[5] ?? ''
  // The patch is applied on its own, so the new side starts where the old side does.
  const oldStart = hunk.oldStart
  let newStart = oldStart
  if (oldCount === 0) newStart = oldStart + 1
  else if (newCount === 0) newStart = oldStart - 1
  const hdr = `@@ -${oldStart},${oldCount} +${Math.max(0, newStart)},${newCount} @@${tail}`
  return [...header, hdr, ...body].join('\n') + '\n'
}
