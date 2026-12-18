// End-to-end tests: start the built app on a throwaway repo and use it like a person would.
// Run with `npm run test:e2e` (builds a debug app first). Needs tauri-driver and the platform's
// WebDriver (Linux: WebKitWebDriver from webkitgtk-webdriver; Windows: msedgedriver). macOS has
// no WebDriver for its web view, so these run on Linux and Windows. Each test checks that a feature has the right
// effect, not just that a click changed something.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Driver } from './driver.ts'

const root = resolve(import.meta.dirname, '../..')
const work = mkdtempSync(join(tmpdir(), 'squidgit-e2e-'))
const repo = join(work, 'e2e-repo')
const userData = join(work, 'user-data')
/** The debug build from `tauri build --debug --no-bundle`, or SQUIDGIT_APP */
const appPath =
  process.env.SQUIDGIT_APP ??
  join(process.env.CARGO_TARGET_DIR ?? join(root, 'src-tauri/target'), 'debug', process.platform === 'win32' ? 'squidgit.exe' : 'squidgit')
let page: Driver

const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Tester', '-c', 'user.email=tester@example.com', ...args], { cwd: repo, encoding: 'utf8' })
/** `git status --porcelain` lines, sorted */
const status = () => git('status', '--porcelain').split('\n').filter(Boolean).sort()

function makeRepo() {
  mkdirSync(repo, { recursive: true })
  git('init', '-q', '-b', 'main')
  git('config', 'core.autocrlf', 'false')
  for (const i of [1, 2, 3]) {
    writeFileSync(join(repo, 'a.txt'), Array.from({ length: i }, (_, k) => `line ${k + 1}\n`).join(''))
    git('add', '-A')
    git('commit', '-qm', `commit ${i}`)
  }
  git('tag', 'v1.0')
  git('checkout', '-qb', 'feature/login')
  writeFileSync(join(repo, 'login.js'), 'login\n')
  git('add', '-A')
  git('commit', '-qm', 'Add login')
  git('checkout', '-q', 'main')
  // an author with a real GitHub photo, for the author-photos setting
  execFileSync('git', ['-c', 'user.name=Octocat', '-c', 'user.email=octocat@users.noreply.github.com', 'commit', '-q', '--allow-empty', '-m', 'octo'], { cwd: repo })
  writeFileSync(join(repo, 'b.txt'), 'stashed\n')
  git('stash', '-u', '-q')
  // working tree: one modified, one untracked, one staged
  writeFileSync(join(repo, 'a.txt'), 'changed\n')
  writeFileSync(join(repo, 'new.txt'), 'new\n')
  writeFileSync(join(repo, 's.txt'), 'staged\n')
  git('add', 's.txt')
}

/** Escape twice closes any menu or dialog */
async function escape() {
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(150)
}
async function openPreferences() {
  await page.locator('.tb-icon[title=Settings]').click()
  await page.locator('.settings').getByRole('button', { name: 'Preferences' }).click()
}
const prefs = () => page.evaluate(() => (window as unknown as { api: { prefs(): Promise<Record<string, unknown>> } }).api.prefs())
const cssVar = (name: string) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name)

before(async () => {
  makeRepo()
  mkdirSync(userData, { recursive: true })
  writeFileSync(join(userData, 'settings.json'), JSON.stringify({ recent: [repo] }))
  // SQUIDGIT_E2E: no native file pickers or browser windows, and page errors are collected
  page = await Driver.launch(appPath, { SQUIDGIT_USER_DATA: userData, SQUIDGIT_E2E: '1' })
  page.timeout = 10_000
  await page.getByText('e2e-repo', { exact: true }).first().click()
  await page.waitForSelector('.repo:not([hidden]) .sidebar')
  await page.waitForTimeout(1000)
})

after(async () => {
  await page?.close()
  rmSync(work, { recursive: true, force: true })
})

test('the repo opens with its branches, tags and changes', async () => {
  await page.locator('.sidebar').getByText('feature/login', { exact: true }).waitFor()
  await page.locator('.center').getByText('commit 3', { exact: true }).waitFor()
  await page.getByText('new.txt', { exact: true }).first().waitFor()
})

test('the window title shows the repo and branch', async () => {
  // the native title, not just document.title
  const title = () => page.evaluate(() => (window as unknown as { __TAURI_INTERNALS__: { invoke(c: string, a: object): Promise<string> } }).__TAURI_INTERNALS__.invoke('plugin:window|title', { label: 'main' }))
  await page.waitForFunction(() => document.title.includes('e2e-repo'))
  await page.waitForTimeout(300)
  assert.equal(await title(), 'e2e-repo (main) — Squidgit')
})

test('the branch picker opens its menu and it stays open', async () => {
  await page.locator('.sidebar button.picker').nth(1).click()
  await page.waitForTimeout(300)
  const menu = page.locator('.context-menu')
  assert.equal(await menu.count(), 1, 'menu is open')
  assert.ok((await menu.innerText()).includes('feature/login'))
  await escape()
  assert.equal(await menu.count(), 0, 'Escape closes it')
})

