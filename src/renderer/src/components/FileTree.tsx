import { useMemo, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronRight, Folder, FolderOpen, Search } from 'lucide-react'
import { FileIcon } from '../lib/fileIcon'

interface Node {
  name: string
  path: string
  children: Map<string, Node> | null // null = file
  changed: number // changed files inside (or 1 for a changed file)
}

function build(paths: string[], changed: Map<string, string>): Node {
  const root: Node = { name: '', path: '', children: new Map(), changed: 0 }
  for (const p of paths) {
    const parts = p.split('/')
    let cur = root
    const isChanged = changed.has(p)
    if (isChanged) cur.changed++
    parts.forEach((part, i) => {
      const last = i === parts.length - 1
      const path = parts.slice(0, i + 1).join('/')
      let next = cur.children!.get(part)
      if (!next) {
        next = { name: part, path, children: last ? null : new Map(), changed: 0 }
        cur.children!.set(part, next)
      }
      if (isChanged) next.changed++
      cur = next
    })
  }
  return root
}

function sorted(n: Node): Node[] {
  return [...n.children!.values()].sort((a, b) => {
    if (!!a.children !== !!b.children) return a.children ? -1 : 1
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
  })
}

interface Props {
  /** every file to show */
  files: string[]
  /** path → status letter (M, A, D, R, ?, !) for files that changed */
  changed: Map<string, string>
  activePath?: string
  onOpen: (path: string) => void
  onContext?: (e: React.MouseEvent, path: string) => void
  /** shown above the tree, e.g. a summary */
  header?: ReactNode
}

/**
 * Whole-project browser: a folder tree of every file, with changed files and
 * the folders that contain them marked. Folders with changes start open.
 */
export function FileTree({ files, changed, activePath, onOpen, onContext, header }: Props) {
  const [filter, setFilter] = useState('')
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [onlyChanged, setOnlyChanged] = useState(false)
  const root = useMemo(() => build(onlyChanged ? files.filter((f) => changed.has(f)) : files, changed), [files, changed, onlyChanged])

  const matches = useMemo(() => {
    const q = filter.trim().toLowerCase()
    if (!q) return null
    return files
      .filter((f) => f.toLowerCase().includes(q))
      .sort((a, b) => {
        const an = a.split('/').pop()!.toLowerCase().startsWith(q) ? 0 : 1
        const bn = b.split('/').pop()!.toLowerCase().startsWith(q) ? 0 : 1
        return an - bn || a.length - b.length
      })
      .slice(0, 400)
  }, [filter, files])

  const isOpen = (n: Node) => open[n.path] ?? (n.changed > 0 && n.changed <= 200)

  const fileRow = (path: string, depth: number, label: ReactNode) => {
    const st = changed.get(path)
    return (
      <div
        key={path}
        className={`ft-row file-row ${activePath === path ? 'active' : ''} ${st ? 'changed' : ''}`}
        style={{ paddingLeft: 10 + depth * 14 }}
        title={path}
        onClick={() => onOpen(path)}
        onContextMenu={(e) => onContext?.(e, path)}
      >
        <span className="ft-twist" />
        <FileIcon path={path} className="ft-ic" />
        <span className="ft-name">{label}</span>
        {st && <span className={`fstat s-${st}`}>{st === '?' ? '+' : st}</span>}
      </div>
    )
  }

  const render = (n: Node, depth: number): ReactNode[] =>
    sorted(n).flatMap((c) => {
      if (!c.children) return [fileRow(c.path, depth, c.name)]
      const o = isOpen(c)
      return [
        <div
          key={'d:' + c.path}
          className={`ft-row dir-row ${c.changed ? 'changed' : ''}`}
          style={{ paddingLeft: 10 + depth * 14 }}
          onClick={() => setOpen({ ...open, [c.path]: !o })}
          title={c.path}
        >
          <span className="ft-twist">{o ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</span>
          {o ? <FolderOpen size={14} className="ft-ic dir" aria-hidden="true" /> : <Folder size={14} className="ft-ic dir" aria-hidden="true" />}
          <span className="ft-name">{c.name}</span>
          {c.changed > 0 && <span className="ft-dot" title={`${c.changed} changed`}>{c.changed}</span>}
        </div>,
        ...(o ? render(c, depth + 1) : [])
      ]
    })

  return (
    <div className="ftree">
      <div className="ft-tools">
        <label className="filter small-filter">
          <Search size={14} aria-hidden="true" />
          <input placeholder={`Find in ${files.length.toLocaleString()} files…`} value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Find file" />
        </label>
        <button className={`chip ${onlyChanged ? 'on' : ''}`} onClick={() => setOnlyChanged(!onlyChanged)} title="Show only changed files">
          Changed
        </button>
        <button className="chip" onClick={() => setOpen({})} title="Collapse folders without changes">
          Collapse
        </button>
      </div>
      {header}
      <div className="ft-list">
        {matches
          ? matches.map((p) => {
              const i = p.lastIndexOf('/')
              return fileRow(
                p,
                0,
                <>
                  {p.slice(i + 1)} <span className="fdir">{i > 0 ? p.slice(0, i) : ''}</span>
                </>
              )
            })
          : render(root, 0)}
        {matches && matches.length === 0 && <div className="sb-empty">No file matches “{filter}”</div>}
        {!matches && files.length === 0 && <div className="sb-empty">No files</div>}
      </div>
    </div>
  )
}
