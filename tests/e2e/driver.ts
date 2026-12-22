// A small W3C WebDriver client for the app tests, talking to tauri-driver.
// It offers the few Playwright-style calls the tests use (locators found by CSS, text or
// button name; click, wait, evaluate; keyboard and mouse), so the tests read the same as
// they did under Electron. Locators are resolved inside the page on every use, like
// Playwright's, and actions wait until the element is there and visible.
import { spawn, type ChildProcess } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { writeFileSync } from 'node:fs'

const ELEMENT = 'element-6066-11e4-a52e-4f735466cecf'
type Ref = { [ELEMENT]: string }
type Text = string | RegExp
type Step =
  | { css: string; hasText?: Text }
  | { text: Text; exact?: boolean }
  | { role: string; name?: Text; exact?: boolean }
  | { pick: 'first' | 'last' | number }

const wireText = (t: Text | undefined) => (t instanceof RegExp ? { re: t.source, flags: t.flags } : t)
const wireSteps = (steps: Step[]) =>
  steps.map((s) => ('css' in s ? { ...s, hasText: wireText(s.hasText) } : 'text' in s ? { ...s, text: wireText(s.text) } : 'role' in s ? { ...s, name: wireText(s.name) } : s))

/** Runs in the page: the elements a list of steps points at (same rules as Playwright's text matching). */
const RESOLVE = `
const norm = (s) => (s || '').replace(/\\s+/g, ' ').trim();
const match = (got, want, exact) => {
  if (want && typeof want === 'object') return new RegExp(want.re, want.flags).test(got);
  return exact ? got === want : got.toLowerCase().includes(String(want).toLowerCase());
};
const nameOf = (el) => norm(el.getAttribute('aria-label') || el.innerText || el.textContent || el.getAttribute('title') || el.value);
let set = [document];
for (const s of arguments[0]) {
  if (s.pick !== undefined) {
    const i = s.pick === 'first' ? 0 : s.pick === 'last' ? set.length - 1 : s.pick;
    set = set[i] ? [set[i]] : [];
    continue;
  }
  const out = new Set();
  for (const root of set) {
    if (s.css) {
      for (const el of root.querySelectorAll(s.css)) if (s.hasText === undefined || match(norm(el.textContent), s.hasText, false)) out.add(el);
    } else if (s.role) {
      const sel = s.role === 'button' ? 'button, [role=button], input[type=button], input[type=submit]' : '[role=' + s.role + ']';
      for (const el of root.querySelectorAll(sel)) if (s.name === undefined || match(nameOf(el), s.name, s.exact)) out.add(el);
    } else {
      // the innermost elements whose text matches
      const all = [...root.querySelectorAll('*')].filter((el) => !['SCRIPT', 'STYLE'].includes(el.tagName) && match(norm(el.textContent), s.text, s.exact));
      for (const el of all) if (!all.some((o) => o !== el && el.contains(o))) out.add(el);
    }
  }
  set = [...out];
}
return set.filter((el) => el !== document);
`
const VISIBLE = `const r = arguments[0].getBoundingClientRect(); const st = getComputedStyle(arguments[0]);
return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';`

const KEYS: Record<string, string> = { Escape: '\uE00C', Enter: '\uE007', Tab: '\uE004' }

export class Driver {
  timeout = 10_000
  private base: string
  private proc: ChildProcess
  private constructor(base: string, proc: ChildProcess) {
    this.base = base
    this.proc = proc
  }

  /** Start tauri-driver and the app at `application`, with `env` passed to the app. */
  static async launch(application: string, env: Record<string, string>, port = 4444): Promise<Driver> {
    const proc = spawn('tauri-driver', ['--port', String(port)], { env: { ...process.env, ...env }, stdio: ['ignore', process.env.SQUIDGIT_E2E_LOG ? 'inherit' : 'ignore', 'inherit'] })
    const url = `http://127.0.0.1:${port}`
    for (let i = 0; ; i++) {
      try {
        await fetch(`${url}/status`)
        break
      } catch {
        if (i > 100 || proc.exitCode !== null) throw new Error('tauri-driver did not start (is it installed? `cargo install tauri-driver`)')
        await sleep(100)
      }
    }
    const res = await fetch(`${url}/session`, {
      method: 'POST',
      body: JSON.stringify({ capabilities: { alwaysMatch: { 'tauri:options': { application } } } })
    }).then((r) => r.json())
    if (!res.value?.sessionId) throw new Error(`Could not start the app: ${JSON.stringify(res.value)}`)
    return new Driver(`${url}/session/${res.value.sessionId}`, proc)
  }

  async close() {
    // a session that won't end must not keep the test run (and CI) waiting
    await fetch(this.base, { method: 'DELETE', signal: AbortSignal.timeout(5000) }).catch(() => {})
    this.proc.kill()
  }