test('toolbar dropdowns open their menus', async () => {
  for (const [i, item] of [[0, 'Pull (rebase)'], [1, 'Force push (with lease)'], [2, 'Fetch all']] as const) {
    await page.locator('.tool-caret').nth(i).click()
    await page.waitForTimeout(200)
    assert.ok((await page.locator('.context-menu').innerText()).includes(item), item)
    await escape()
  }
})

test('dialogs close with Escape, wherever focus is', async () => {
  // New worktree starts with a select: focus used to stay behind the dialog
  await page.locator('.tool-btn', { hasText: 'Worktree' }).click()
  await page.locator('.dialog', { hasText: 'New worktree' }).waitFor()
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
  assert.equal(await page.locator('.overlay').count(), 0, 'worktree dialog closed')

  await page.locator('.tb-icon[title=Settings]').click()
  await page.locator('.settings').waitFor()
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
  assert.equal(await page.locator('.overlay').count(), 0, 'settings closed')
})

test('Stage all and Unstage all change what git sees', async () => {
  await page.locator('.sb-nav').getByText('Changes', { exact: true }).click()
  await page.getByRole('button', { name: 'Stage all', exact: true }).click()
  await page.waitForTimeout(1200)
  assert.deepEqual(status(), ['A  new.txt', 'A  s.txt', 'M  a.txt'])
  await page.getByRole('button', { name: 'Unstage all' }).click()
  await page.waitForTimeout(1200)
  assert.deepEqual(status(), [' M a.txt', '?? new.txt', '?? s.txt'])
})

test('Discard all asks first, and Cancel keeps the changes', async () => {
  await page.getByRole('button', { name: 'Discard all' }).click()
  await page.locator('.dialog', { hasText: 'Discard' }).waitFor()
  await page.locator('.dialog').getByRole('button', { name: 'Cancel' }).click()
  await page.waitForTimeout(500)
  assert.ok(status().includes(' M a.txt'), 'a.txt still changed')
})

test('a notification does not cover the Commit button', async () => {
  await page.locator('.tool-btn', { hasText: 'Pop' }).click()
  await page.locator('.toast').first().waitFor()
  const commit = page.locator('button', { hasText: /^Commit/ }).last()
  const free = await commit.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return !!hit && el.contains(hit)
  })
  assert.ok(free, 'Commit button is clickable while a toast shows')
  await page.locator('.toast').first().click()
})

test('notifications name what was done, line up, and have a straight colour bar', async () => {
  // no remotes here, so git fetch prints nothing; the toast should not just say "Done"
  await page.locator('.tool-btn', { hasText: 'Fetch' }).click()
  const toast = page.locator('.toast', { hasText: 'Fetched all remotes' })
  await toast.waitFor()
  if (process.env.SQUIDGIT_E2E_SHOTS) await page.screenshot({ path: join(process.env.SQUIDGIT_E2E_SHOTS, 'toast.png') })
  const bar = await toast.evaluate((el) => {
    const s = getComputedStyle(el, '::before')
    const t = getComputedStyle(el)
    const content = el.clientHeight - parseFloat(t.paddingTop) - parseFloat(t.paddingBottom)
    return { width: s.width, height: parseFloat(s.height), content, side: t.borderLeftWidth }
  })
  assert.equal(bar.width, '3px')
  assert.equal(bar.side, '1px', 'the bar is not a thick rounded border')
  assert.equal(bar.height, bar.content, 'the bar runs the full height of the text')
  // every toast has the same width, not its text's, so a stack lines up
  const width = await toast.evaluate((el) => [Math.round(el.getBoundingClientRect().width), Math.min(400, innerWidth - 32)])
  assert.equal(width[0], width[1], `toast is ${width[0]}px, expected ${width[1]}px`)
  await toast.click()
})

test('the sidebar divider resizes the menu, remembers it, and resets on double-click', async () => {
  await page.locator('.sb-nav').getByText('Branches', { exact: true }).click()
  const bar = page.locator('.sb-resizer')
  const box = (await bar.boundingBox())!
  const before = (await page.locator('.sb-nav').boundingBox())!.height
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y - 80, { steps: 5 })
  await page.mouse.up()
  const after = (await page.locator('.sb-nav').boundingBox())!.height
  assert.ok(after < before - 40, `menu got smaller (${before} -> ${after})`)
  assert.ok(Number(await page.evaluate(() => localStorage.getItem('squidgit.sidebarNavHeight'))) > 0, 'height saved')
  await bar.dblclick()
  assert.equal(await page.evaluate(() => localStorage.getItem('squidgit.sidebarNavHeight')), null, 'reset')
})

test('graph avatars sit fully inside the graph column', async () => {
  const gap = await page.evaluate(() => {
    const n = document.querySelector('.gcell .gnode')!
    return n.getBoundingClientRect().left - n.closest('.gcell')!.getBoundingClientRect().left
  })
  assert.ok(gap >= 4, `avatar ring has room on the left (${gap}px)`)
})

