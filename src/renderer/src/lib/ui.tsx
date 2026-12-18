import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode
} from 'react'

// ------------------------------------------------------------------ errors

export function errorText(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e)
  return msg.replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, '')
}

// ------------------------------------------------------------------ dialog fields

export type Field =
  | { name: string; label: string; type?: 'text' | 'password' | 'textarea'; value?: string; placeholder?: string }
  | { name: string; label: string; type: 'checkbox'; value?: boolean }
  | { name: string; label: string; type: 'select'; value?: string; options: { value: string; label: string }[] }

export interface AskOptions {
  title: string
  message?: ReactNode
  fields?: Field[]
  okLabel?: string
  danger?: boolean
}

export type Values = Record<string, string | boolean>

// ------------------------------------------------------------------ context menu

export interface MenuItem {
  label?: string
  onClick?: () => void
  danger?: boolean
  disabled?: boolean
  separator?: boolean
}

interface Toast {
  id: number
  text: string
  kind: 'info' | 'error'
}

interface Ui {
  ask(opts: AskOptions): Promise<Values | null>
  confirm(title: string, message?: ReactNode, okLabel?: string, danger?: boolean): Promise<boolean>
  toast(text: string, kind?: 'info' | 'error'): void
  menu(e: { clientX: number; clientY: number; preventDefault(): void; stopPropagation?(): void }, items: MenuItem[]): void
}

const UiContext = createContext<Ui | null>(null)
export const useUi = () => useContext(UiContext)!

export function UiProvider({ children }: { children: ReactNode }) {
  const [dialog, setDialog] = useState<(AskOptions & { resolve: (v: Values | null) => void }) | null>(null)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const nextId = useRef(1)

  const ask = useCallback(
    (opts: AskOptions) => new Promise<Values | null>((resolve) => setDialog({ ...opts, resolve })),
    []
  )
  const confirm = useCallback(
    async (title: string, message?: ReactNode, okLabel = 'OK', danger = false) =>
      (await ask({ title, message, okLabel, danger })) !== null,
    [ask]
  )
  const toast = useCallback((text: string, kind: 'info' | 'error' = 'info') => {
    const id = nextId.current++
    setToasts((t) => [...t.slice(-4), { id, text, kind }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 12000 : 5000)
  }, [])
  const showMenu = useCallback<Ui['menu']>((e, items) => {
    e.preventDefault()
    // the click that opens a menu must not reach the "click anywhere closes menus" listener
    e.stopPropagation?.()
    setMenu({ x: e.clientX, y: e.clientY, items })
  }, [])

  // messages from the main process (e.g. "Done, but updating submodules failed")
  useEffect(() => window.onAppToast?.((t) => toast(t.text, t.kind)), [toast])

  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    // Listen from the next task on: React may run this effect while the click that opened
    // the menu is still bubbling, and menus opened from a button (no real event to stop)
    // would then close on that same click.
    const t = setTimeout(() => {
      window.addEventListener('click', close)
      window.addEventListener('blur', close)
      window.addEventListener('keydown', close)
    })
    return () => {
      clearTimeout(t)
      window.removeEventListener('click', close)
      window.removeEventListener('blur', close)
      window.removeEventListener('keydown', close)
    }
  }, [menu])

  return (
    <UiContext.Provider value={{ ask, confirm, toast, menu: showMenu }}>
      {children}
      {dialog && (
        <Dialog
          {...dialog}
          onClose={(v) => {
            dialog.resolve(v)
            setDialog(null)
          }}
        />
      )}
      {menu && <ContextMenu {...menu} />}
      <div className="toasts">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`toast ${t.kind}`}
            onClick={() => setToasts((all) => all.filter((x) => x.id !== t.id))}
          >
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </UiContext.Provider>
  )
}

/**
 * Escape closes a modal wherever focus is. Only the topmost overlay reacts, so Escape in a
 * prompt opened from Settings closes just the prompt. Put the returned ref on the overlay.
 */
export function useEscapeToClose(close: () => void, enabled = true) {
  const ref = useRef<HTMLDivElement>(null)
  const latest = useRef(close)
  latest.current = close
  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !ref.current) return
      const all = document.querySelectorAll('.overlay')
      if (all[all.length - 1] !== ref.current) return
      e.preventDefault()
      latest.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [enabled])
  return ref
}

function Dialog(props: AskOptions & { onClose: (v: Values | null) => void }) {
  const [values, setValues] = useState<Values>(() =>
    Object.fromEntries((props.fields ?? []).map((f) => [f.name, f.value ?? (f.type === 'checkbox' ? false : '')]))
  )
  const submit = () => props.onClose(values)
  const formRef = useRef<HTMLFormElement>(null)
  const overlay = useEscapeToClose(() => props.onClose(null))

  // focus starts inside the dialog: one whose first field is a select or checkbox gets no
  // autoFocus, and focus then stayed on the app behind it
  useEffect(() => {
    const el = formRef.current
    if (el && !el.contains(document.activeElement)) el.querySelector<HTMLElement>('input, select, textarea, button')?.focus()
  }, [])

  return (
    <div className="overlay" ref={overlay} onMouseDown={(e) => e.target === e.currentTarget && props.onClose(null)}>
      <form
        ref={formRef}
        className="dialog"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <h3>{props.title}</h3>
        {props.message && <div className="dialog-message">{props.message}</div>}
        {(props.fields ?? []).map((f, i) => (
          <label key={f.name} className={`field ${f.type === 'checkbox' ? 'check' : ''}`}>
            {f.type === 'checkbox' ? (
              <>
                <input
                  type="checkbox"
                  checked={!!values[f.name]}
                  onChange={(e) => setValues({ ...values, [f.name]: e.target.checked })}
                />
                <span>{f.label}</span>
              </>
            ) : (
              <>
                <span>{f.label}</span>
                {f.type === 'select' ? (
                  <select
                    value={String(values[f.name])}
                    onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}
                  >
                    {f.options.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                ) : f.type === 'textarea' ? (
                  <textarea
                    rows={6}
                    autoFocus={i === 0}
                    placeholder={f.placeholder}
                    value={String(values[f.name])}
                    onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}
                  />
                ) : (
                  <input
                    type={f.type === 'password' ? 'password' : 'text'}
                    autoFocus={i === 0}
                    spellCheck={false}
                    placeholder={f.placeholder}
                    value={String(values[f.name])}
                    onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}
                  />
                )}
              </>
            )}
          </label>
        ))}
        <div className="dialog-buttons">
          <button type="button" onClick={() => props.onClose(null)}>
            Cancel
          </button>
          <button type="submit" className={props.danger ? 'danger' : 'primary'} autoFocus={!props.fields?.length}>
            {props.okLabel ?? 'OK'}
          </button>
        </div>
      </form>
    </div>
  )
}

function ContextMenu({ x, y, items }: { x: number; y: number; items: MenuItem[] }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ x, y })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    setPos({
      x: Math.min(x, window.innerWidth - r.width - 8),
      y: Math.min(y, window.innerHeight - r.height - 8)
    })
  }, [x, y])
  return (
    <div className="context-menu" ref={ref} style={{ left: pos.x, top: pos.y }}>
      {items.map((it, i) =>
        it.separator ? (
          <div key={i} className="menu-sep" />
        ) : (
          <button
            key={i}
            className={it.danger ? 'danger' : ''}
            disabled={it.disabled}
            onClick={() => it.onClick?.()}
          >
            {it.label}
          </button>
        )
      )}
    </div>
  )
}
