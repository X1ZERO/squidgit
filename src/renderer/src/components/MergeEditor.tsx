import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Check, ExternalLink, RotateCcw, Save, X } from 'lucide-react'
import type { ConflictFile } from '@shared/types'
import {
  buildResult,
  choiceLines,
  emptyChoice,
  isResolved,
  parseConflicts,
  pick,
  type Choice,
  type ConflictPart,
  type Parsed
} from '@shared/conflicts'
import { api } from '../lib/repo'
import { errorText, useUi } from '../lib/ui'
import { highlight } from '../lib/highlight'

interface Props {
  repo: string
  path: string
  /** current branch name, for labels */
  branch: string | null
  onClose: () => void
  /** after the file is saved and staged */
  onResolved: (path: string) => void
  onChanged: () => void
}

/** Who "A" and "B" are depends on the operation that stopped. */
function sideNames(op: string | null, branch: string | null, c?: ConflictPart) {
  const tb = c?.theirsLabel?.replace(/^[0-9a-f]{7,40} \((.*)\)$/, '$1') || 'incoming'
  switch (op) {
    case 'rebase':
      return { a: `Rebasing onto · ${c?.oursLabel || 'upstream'}`, b: `Your commit · ${tb}`, aShort: 'Upstream', bShort: 'Yours' }
    case 'cherry-pick':
      return { a: `Current · ${branch ?? 'HEAD'}`, b: `Picked · ${tb}`, aShort: 'Current', bShort: 'Picked' }
    case 'revert':
      return { a: `Current · ${branch ?? 'HEAD'}`, b: `Revert of · ${tb}`, aShort: 'Current', bShort: 'Revert' }
    default:
      return { a: `Current · ${branch ?? c?.oursLabel ?? 'HEAD'}`, b: `Incoming · ${tb}`, aShort: 'Current', bShort: 'Incoming' }
  }
}

const CONTEXT = 3

