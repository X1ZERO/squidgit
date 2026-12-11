import type { DragEvent } from 'react'

/** Drag-and-drop of branches (GitKraken style): drag a branch pill onto a branch or a commit. */
const MIME = 'application/x-squidgit-ref'

export interface DraggedRef {
  name: string
  remote: boolean
}

export function dragRef(ref: DraggedRef) {
  return {
    draggable: true,
    onDragStart: (e: DragEvent) => {
      e.stopPropagation()
      e.dataTransfer.setData(MIME, JSON.stringify(ref))
      e.dataTransfer.setData('text/plain', ref.name)
      e.dataTransfer.effectAllowed = 'move'
      document.body.classList.add('dragging-ref')
    },
    onDragEnd: () => document.body.classList.remove('dragging-ref')
  }
}

export function dropRef(onDrop: (src: DraggedRef, e: DragEvent) => void) {
  return {
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(MIME)) return
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = 'move'
      ;(e.currentTarget as HTMLElement).classList.add('drop-on')
    },
    onDragLeave: (e: DragEvent) => (e.currentTarget as HTMLElement).classList.remove('drop-on'),
    onDrop: (e: DragEvent) => {
      ;(e.currentTarget as HTMLElement).classList.remove('drop-on')
      document.body.classList.remove('dragging-ref')
      const raw = e.dataTransfer.getData(MIME)
      if (!raw) return
      e.preventDefault()
      e.stopPropagation()
      onDrop(JSON.parse(raw) as DraggedRef, e)
    }
  }
}
