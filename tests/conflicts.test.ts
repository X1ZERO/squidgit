import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildResult, emptyChoice, parseConflicts, pick, type ConflictPart } from '../src/shared/conflicts.ts'

const file = [
  'line 1',
  '<<<<<<< HEAD',
  '\t\tdate_edit: getDate(),',
  '||||||| base',
  '\t\tdate_edit: oldDate(),',
  '=======',
  '\t\tdate_edit: getDa(),',
  '\t\ttime_edit: getTime(),',
  '>>>>>>> mez/fix-date-edit',
  'middle',
  '<<<<<<< HEAD',
  'a',
  '=======',
  'b',
  '>>>>>>> other',
  'end',
  ''
].join('\r\n')

test('parses diff3 and plain conflicts and keeps CRLF', () => {
  const p = parseConflicts(file)
  assert.equal(p.conflicts, 2)
  assert.equal(p.eol, '\r\n')
  const c = p.parts[1] as ConflictPart
  assert.deepEqual(c.ours, ['\t\tdate_edit: getDate(),'])
  assert.deepEqual(c.base, ['\t\tdate_edit: oldDate(),'])
  assert.equal(c.theirsLabel, 'mez/fix-date-edit')
  assert.equal((p.parts[3] as ConflictPart).base, null)
  // nothing chosen: the file comes back unchanged
  const none = p.parts.filter((x): x is ConflictPart => x.kind === 'conflict').map(emptyChoice)
  assert.equal(buildResult(p, none), file)
})

test('builds the result from picks, line picks and hand edits', () => {
  const p = parseConflicts(file)
  const [c1, c2] = p.parts.filter((x): x is ConflictPart => x.kind === 'conflict')
  const lineB = { ...pick(c1, 'b'), pickB: [false, true] }
  const out = buildResult(p, [{ ...pick(c1, 'a'), pickB: lineB.pickB }, { ...emptyChoice(c2), custom: ['ab'] }])
  assert.equal(out, ['line 1', '\t\tdate_edit: getDate(),', '\t\ttime_edit: getTime(),', 'middle', 'ab', 'end', ''].join('\r\n'))
  assert.equal(buildResult(p, [pick(c1, 'ba'), pick(c2, 'none')]).split('\r\n').length, 7)
})

test('broken markers are left as text', () => {
  const p = parseConflicts('x\n<<<<<<< HEAD\ny\n')
  assert.equal(p.conflicts, 0)
  assert.equal(buildResult(p, []), 'x\n<<<<<<< HEAD\ny\n')
})
