/**
 * Lane layout for the commit graph.
 *
 * Commits must arrive in topological order (children before parents),
 * which is what `git log --topo-order` gives us. Every lane holds the hash
 * of the commit it is "waiting for". Lanes keep their column for their whole
 * life, so lanes that pass through a row are always straight vertical lines.
 */

export interface GraphRow {
  /** column of this commit's dot */
  col: number
  /** a lane coming from above ends in this dot (true unless it is a branch tip) */
  fromTop: boolean
  /** other lanes from above that also end in this dot (branches merging into it visually) */
  mergeIn: number[]
  /** lanes leaving this dot downward, one per parent */
  parentsOut: number[]
  /** lanes that pass this row untouched */
  passThrough: number[]
  /** total lanes needed to draw this row */
  width: number
}

export function layoutGraph(commits: { hash: string; parents: string[] }[]): {
  rows: GraphRow[]
  maxWidth: number
} {
  const lanes: (string | null)[] = []
  const rows: GraphRow[] = []
  let maxWidth = 0

  const freeSlot = (): number => {
    const i = lanes.indexOf(null)
    if (i >= 0) return i
    lanes.push(null)
    return lanes.length - 1
  }

  for (const c of commits) {
    const before = lanes.slice()

    let col = lanes.indexOf(c.hash)
    const fromTop = col >= 0
    if (col < 0) col = freeSlot()

    const mergeIn: number[] = []
    for (let i = 0; i < lanes.length; i++) {
      if (i !== col && lanes[i] === c.hash) {
        mergeIn.push(i)
        lanes[i] = null
      }
    }

    const passThrough: number[] = []
    for (let i = 0; i < before.length; i++) {
      if (i !== col && before[i] !== null && before[i] !== c.hash) passThrough.push(i)
    }

    const parentsOut: number[] = []
    const [first, ...rest] = c.parents
    if (first !== undefined) {
      const existing = lanes.indexOf(first)
      if (existing >= 0 && existing !== col) {
        // first parent already has a lane: join it and free ours
        parentsOut.push(existing)
        lanes[col] = null
      } else {
        lanes[col] = first
        parentsOut.push(col)
      }
    } else {
      lanes[col] = null
    }
    for (const p of rest) {
      let idx = lanes.indexOf(p)
      if (idx < 0) {
        idx = freeSlot()
        lanes[idx] = p
      }
      if (!parentsOut.includes(idx)) parentsOut.push(idx)
    }

    while (lanes.length && lanes[lanes.length - 1] === null) lanes.pop()

    const width = Math.max(col + 1, before.length, lanes.length, ...parentsOut.map((p) => p + 1))
    maxWidth = Math.max(maxWidth, width)
    rows.push({ col, fromTop, mergeIn, parentsOut, passThrough, width })
  }

  return { rows, maxWidth }
}