export function MergeEditor({ repo, path, branch, onClose, onResolved, onChanged }: Props) {
  const ui = useUi()
  const [file, setFile] = useState<ConflictFile | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [choices, setChoices] = useState<Choice[]>([])
  const [dirty, setDirty] = useState(false)
  const [showBase, setShowBase] = useState(false)
  const [open, setOpen] = useState<Set<number>>(new Set())
  const [busy, setBusy] = useState(false)
  const [current, setCurrent] = useState(0)
  const cards = useRef<(HTMLDivElement | null)[]>([])
  const dirtyRef = useRef(dirty)
  dirtyRef.current = dirty

  const parsed: Parsed | null = useMemo(() => (file?.text != null ? parseConflicts(file.text) : null), [file])
  const conflicts = useMemo(() => (parsed?.parts.filter((p): p is ConflictPart => p.kind === 'conflict') ?? []), [parsed])

  const load = useCallback(async () => {
    setErr(null)
    try {
      const f = await api.conflictFile(repo, path)
      setFile(f)
      const p = f.text != null ? parseConflicts(f.text) : null
      setChoices(p ? p.parts.filter((x): x is ConflictPart => x.kind === 'conflict').map(emptyChoice) : [])
      setDirty(false)
      setOpen(new Set())
      setCurrent(0)
      setShowBase(false)
    } catch (e) {
      setErr(errorText(e))
    }
  }, [repo, path])

  useEffect(() => {
    load()
  }, [load])

  // pick up edits made in an external editor when coming back to the app
  useEffect(() => {
    const onFocus = () => {
      if (!dirtyRef.current) load()
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [load])

  const setChoice = (k: number, ch: Choice) => {
    setChoices((cs) => cs.map((c, i) => (i === k ? ch : c)))
    setDirty(true)
    setCurrent(k)
  }

  const left = choices.filter((c) => !isResolved(c)).length
  const names = sideNames(file?.operation ?? null, branch, conflicts[0])

  const goto = (k: number) => {
    const n = Math.max(0, Math.min(conflicts.length - 1, k))
    setCurrent(n)
    cards.current[n]?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  const nextUnresolved = (from: number) => {
    for (let i = 1; i <= choices.length; i++) {
      const k = (from + i) % choices.length
      if (!isResolved(choices[k])) return k
    }
    return -1
  }

  const save = async (stage: boolean) => {
    if (!parsed) return
    if (stage && left > 0) {
      const ok = await ui.confirm(
        `${left} conflict${left > 1 ? 's are' : ' is'} not resolved yet`,
        'Their conflict markers will stay in the file. Save and mark it resolved anyway?',
        'Save with markers',
        true
      )
      if (!ok) return
    }
    setBusy(true)
    try {
      await api.saveResolution(repo, path, buildResult(parsed, choices), stage)
      setDirty(false)
      onChanged()
      if (stage) {
        ui.toast(`${path} resolved`)
        onResolved(path)
      } else {
        ui.toast('Saved')
        await load()
      }
    } catch (e) {
      ui.toast(errorText(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  const close = async () => {
    if (dirty && !(await ui.confirm('Close without saving?', 'Your choices in this file will be lost.', 'Discard choices', true))) return
    onClose()
  }

  const openEditor = async () => {
    const k = current
    let line = 1
    if (parsed) {
      // first line of the current conflict in the file on disk
      let n = 0
      let seen = 0
      for (const p of parsed.parts) {
        if (p.kind === 'common') n += p.lines.length
        else {
          if (seen === k) break
          n += p.ours.length + p.theirs.length + (p.base ? p.base.length + 1 : 0) + 3
          seen++
        }
      }
      line = n + 1
    }
    if (dirty) {
      const ok = await ui.confirm('Save your choices first?', 'The editor opens the file on disk. Save what you picked so far (unresolved conflicts keep their markers)?', 'Save and open')
      if (ok) await save(false)
    }
    try {
      await api.openInEditor(repo, path, line)
    } catch (e) {
      ui.toast(errorText(e), 'error')
    }
  }

  const restart = async () => {
    if (!(await ui.confirm('Start over?', 'This puts the original conflict back into the file and throws away edits made to it.', 'Start over', true))) return
    try {
      await api.restartConflict(repo, path)
      await load()
      onChanged()
    } catch (e) {
      ui.toast(errorText(e), 'error')
    }
  }

  const takeWhole = async (side: 'ours' | 'theirs' | 'delete') => {
    try {
      if (side === 'delete') await api.resolveDelete(repo, path)
      else await api.resolveConflict(repo, path, side)
      onChanged()
      onResolved(path)
    } catch (e) {
      ui.toast(errorText(e), 'error')
    }
  }

  const header = (
    <div className="diff-head me-head">
      <div className="me-title">
        <b>Resolve conflict</b>
        <span className="me-path" title={path}>
          {path}
        </span>
      </div>
      {conflicts.length > 0 && (
        <>
          <span className={`me-left ${left === 0 ? 'done' : ''}`}>
            {left === 0 ? (
              <>
                <Check size={13} /> All {conflicts.length} resolved
              </>
            ) : (
              `${left} of ${conflicts.length} left`
            )}
          </span>
          <button className="small ghost" title="Previous conflict" onClick={() => goto(current - 1)}>
            <ArrowUp size={14} />
          </button>
          <button className="small ghost" title="Next conflict" onClick={() => goto(current + 1)}>
            <ArrowDown size={14} />
          </button>
        </>
      )}
      <span className="spacer" />
      {conflicts.length > 0 && (
        <>
          <button className="small" onClick={() => (setChoices(conflicts.map((c) => pick(c, 'a'))), setDirty(true))} title={`Use ${names.aShort} for every conflict`}>
            All A
          </button>
          <button className="small" onClick={() => (setChoices(conflicts.map((c) => pick(c, 'b'))), setDirty(true))} title={`Use ${names.bShort} for every conflict`}>
            All B
          </button>
        </>
      )}
      <button className="small" onClick={openEditor} title="Open this file in your editor (set it in Settings)">
        <ExternalLink size={13} /> Open in editor
      </button>
      <button className="small ghost" onClick={restart} title="Put the original conflict markers back">
        <RotateCcw size={13} />
      </button>
      {parsed && conflicts.length > 0 && file?.hasOurs && file?.hasTheirs && (
        <>
          <button className="small" disabled={busy || !dirty} onClick={() => save(false)} title="Save the file, keep it in Conflicts">
            <Save size={13} /> Save
          </button>
          <button className="small primary" disabled={busy} onClick={() => save(true)}>
            <Check size={13} /> Save &amp; mark resolved
          </button>
        </>
      )}
      <button className="ghost" onClick={close} title="Close">
        <X size={15} />
      </button>
    </div>
  )

  if (err) return <div className="diff merge-editor">{header}<div className="error-text panel-pad">{err}</div></div>
  if (!file) return <div className="diff merge-editor">{header}<div className="muted panel-pad">Loading…</div></div>

  // modify/delete or binary: pick a whole side
  const deleteConflict = file.missing || !file.hasOurs || !file.hasTheirs
  if (deleteConflict || file.binary) {
    const who = !file.hasTheirs ? `B (${names.bShort}) deleted it, A (${names.aShort}) changed it.` : !file.hasOurs ? `A (${names.aShort}) deleted it, B (${names.bShort}) changed it.` : ''
    return (
      <div className="diff merge-editor">
        {header}
        <div className="me-whole">
          <h3>{deleteConflict ? 'Changed on one side, deleted on the other' : 'Binary file'}</h3>
          <p className="muted">
            {deleteConflict
              ? `${who} There are no lines to merge — keep the changed file, or delete it.`
              : "Squidgit can't merge binary files line by line. Keep one version."}
          </p>
          <div className="me-whole-btns">
            {file.hasOurs && <button onClick={() => takeWhole('ours')}>Keep A · {names.aShort}</button>}
            {file.hasTheirs && <button onClick={() => takeWhole('theirs')}>Keep B · {names.bShort}</button>}
            {deleteConflict && (
              <button className="danger" onClick={() => takeWhole('delete')}>
                Delete the file
              </button>
            )}
          </div>
        </div>
      </div>
    )
  }

  if (parsed && conflicts.length === 0) {
    return (
      <div className="diff merge-editor">
        {header}
        <div className="me-whole">
          <h3>
            <Check size={18} /> No conflict markers left
          </h3>
          <p className="muted">The file has no conflict markers anymore (maybe you fixed it in your editor). Check it, then mark it resolved.</p>
          <div className="me-whole-btns">
            <button className="primary" onClick={() => save(true)}>
              Mark resolved
            </button>
            <button onClick={() => api.openInEditor(repo, path).catch((e) => ui.toast(errorText(e), 'error'))}>Open in editor</button>
          </div>
          <pre className="me-plain">{file.text}</pre>
        </div>
      </div>
    )
  }

  let k = -1
  let lineNo = 0
  const hasBase = conflicts.some((c) => c.base)

  return (
    <div className="diff merge-editor">
      {header}
      <div className="me-legend">
        <span className="me-tag a">A</span> {names.a}
        <span className="me-tag b">B</span> {names.b}
        {hasBase && (
          <label className="me-basetoggle">
            <input type="checkbox" checked={showBase} onChange={(e) => setShowBase(e.target.checked)} /> Show common base
          </label>
        )}
        <span className="muted small me-hint">Tick lines to keep them, or type in the Result box.</span>
      </div>
      <div className="me-body">
        {parsed!.parts.map((part, pi) => {
          if (part.kind === 'common') {
            const n = part.lines.length
            const start = lineNo
            lineNo += n
            const first = pi === 0
            const last = pi === parsed!.parts.length - 1
            const expanded = open.has(pi) || n <= CONTEXT * 2 + 1
            const head = first ? [] : part.lines.slice(0, CONTEXT)
            const tail = last ? [] : part.lines.slice(-CONTEXT)
            const rows = (ls: string[], off: number) =>
              ls.map((l, i) => (
                <div key={off + i} className="me-line">
                  <span className="me-no">{start + off + i + 1}</span>
                  <span className="me-code">{highlight(l || ' ')}</span>
                </div>
              ))
            return (
              <div key={pi} className="me-common">
                {expanded ? (
                  rows(part.lines, 0)
                ) : (
                  <>
                    {rows(head, 0)}
                    <button className="me-fold" onClick={() => setOpen((s) => new Set(s).add(pi))}>
                      ⋯ {n - head.length - tail.length} unchanged lines
                    </button>
                    {rows(tail, n - tail.length)}
                  </>
                )}
              </div>
            )
          }
          k++
          const idx = k
          const ch = choices[idx] ?? emptyChoice(part)
          const resolved = isResolved(ch)
          const result = choiceLines(part, ch)
          const firstLine = lineNo + 1
          lineNo += resolved ? result.length : 0
          const side = (which: 'a' | 'b') => {
            const lines = which === 'a' ? part.ours : part.theirs
            const picks = which === 'a' ? ch.pickA : ch.pickB
            const all = lines.length > 0 && picks.every(Boolean)
            const setPicks = (p: boolean[]) =>
              setChoice(idx, { ...ch, custom: null, [which === 'a' ? 'pickA' : 'pickB']: p })
            return (
              <div className={`me-side ${which}`}>
                <label className="me-side-head">
                  <input
                    type="checkbox"
                    checked={all}
                    disabled={!lines.length || ch.custom !== null}
                    onChange={() => setPicks(lines.map(() => !all))}
                  />
                  <span className={`me-tag ${which}`}>{which.toUpperCase()}</span>
                  {which === 'a' ? names.aShort : names.bShort}
                  <span className="muted small">
                    {lines.length} line{lines.length === 1 ? '' : 's'}
                  </span>
                </label>
                {lines.length === 0 && <div className="me-empty muted small">(nothing — this side removed these lines)</div>}
                {lines.map((l, i) => (
                  <div
                    key={i}
                    className={`me-line pick ${picks[i] ? 'on' : ''} ${ch.custom !== null ? 'locked' : ''}`}
                    onClick={() => ch.custom === null && setPicks(picks.map((v, j) => (j === i ? !v : v)))}
                  >
                    <span className="me-check">{picks[i] ? <Check size={11} /> : null}</span>
                    <span className="me-code">{highlight(l || ' ')}</span>
                  </div>
                ))}
              </div>
            )
          }
          return (
            <div
              key={pi}
              ref={(el) => {
                cards.current[idx] = el
              }}
              className={`me-card ${resolved ? 'resolved' : ''} ${current === idx ? 'current' : ''}`}
              onClick={() => setCurrent(idx)}
            >
              <div className="me-card-head">
                <span className="me-card-title">
                  {resolved ? <Check size={13} /> : <span className="me-dot" />} Conflict {idx + 1}
                  <span className="muted small"> · line {firstLine}</span>
                </span>
                <span className="spacer" />
                <div className="seg me-picks">
                  <button onClick={() => setChoice(idx, pick(part, 'a'))}>A</button>
                  <button onClick={() => setChoice(idx, pick(part, 'b'))}>B</button>
                  <button onClick={() => setChoice(idx, pick(part, 'ab'))} title="A, then B">
                    A + B
                  </button>
                  <button onClick={() => setChoice(idx, pick(part, 'ba'))} title="B, then A">
                    B + A
                  </button>
                  {part.base && (
                    <button onClick={() => setChoice(idx, pick(part, 'base'))} title="Keep the common base (neither change)">
                      Base
                    </button>
                  )}
                  <button onClick={() => setChoice(idx, pick(part, 'none'))} title="Remove these lines">
                    None
                  </button>
                </div>
                {resolved && (
                  <button className="small ghost" title="Undo choice" onClick={() => setChoice(idx, emptyChoice(part))}>
                    <RotateCcw size={12} />
                  </button>
                )}
              </div>
              {showBase && part.base && (
                <div className="me-base">
                  <div className="me-side-head muted">Common base</div>
                  {part.base.map((l, i) => (
                    <div key={i} className="me-line">
                      <span className="me-check" />
                      <span className="me-code">{highlight(l || ' ')}</span>
                    </div>
                  ))}
                </div>
              )}
              <div className="me-sides">
                {side('a')}
                {side('b')}
              </div>
              <div className="me-result">
                <div className="me-side-head">
                  Result
                  {ch.custom !== null && <span className="me-edited">edited</span>}
                  {!resolved && <span className="muted small">pick lines above, or type here</span>}
                  {resolved && (
                    <button
                      className="small ghost me-next"
                      onClick={(e) => {
                        e.stopPropagation()
                        const n = nextUnresolved(idx)
                        if (n >= 0) goto(n)
                      }}
                      disabled={left === 0}
                    >
                      Next conflict <ArrowDown size={12} />
                    </button>
                  )}
                </div>
                <textarea
                  className="me-text"
                  spellCheck={false}
                  rows={Math.max(2, Math.min(24, result.length + 1))}
                  value={result.join('\n')}
                  placeholder={resolved ? '(no lines)' : 'Nothing picked yet'}
                  onChange={(e) => {
                    const v = e.target.value
                    setChoice(idx, { ...ch, custom: v === '' ? [] : v.split('\n') })
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Tab' && !e.shiftKey) {
                      e.preventDefault()
                      const t = e.currentTarget
                      const s = t.selectionStart
                      const v = t.value.slice(0, s) + '\t' + t.value.slice(t.selectionEnd)
                      setChoice(idx, { ...ch, custom: v.split('\n') })
                      requestAnimationFrame(() => (t.selectionStart = t.selectionEnd = s + 1))
                    }
                  }}
                />
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