test('every preference is saved, and theme and colours take effect', async () => {
  await openPreferences()
  const selects = page.locator('.settings select')
  for (let i = 0; i < (await selects.count()); i++) {
    const values = await selects.nth(i).locator('option').evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value))
    const before = JSON.stringify(await prefs())
    await selects.nth(i).selectOption(values[values.length - 1])
    await page.waitForTimeout(300)
    assert.notEqual(JSON.stringify(await prefs()), before, `select ${i} saves`)
    await selects.nth(i).selectOption(values[0])
    await page.waitForTimeout(300)
  }
  await selects.first().selectOption('dark')
  await page.waitForTimeout(200)
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark', 'theme applied')
  await selects.first().selectOption('light')

  const boxes = page.locator('.settings input[type=checkbox]')
  for (let i = 0; i < (await boxes.count()); i++) {
    const before = JSON.stringify(await prefs())
    await boxes.nth(i).click()
    await page.waitForTimeout(300)
    assert.notEqual(JSON.stringify(await prefs()), before, `checkbox ${i} saves`)
    await boxes.nth(i).click()
    await page.waitForTimeout(300)
  }

  await page.getByRole('button', { name: 'Ocean' }).click()
  await page.waitForTimeout(200)
  assert.equal(await cssVar('--accent'), '#3b82f6', 'preset colour applied')
  assert.deepEqual((await prefs()).palette, { accent: '#3b82f6' })
  await page.getByRole('button', { name: 'Reset all' }).click()
  await page.waitForTimeout(200)
  assert.deepEqual((await prefs()).palette, {})
  assert.notEqual(await cssVar('--accent'), '#3b82f6', 'theme colour back')
  await escape()
})

test('author photos switch off and back on', async (t) => {
  const online = await fetch('https://github.com/octocat.png?size=16', { method: 'HEAD' }).then((r) => r.ok, () => false)
  if (!online) return t.skip('GitHub is not reachable')
  const shown = () => page.waitForFunction(() => document.querySelectorAll('.grow .author-av img').length > 0, null, { timeout: 15_000 })
  const toggle = async () => {
    await openPreferences()
    await page.getByText(/Show author photos/).click()
    await page.waitForTimeout(300)
    await escape()
  }
  await shown()
  await toggle()
  await page.waitForTimeout(500)
  assert.equal(await page.locator('.grow .author-av img').count(), 0, 'off: initials only')
  await toggle()
  await shown() // used to stay on initials until a restart
})

test('dragging a tab fades it, marks where it lands, and moves it there', async () => {
  await page.locator('.tab-new').click()
  const names = () => page.evaluate(() => [...document.querySelectorAll('.titlebar .tab .tab-name')].map((e) => e.textContent))
  assert.deepEqual(await names(), ['e2e-repo', 'Home'])
  // HTML5 drag events, as the webview sends them for a real mouse drag
  const fire = (type: string, index: number, side: 'left' | 'right') =>
    page.evaluate(
      ([type, index, side]) => {
        const w = window as unknown as { __dt?: DataTransfer }
        w.__dt ??= new DataTransfer()
        const tab = document.querySelectorAll('.titlebar .tab')[index as number]
        const r = tab.getBoundingClientRect()
        const x = side === 'left' ? r.left + 4 : r.right - 4
        tab.dispatchEvent(new DragEvent(type as string, { bubbles: true, cancelable: true, clientX: x, clientY: r.top + 5, dataTransfer: w.__dt }))
      },
      [type, index, side] as never
    )
  const classes = () => page.evaluate(() => [...document.querySelectorAll('.titlebar .tab')].map((t) => t.className))
  await fire('dragstart', 0, 'left')
  await fire('dragover', 1, 'right')
  await page.waitForTimeout(100)
  const [dragged, target] = await classes()
  assert.match(dragged, /\bdragging\b/, 'the dragged tab fades')
  assert.match(target, /\bdrop-after\b/, 'a marker after Home')
  if (process.env.SQUIDGIT_E2E_SHOTS) await page.screenshot({ path: join(process.env.SQUIDGIT_E2E_SHOTS, 'tab-drag.png') })
  // over its own slot there is nothing to show
  await fire('dragover', 1, 'left')
  await page.waitForTimeout(100)
  assert.ok(!(await classes()).some((c) => /drop-/.test(c)), 'no marker where nothing would change')
  await fire('dragover', 1, 'right')
  await fire('drop', 1, 'right')
  await page.waitForTimeout(200)
  assert.deepEqual(await names(), ['Home', 'e2e-repo'])
  assert.ok(!(await classes()).some((c) => /dragging|drop-/.test(c)), 'markers cleared after the drop')
  // put things back for the tests after this one
  await page.locator('.titlebar .tab', { hasText: 'Home' }).locator('.tab-x').click()
  await page.waitForSelector('.repo:not([hidden]) .sidebar')
})

test('no errors in the page during the whole run', async () => {
  assert.deepEqual(await page.evaluate(() => (window as unknown as { __errors: string[] }).__errors), [])
})