  async cmd<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
    const r = await fetch(this.base + path, { method, body: body === undefined ? undefined : JSON.stringify(body) })
    const j = (await r.json()) as { value: T & { error?: string; message?: string } }
    if (!r.ok) throw new Error(`WebDriver ${path}: ${j.value?.error} ${j.value?.message ?? ''}`)
    return j.value
  }

  /** Run `fn` in the page with `args` (elements may be passed as Refs); promises are awaited. */
  exec<T>(fn: string | ((...a: never[]) => unknown), ...args: unknown[]): Promise<T> {
    const script = typeof fn === 'string' ? fn : `return (${fn}).apply(null, arguments)`
    return this.cmd<T>('POST', '/execute/sync', { script, args })
  }

  evaluate<T, A = unknown>(fn: (arg: A) => T | Promise<T>, arg?: A): Promise<Awaited<T>> {
    return this.exec(fn as never, arg)
  }

  async waitForFunction(fn: () => unknown, _arg: unknown = null, opts: { timeout?: number } = {}) {
    const end = Date.now() + (opts.timeout ?? this.timeout)
    while (!(await this.exec(fn as never))) {
      if (Date.now() > end) throw new Error(`waitForFunction timed out: ${fn}`)
      await sleep(100)
    }
  }

  waitForTimeout = (ms: number) => sleep(ms)

  /** Save a PNG of the window (only used when SQUIDGIT_E2E_SHOTS names a folder). */
  async screenshot(opts: { path: string }) {
    writeFileSync(opts.path, Buffer.from(await this.cmd<string>('GET', '/screenshot'), 'base64'))
  }

  locator = (css: string, opts: { hasText?: Text } = {}) => new Locator(this, [{ css, ...opts }])
  getByText = (text: Text, opts: { exact?: boolean } = {}) => new Locator(this, [{ text, ...opts }])
  getByRole = (role: string, opts: { name?: Text; exact?: boolean } = {}) => new Locator(this, [{ role, ...opts }])
  waitForSelector = (css: string) => this.locator(css).first().waitFor()

  keyboard = {
    press: async (key: string) => {
      const value = KEYS[key] ?? key
      await this.cmd('POST', '/actions', {
        actions: [{ type: 'key', id: 'kb', actions: [{ type: 'keyDown', value }, { type: 'keyUp', value }] }]
      })
      await this.cmd('DELETE', '/actions')
    }
  }

  // Pointer actions are sent one by one, so the pointer keeps its place between calls.
  private pointer = (actions: unknown[]) => this.cmd('POST', '/actions', { actions: [{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions }] })
  private at = { x: 0, y: 0 }
  mouse = {
    move: async (x: number, y: number, opts: { steps?: number } = {}) => {
      const steps = opts.steps ?? 1
      const from = this.at
      const moves = Array.from({ length: steps }, (_, i) => ({
        type: 'pointerMove',
        origin: 'viewport',
        duration: 16,
        x: Math.round(from.x + ((x - from.x) * (i + 1)) / steps),
        y: Math.round(from.y + ((y - from.y) * (i + 1)) / steps)
      }))
      await this.pointer(moves)
      this.at = { x, y }
    },
    down: () => this.pointer([{ type: 'pointerDown', button: 0 }]),
    up: () => this.pointer([{ type: 'pointerUp', button: 0 }])
  }
}

export class Locator {
  private d: Driver
  private steps: Step[]
  constructor(d: Driver, steps: Step[]) {
    this.d = d
    this.steps = steps
  }

  private with = (s: Step) => new Locator(this.d, [...this.steps, s])
  locator = (css: string, opts: { hasText?: Text } = {}) => this.with({ css, ...opts })
  getByText = (text: Text, opts: { exact?: boolean } = {}) => this.with({ text, ...opts })
  getByRole = (role: string, opts: { name?: Text; exact?: boolean } = {}) => this.with({ role, ...opts })
  first = () => this.with({ pick: 'first' })
  last = () => this.with({ pick: 'last' })
  nth = (i: number) => this.with({ pick: i })

  all = () => this.d.exec<Ref[]>(RESOLVE, wireSteps(this.steps))
  count = async () => (await this.all()).length

  /** The first visible match, waiting for it. */
  async element(): Promise<Ref> {
    const end = Date.now() + this.d.timeout
    for (;;) {
      for (const el of await this.all()) if (await this.d.exec<boolean>(VISIBLE, el)) return el
      if (Date.now() > end) throw new Error(`Timed out waiting for ${JSON.stringify(this.steps)}`)
      await sleep(100)
    }
  }

  async waitFor() {
    await this.element()
  }

  async click() {
    const el = await this.element()
    await this.d.exec('arguments[0].scrollIntoView({ block: "center", inline: "center" })', el)
    await this.d.cmd('POST', `/element/${el[ELEMENT]}/click`, {})
  }

  async dblclick() {
    const b = await this.boundingBox()
    await this.d.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
    const press = [
      { type: 'pointerDown', button: 0 },
      { type: 'pointerUp', button: 0 }
    ]
    await this.d.cmd('POST', '/actions', {
      actions: [{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: [...press, ...press] }]
    })
  }

  async innerText(): Promise<string> {
    return this.d.exec('return arguments[0].innerText', await this.element())
  }

  async boundingBox(): Promise<{ x: number; y: number; width: number; height: number }> {
    return this.d.exec('const r = arguments[0].getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }', await this.element())
  }

  /** Choose an option the way a person would: React sees a normal change event. */
  async selectOption(value: string) {
    const el = await this.element()
    await this.d.exec(
      `const s = arguments[0];
       Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, arguments[1]);
       s.dispatchEvent(new Event('change', { bubbles: true }));`,
      el,
      value
    )
  }

  async evaluate<T>(fn: (el: Element) => T): Promise<T> {
    return this.d.exec(fn as never, await this.element())
  }

  async evaluateAll<T>(fn: (els: Element[]) => T): Promise<T> {
    return this.d.exec(fn as never, await this.all())
  }
}
