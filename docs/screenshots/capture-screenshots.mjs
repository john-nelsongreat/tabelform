#!/usr/bin/env node
// P17: captures the 16 README screenshots from a production build served by `vite preview`.
// Lifecycle: build -> own preview child -> real UI clicks -> teardown in a finally block.
// No mocks, no arbitrary sleeps, no fullPage: every shot is a viewport capture of a real state.
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { request } from 'node:http'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT_DIR = join(ROOT, 'docs', 'screenshots')
const SCRIPT_PATH = join(OUT_DIR, 'capture-screenshots.mjs')
const README_PATH = join(ROOT, 'README.md')
const SAMPLE_CSV = join(ROOT, 'src', 'assets', 'sample-customers.csv')
const PORT = 4173
const BASE = `http://localhost:${PORT}/`
const FIXED_TIME = '2026-11-24T12:00:00.000Z'
const THEME_KEY = 'tabelform:theme:v1'
const DESKTOP = { width: 1440, height: 900 }
const MOBILE = { width: 375, height: 812 }
const BUILD_TIMEOUT_MS = 900_000
const SERVE_TIMEOUT_MS = 90_000
const ACTION_TIMEOUT_MS = 60_000
const POLL_MS = 250
const LOG_LINES = 60
const CLIP_TOLERANCE_PX = 1
const MAX_FILE_BYTES = 4 * 1024 * 1024
const MAX_TOTAL_BYTES = 16 * 1024 * 1024
const IS_WINDOWS = process.platform === 'win32'
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const OLD_BRAND = /clean[-_ ]?sheet/i
const SCREENS = ['home', 'import', 'clean', 'recipes', 'replay', 'export', 'not-found']
const MOBILE_FILES = ['mobile-home.png', 'mobile-clean.png']
const EXPORT_SUMMARY = 'The export will contain 28 rows × 6 columns.'
const EXPECTED = [
  ...SCREENS.flatMap((screen) => [`light-${screen}.png`, `dark-${screen}.png`]),
  ...MOBILE_FILES,
]

const failures = []
const captured = []
const geometry = []
let appCommit = ''

const delay = (ms) => new Promise((settled) => setTimeout(settled, ms))
const hasExited = (child) => child.exitCode !== null || child.signalCode !== null
const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex')

function expectOf(file) {
  if (file.startsWith('mobile-')) return { theme: 'light', viewport: MOBILE }
  return { theme: file.startsWith('dark-') ? 'dark' : 'light', viewport: DESKTOP }
}

function pngDimensions(buffer) {
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return null
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
}

function viteCli() {
  const require = createRequire(import.meta.url)
  const pkgPath = require.resolve('vite/package.json')
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
  const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin.vite
  if (typeof bin !== 'string') throw new Error('cannot locate the vite CLI entry point')
  return join(dirname(pkgPath), bin)
}

function probe() {
  return new Promise((settled) => {
    const req = request(
      { hostname: 'localhost', port: PORT, path: '/', method: 'GET', timeout: 1_000 },
      (res) => {
        const status = res.statusCode ?? 0
        res.resume()
        settled({ status, listening: true, reason: 'serving' })
      },
    )
    req.on('timeout', () => {
      req.destroy()
      settled({ status: 0, listening: false, reason: 'timeout' })
    })
    req.on('error', (error) => {
      settled({ status: 0, listening: false, reason: error.code ?? 'error' })
    })
    req.end()
  })
}

function waitForExit(child, ms) {
  if (hasExited(child)) return Promise.resolve(true)
  return new Promise((settled) => {
    const timer = setTimeout(() => settled(false), ms)
    child.once('exit', () => {
      clearTimeout(timer)
      settled(true)
    })
  })
}

async function killTree(child) {
  if (hasExited(child)) return
  if (IS_WINDOWS) {
    await new Promise((settled) => {
      const killer = spawn('taskkill', ['/T', '/F', '/PID', String(child.pid)], { stdio: 'ignore' })
      killer.on('error', () => settled(null))
      killer.on('exit', () => settled(null))
    })
  } else {
    try {
      process.kill(-child.pid, 'SIGTERM')
    } catch {
      child.kill('SIGTERM')
    }
    if (!(await waitForExit(child, 2_000))) {
      try {
        process.kill(-child.pid, 'SIGKILL')
      } catch {
        child.kill('SIGKILL')
      }
    }
  }
  await waitForExit(child, 10_000)
}

function git(args) {
  const run = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' })
  if (run.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${run.stderr.trim()}`)
  return run.stdout.trim()
}

function spawnManaged(commandArgs, options) {
  const child = spawn(commandArgs[0], commandArgs.slice(1), {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    ...options,
  })
  const tail = []
  const capture = (chunk) => {
    tail.push(String(chunk))
    while (tail.length > LOG_LINES) tail.shift()
  }
  child.stdout?.on('data', capture)
  child.stderr?.on('data', capture)
  const exited = new Promise((settled) => {
    child.once('error', (error) => settled({ code: 1, error: String(error) }))
    child.once('exit', (code, signal) => settled({ code: code ?? 1, signal }))
  })
  return { child, tail: () => tail.join('').trim(), exited }
}

async function finish(run, timeoutMs) {
  let timer = null
  const timeout = new Promise((settled) => {
    timer = setTimeout(() => settled({ code: 1, timedOut: true }), timeoutMs)
  })
  const result = await Promise.race([run.exited, timeout])
  if (timer !== null) clearTimeout(timer)
  if (result.timedOut) await killTree(run.child)
  return result
}

function check(id, label, ok, detail) {
  if (!ok) failures.push(`${id} ${label}${detail === '' ? '' : ` — ${detail}`}`)
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${label}${detail === '' ? '' : ` (${detail})`}`)
}

async function ready(page, what, locator) {
  try {
    await locator.first().waitFor({ state: 'visible', timeout: ACTION_TIMEOUT_MS })
  } catch {
    throw new Error(`${what} never became visible`)
  }
}

async function contains(locator, what, needle) {
  const target = locator.first()
  const deadline = Date.now() + ACTION_TIMEOUT_MS
  for (;;) {
    const text = (await target.textContent().catch(() => null)) ?? ''
    if (text.includes(needle)) return
    if (Date.now() > deadline) throw new Error(`${what} never contained "${needle}"`)
    await delay(POLL_MS)
  }
}

async function waitEnabled(locator, what) {
  const target = locator.first()
  const deadline = Date.now() + ACTION_TIMEOUT_MS
  for (;;) {
    const disabled = await target.isDisabled().catch(() => true)
    if (!disabled) return
    if (Date.now() > deadline) throw new Error(`${what} never became enabled`)
    await delay(POLL_MS)
  }
}

async function assertTheme(page, theme) {
  try {
    await page.waitForFunction(
      (expected) => globalThis.document.documentElement.getAttribute('data-theme') === expected,
      theme,
      { timeout: ACTION_TIMEOUT_MS, polling: POLL_MS },
    )
  } catch {
    throw new Error(`data-theme never settled to "${theme}" at ${page.url()}`)
  }
}

async function assertBranding(page, label) {
  const header = (await page.locator('header').first().textContent().catch(() => null)) ?? ''
  const branded = header.includes('Tabelform')
  check(label, 'shell header shows the current brand', branded, branded ? '' : header.trim().slice(0, 80))
  const painted = await page.locator('body').innerText().catch(() => '')
  const stale = OLD_BRAND.exec(painted)
  check(
    label,
    'no pre-rename brand text is painted',
    stale === null,
    stale === null ? '' : `visible text contains "${stale[0]}"`,
  )
}

async function shot(page, file) {
  const path = join(OUT_DIR, file)
  await assertBranding(page, file)
  await page.screenshot({
    path,
    type: 'png',
    scale: 'css',
    animations: 'disabled',
    caret: 'hide',
    fullPage: false,
  })
  const bytes = readFileSync(path)
  const dims = pngDimensions(bytes) ?? { width: 0, height: 0 }
  const wanted = expectOf(file)
  captured.push({
    file,
    theme: wanted.theme,
    viewport: wanted.viewport,
    bytes: bytes.length,
    sha256: sha256(bytes),
  })
  console.log(`  captured ${file} ${dims.width}x${dims.height} ${bytes.length} B`)
}

async function openSeededContext(browser, viewport, theme, state) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    locale: 'en-US',
    timezoneId: 'UTC',
    colorScheme: theme,
  })
  await context.route(/^https?:/i, async (route) => {
    const url = route.request().url()
    if (url.startsWith(BASE)) {
      await route.continue()
      return
    }
    state.blocked.push(url)
    await route.abort('accessdenied')
  })
  const page = await context.newPage()
  page.setDefaultTimeout(ACTION_TIMEOUT_MS)
  page.on('pageerror', (error) => state.pageErrors.push(`${theme}: ${String(error)}`))
  await page.addInitScript(
    ([key, value]) => {
      try {
        globalThis.window.localStorage.setItem(key, value)
      } catch {
        // Storage can be unavailable; the seeded theme is then whatever the app defaults to.
      }
    },
    [THEME_KEY, theme],
  )
  await page.clock.setFixedTime(FIXED_TIME)
  return { context, page }
}

async function addTrimAndDedupeSteps(page) {
  await page.getByRole('button', { name: 'Add step' }).click()
  await ready(page, 'Step 1 summary', page.getByText('Step 1: Trim whitespace (all columns)'))
  await page.selectOption('#operation', 'removeDuplicates')
  await page.getByRole('button', { name: 'Add step' }).click()
  await ready(
    page,
    'Step 2 summary',
    page.getByText('Step 2: Remove duplicates (all columns; keep first)'),
  )
  await ready(
    page,
    'two-step 30 to 28 summary',
    page.getByText(/30 rows imported → 28 rows now; 2 steps/),
  )
}

async function toTop(page) {
  await page.evaluate(() => globalThis.window.scrollTo(0, 0))
}

async function regionClip(page) {
  return page.evaluate(() => {
    const el = globalThis.document.querySelector('[aria-label="Cleaning controls"]')
    if (el === null) return null
    const rect = el.getBoundingClientRect()
    return {
      scrollTop: Math.round(el.scrollTop),
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
      regionTop: Math.round(rect.top),
      regionBottom: Math.round(rect.bottom),
      regionLeft: Math.round(rect.left),
      regionRight: Math.round(rect.right),
    }
  })
}

// A layout rect alone proves nothing about what was painted: an element scrolled outside its
// `overflow-y-auto` ancestor keeps a rect but is clipped away. The clip test plus the
// elementFromPoint hit test are what let this assertion go red for that defect.
async function inspectPainted(page, viewport, clip, target) {
  const box = await target.first().boundingBox()
  if (box === null) return null
  const centre = [Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2)]
  const hit = await target.first().evaluate(
    (el, [x, y]) => {
      const top = globalThis.document.elementFromPoint(x, y)
      return {
        tag: top === null ? 'none' : top.tagName.toLowerCase(),
        selfOrDescendant: top !== null && (top === el || el.contains(top)),
      }
    },
    centre,
  )
  const tol = CLIP_TOLERANCE_PX
  return {
    box,
    centre,
    inClip:
      box.x >= clip.regionLeft - tol &&
      box.y >= clip.regionTop - tol &&
      box.x + box.width <= clip.regionRight + tol &&
      box.y + box.height <= clip.regionBottom + tol,
    inViewport:
      box.x >= -tol &&
      box.y >= -tol &&
      box.x + box.width <= viewport.width + tol &&
      box.y + box.height <= viewport.height + tol,
    hitTag: hit.tag,
    hitOk: hit.selfOrDescendant,
  }
}

function paintedVerdict(record) {
  if (record === null) return 'rect=none clip=false viewport=false hit=MISS:none'
  const { box, centre } = record
  return (
    `rect=[${Math.round(box.x)}..${Math.round(box.x + box.width)}]x` +
    `[${Math.round(box.y)}..${Math.round(box.y + box.height)}] ` +
    `clip=${record.inClip} viewport=${record.inViewport} ` +
    `hit=${record.hitOk ? record.hitTag : `MISS:${record.hitTag}`}@${centre[0]},${centre[1]}`
  )
}

// The export summary can end up above the panel's own clip once the scroller is at its
// bottom, so the frame is chosen by measuring instead of assuming the bottom of the list
// shows every claim the picture has to carry.
async function frameExportEvidence(page) {
  const summary = page.getByText(EXPORT_SUMMARY)
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const clip = await regionClip(page)
    const box = await summary.first().boundingBox()
    if (clip === null || box === null) return
    const need = Math.round(clip.regionTop + 8 - box.y)
    if (need <= 0) return
    await page.evaluate((dy) => {
      const el = globalThis.document.querySelector('[aria-label="Cleaning controls"]')
      if (el !== null) el.scrollTop -= dy
    }, need)
  }
}

async function exportGeometry(page, label) {
  const viewport = page.viewportSize() ?? DESKTOP
  const clip = await regionClip(page)
  const items = [
    ['summary', page.getByText(EXPORT_SUMMARY)],
    [
      'warning',
      page.getByText('Found 3 values and 0 headers that start with a formula character.'),
    ],
    ['download', page.getByRole('button', { name: 'Download CSV' })],
  ]
  const parts = []
  let ok = clip !== null
  for (const [name, target] of items) {
    const record = clip === null ? null : await inspectPainted(page, viewport, clip, target)
    const visible = record !== null && record.inClip && record.inViewport && record.hitOk
    ok = ok && visible
    parts.push(`${name} ${paintedVerdict(record)}`)
  }
  const detail =
    `${parts.join(' | ')} | region=${JSON.stringify(clip)} viewport=${viewport.width}x${viewport.height}`
  geometry.push(`${label}: ${ok ? 'all three painted' : 'clipped'} — ${detail}`)
  check(
    'extra-export-geometry',
    `${label}: export summary, formula warning and enabled Download CSV are each inside the ` +
      'Cleaning controls clip, inside the viewport, and hit-tested at their centre',
    ok,
    detail,
  )
}

async function captureDesktop(browser, theme, state) {
  const { context, page } = await openSeededContext(browser, DESKTOP, theme, state)
  try {
    await page.goto(BASE, { waitUntil: 'load' })
    await ready(page, `${theme} Home H1`, page.getByRole('heading', { level: 1, name: 'Tabelform' }))
    await ready(page, `${theme} Import CSV nav`, page.getByRole('link', { name: 'Import CSV' }))
    await assertTheme(page, theme)
    await shot(page, `${theme}-home.png`)

    await page.getByRole('button', { name: 'Try the sample file' }).click()
    await ready(
      page,
      `${theme} Import H1`,
      page.getByRole('heading', { level: 1, name: 'Import a CSV' }),
    )
    await ready(page, `${theme} sample file name`, page.getByText('File: sample-customers.csv'))
    await ready(
      page,
      `${theme} 30-record status`,
      page.getByRole('status').filter({ hasText: '30 records' }),
    )
    await ready(page, `${theme} imported table`, page.getByRole('table'))
    await assertTheme(page, theme)
    await shot(page, `${theme}-import.png`)

    await page.getByRole('button', { name: 'Continue to cleaning' }).click()
    await ready(
      page,
      `${theme} Cleaning H1`,
      page.getByRole('heading', { level: 1, name: 'Cleaning workspace' }),
    )
    await addTrimAndDedupeSteps(page)
    await toTop(page)
    await assertTheme(page, theme)
    await shot(page, `${theme}-clean.png`)

    await page.getByRole('button', { name: 'Save steps as a recipe' }).click()
    const form = page.getByRole('form', { name: 'Save steps as a recipe' })
    const nameField = form.getByLabel('Recipe name')
    await ready(page, `${theme} recipe name field`, nameField)
    await nameField.fill('Sample cleanup')
    await form.getByRole('button', { name: 'Save recipe' }).click()
    await ready(
      page,
      `${theme} recipe saved status`,
      page.getByRole('status').filter({ hasText: 'Recipe saved.' }),
    )
    await page.getByRole('link', { name: 'View recipes' }).click()
    await ready(page, `${theme} Recipes H1`, page.getByRole('heading', { level: 1, name: 'Recipes' }))
    const card = page
      .getByRole('list', { name: 'Saved recipes' })
      .getByRole('listitem')
      .filter({ has: page.getByRole('heading', { level: 2, name: 'Sample cleanup' }) })
    await ready(page, `${theme} saved recipe card`, card)
    await card.getByRole('button', { name: 'View steps' }).click()
    await ready(page, `${theme} expanded recipe steps`, card.getByRole('button', { name: 'Hide steps' }))
    await assertTheme(page, theme)
    await shot(page, `${theme}-recipes.png`)

    await card.getByRole('link', { name: 'Replay' }).click()
    await ready(
      page,
      `${theme} Replay H1`,
      page.getByRole('heading', { level: 1, name: 'Sample cleanup' }),
    )
    await page.setInputFiles('#csv-file', SAMPLE_CSV)
    const result = page.getByRole('region', { name: 'Replay result' })
    await ready(page, `${theme} replay result region`, result)
    await contains(result, `${theme} replay records in`, 'Records in: 30 records')
    await contains(result, `${theme} replay records out`, 'Records after the recipe: 28 records')
    await contains(result, `${theme} replay rows removed`, 'Rows removed: 2')
    await contains(result, `${theme} replay values changed`, 'Values changed: 3')
    await result.scrollIntoViewIfNeeded()
    await assertTheme(page, theme)
    await shot(page, `${theme}-replay.png`)

    await page.getByRole('link', { name: 'Cleaning', exact: true }).click()
    await ready(
      page,
      `${theme} two-step summary after navigating back`,
      page.getByText(/30 rows imported → 28 rows now; 2 steps/),
    )
    await ready(page, `${theme} export heading`, page.locator('#export-heading'))
    await ready(
      page,
      `${theme} export row and column summary`,
      page.getByText(EXPORT_SUMMARY),
    )
    await ready(
      page,
      `${theme} formula warning line`,
      page.getByText('Found 3 values and 0 headers that start with a formula character.'),
    )
    // The heading->download span (826px) exceeds this region's 760px clip at 1440x900, so the two
    // cannot share a frame; P17-R1 keeps the download control and its evidence in the image.
    await page.evaluate(() => {
      const el = globalThis.document.getElementById('export-heading')
      if (el !== null) el.scrollIntoView({ block: 'start', inline: 'nearest' })
    })
    await page.evaluate(() => {
      const el = globalThis.document.querySelector('[aria-label="Cleaning controls"]')
      if (el !== null) el.scrollTop = el.scrollHeight
    })
    const download = page.getByRole('button', { name: 'Download CSV' })
    await ready(page, `${theme} Download CSV control`, download)
    await waitEnabled(download, `${theme} Download CSV control`)
    await assertTheme(page, theme)
    await frameExportEvidence(page)
    await exportGeometry(page, `${theme} export`)
    await shot(page, `${theme}-export.png`)

    await page.goto(`${BASE}__p17_not_found__`, { waitUntil: 'load' })
    await ready(
      page,
      `${theme} not found H1`,
      page.getByRole('heading', { level: 1, name: 'Page not found' }),
    )
    await ready(page, `${theme} back link`, page.getByRole('link', { name: 'Back to Tabelform' }))
    await assertTheme(page, theme)
    await shot(page, `${theme}-not-found.png`)
  } finally {
    await context.close()
  }
}

async function captureMobile(browser, state) {
  const { context, page } = await openSeededContext(browser, MOBILE, 'light', state)
  try {
    await page.goto(BASE, { waitUntil: 'load' })
    await ready(page, 'mobile Home H1', page.getByRole('heading', { level: 1, name: 'Tabelform' }))
    await ready(page, 'mobile Open navigation control', page.getByRole('button', { name: 'Open navigation' }))
    // Below the 900px `nav` breakpoint the sidebar is mounted but `invisible -translate-x-full`,
    // so its links leave the accessibility tree and a role locator cannot see them. The link is
    // asserted in the DOM here; opening the drawer would cover the Home screen in this image.
    const navState = await page.evaluate(() => {
      const link = globalThis.document.querySelector('a[href="/import"]')
      const nav = globalThis.document.querySelector('nav[aria-label="Main"]')
      return {
        anchor: link?.textContent?.trim() ?? 'absent',
        navVisibility: nav === null ? 'no nav' : globalThis.getComputedStyle(nav).visibility,
        innerWidth: globalThis.innerWidth,
      }
    })
    check(
      'extra-mobile-nav',
      'mobile Home carries the Import CSV nav link in the DOM',
      navState.anchor.includes('Import CSV'),
      JSON.stringify(navState),
    )
    await assertTheme(page, 'light')
    await shot(page, 'mobile-home.png')

    await page.getByRole('button', { name: 'Try the sample file' }).click()
    await ready(page, 'mobile sample file name', page.getByText('File: sample-customers.csv'))
    await ready(
      page,
      'mobile 30-record status',
      page.getByRole('status').filter({ hasText: '30 records' }),
    )
    await page.getByRole('button', { name: 'Continue to cleaning' }).click()
    await ready(
      page,
      'mobile Cleaning H1',
      page.getByRole('heading', { level: 1, name: 'Cleaning workspace' }),
    )
    await addTrimAndDedupeSteps(page)
    await toTop(page)
    const widths = await page.evaluate(() => ({
      scrollWidth: globalThis.document.documentElement.scrollWidth,
      innerWidth: globalThis.innerWidth,
    }))
    check(
      'extra-mobile-width',
      'mobile clean page has no sideways scroll',
      widths.scrollWidth <= widths.innerWidth,
      `scrollWidth=${widths.scrollWidth} innerWidth=${widths.innerWidth}`,
    )
    await assertTheme(page, 'light')
    await shot(page, 'mobile-clean.png')
  } finally {
    await context.close()
  }
}

function buildManifest(browserVersion, commit) {
  const totalBytes = captured.reduce((sum, image) => sum + image.bytes, 0)
  return {
    schemaVersion: 1,
    appSourceCommit: commit,
    captureScriptSha256: sha256(readFileSync(SCRIPT_PATH)),
    capturedAt: new Date().toISOString(),
    fixedTime: FIXED_TIME,
    browser: { name: 'chromium', version: browserVersion },
    target: 'production preview (built bundle)',
    totalBytes,
    images: captured.map((image) => ({
      file: image.file,
      theme: image.theme,
      viewport: { width: image.viewport.width, height: image.viewport.height },
      bytes: image.bytes,
      sha256: image.sha256,
    })),
  }
}

function validate(manifest, state) {
  const onDisk = readdirSync(OUT_DIR)
    .filter((name) => name.toLowerCase().endsWith('.png'))
    .sort()
  const missing = EXPECTED.filter((name) => !onDisk.includes(name))
  const extra = onDisk.filter((name) => !EXPECTED.includes(name))
  check(
    '1',
    'the PNG set is exactly the 16 expected filenames',
    missing.length === 0 && extra.length === 0,
    `missing=[${missing.join(' ')}] extra=[${extra.join(' ')}]`,
  )

  const rows = []
  let signatureOk = true
  let dimensionsOk = true
  let sizeOk = true
  for (const name of EXPECTED) {
    const path = join(OUT_DIR, name)
    if (!existsSync(path)) {
      signatureOk = false
      dimensionsOk = false
      sizeOk = false
      continue
    }
    const buffer = readFileSync(path)
    if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) signatureOk = false
    const dims = pngDimensions(buffer)
    const wanted = expectOf(name).viewport
    if (dims === null || dims.width !== wanted.width || dims.height !== wanted.height) {
      dimensionsOk = false
      console.error(`  bad dimensions: ${name} -> ${JSON.stringify(dims)}`)
    }
    if (buffer.length === 0 || buffer.length > MAX_FILE_BYTES) {
      sizeOk = false
      console.error(`  bad size: ${name} -> ${buffer.length} B`)
    }
    rows.push({ name, bytes: buffer.length, sha256: sha256(buffer), dims })
  }
  check('2', 'every PNG carries the standard PNG signature', signatureOk, `${rows.length} read`)
  const dimMatches = rows.filter((row) => {
    const wanted = expectOf(row.name).viewport
    return row.dims !== null && row.dims.width === wanted.width && row.dims.height === wanted.height
  }).length
  check(
    '3',
    'IHDR width and height equal the expected viewport for each file',
    dimensionsOk,
    `${dimMatches} of ${EXPECTED.length} match`,
  )
  const totalBytes = rows.reduce((sum, row) => sum + row.bytes, 0)
  check(
    '4',
    'each file is nonempty and <= 4 MiB, and the total is <= 16 MiB',
    sizeOk && totalBytes <= MAX_TOTAL_BYTES,
    `total=${totalBytes} B of ${MAX_TOTAL_BYTES} B`,
  )
  check(
    '5',
    'all 16 SHA-256 values are distinct',
    new Set(rows.map((row) => row.sha256)).size === EXPECTED.length,
    `distinct=${new Set(rows.map((row) => row.sha256)).size} of ${EXPECTED.length}`,
  )
  const byName = new Map(rows.map((row) => [row.name, row.sha256]))
  const sameThemePair = SCREENS.filter(
    (screen) => byName.get(`light-${screen}.png`) === byName.get(`dark-${screen}.png`),
  )
  check(
    '6',
    'light and dark hashes differ on all seven desktop screens',
    sameThemePair.length === 0,
    sameThemePair.join(' '),
  )
  check(
    '7',
    'appSourceCommit equals the clean HEAD this build came from',
    manifest !== null && manifest.appSourceCommit === appCommit,
    manifest === null ? 'manifest not written' : manifest.appSourceCommit,
  )
  check(
    '8',
    'captureScriptSha256 equals this script',
    manifest !== null && manifest.captureScriptSha256 === sha256(readFileSync(SCRIPT_PATH)),
    manifest === null ? 'manifest not written' : manifest.captureScriptSha256,
  )

  const readme = readFileSync(README_PATH, 'utf8')
  const links = [...readme.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)].map((match) => match[1])
  const names = links.map((link) => link.split('/').pop() ?? link)
  const counts = new Map()
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1)
  const notOnce = EXPECTED.filter((file) => (counts.get(file) ?? 0) !== 1)
  const stray = [...counts.keys()].filter((name) => !EXPECTED.includes(name))
  check(
    '9',
    'README has one image link per PNG and the linked set equals the PNG set',
    notOnce.length === 0 && stray.length === 0,
    `links=${links.length} not_once=[${notOnce.join(' ')}] stray=[${stray.join(' ')}]`,
  )
  const remote = links.filter((link) => /^https?:/i.test(link))
  check('9b', 'no README image link points at a remote URL', remote.length === 0, remote.join(' '))

  const h2 = [...readme.matchAll(/^## (.+)$/gm)].map((match) => match[1])
  const at = (title) => h2.indexOf(title)
  const orderOk =
    at('Screenshots') !== -1 &&
    at('Requirements') !== -1 &&
    at('Screenshots') < at('Requirements') &&
    at('Layout') !== -1 &&
    ['Limitations', 'Privacy', 'Roadmap', 'Licence'].every((title) => at(title) > at('Layout'))
  const appended = ['Limitations', 'Privacy', 'Roadmap', 'Licence'].map((title) => at(title))
  const appendedOrder = appended.every((value, index) => index === 0 || value > appended[index - 1])
  check(
    '10',
    'required H2 headings exist in the mandated order',
    orderOk && appendedOrder,
    `Screenshots=${at('Screenshots')} Requirements=${at('Requirements')} Layout=${at('Layout')} Limitations=${appended[0]} Privacy=${appended[1]} Roadmap=${appended[2]} Licence=${appended[3]}`,
  )

  const baseline = git(['show', 'pre-P17:README.md'])
  const baselineH2 = [...baseline.matchAll(/^## (.+)$/gm)].map((match) => match[1])
  let cursor = -1
  const lost = []
  const moved = []
  for (const title of baselineH2) {
    const found = h2.indexOf(title, cursor + 1)
    if (found === -1) {
      if (h2.includes(title)) moved.push(title)
      else lost.push(title)
    } else {
      cursor = found
    }
  }
  check(
    '11',
    'every pre-P17 H2 survives in the same relative order',
    lost.length === 0 && moved.length === 0,
    `scanned=${baselineH2.length} missing=[${lost.join(' ')}] reordered=[${moved.join(' ')}]`,
  )

  const reread = existsSync(join(OUT_DIR, 'manifest.json'))
    ? JSON.parse(readFileSync(join(OUT_DIR, 'manifest.json'), 'utf8'))
    : null
  const entries = Array.isArray(reread?.images) ? reread.images : []
  const manifestMatches =
    entries.length === EXPECTED.length &&
    entries.every((image) => {
      const row = rows.find((candidate) => candidate.name === image.file)
      return (
        row !== undefined &&
        row.bytes === image.bytes &&
        row.sha256 === image.sha256 &&
        image.viewport?.width === expectOf(image.file).viewport.width &&
        image.viewport?.height === expectOf(image.file).viewport.height
      )
    })
  check(
    '12',
    'manifest re-read from disk has 16 entries matching the files',
    manifestMatches,
    `entries=${entries.length}`,
  )
  check(
    '13',
    'no external request was attempted and no page error escaped',
    state.blocked.length === 0 && state.pageErrors.length === 0,
    `blocked=[${state.blocked.slice(0, 3).join(' ')}] page_errors=${state.pageErrors.length}`,
  )
  return { totalBytes, rows }
}

async function main() {
  const startedAt = Date.now()
  let run = null
  let browser = null
  const state = { blocked: [], pageErrors: [] }
  let manifest = null
  let code = 0

  const stop = (signal) => {
    console.error(`capture-screenshots: interrupted by ${signal}.`)
    code = 1
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)

  try {
    if (!existsSync(SAMPLE_CSV)) throw new Error(`the bundled sample CSV is missing: ${SAMPLE_CSV}`)
    if (!existsSync(SCRIPT_PATH)) throw new Error(`this script is not at ${SCRIPT_PATH}`)
    appCommit = git(['rev-parse', 'HEAD'])
    const dirty = git(['status', '--porcelain', '--untracked-files=no'])
    check(
      '0',
      'the tracked tree is clean, so the built bundle maps to exactly one commit',
      dirty === '',
      dirty === '' ? appCommit : dirty.split('\n').slice(0, 4).join(' | '),
    )
    console.log(`capture-screenshots: app source commit ${appCommit}`)
    mkdirSync(OUT_DIR, { recursive: true })

    const before = await probe()
    if (before.listening) {
      throw new Error(
        `port ${PORT} is already serving (HTTP ${before.status}); refusing to reuse or kill a foreign server`,
      )
    }

    for (const name of readdirSync(OUT_DIR).filter((file) => file.toLowerCase().endsWith('.png'))) {
      unlinkSync(join(OUT_DIR, name))
    }

    const cli = viteCli()
    console.log('capture-screenshots: fresh production build')
    const buildRun = spawnManaged([process.execPath, cli, 'build'], {})
    const build = await finish(buildRun, BUILD_TIMEOUT_MS)
    if (build.code !== 0) {
      console.error(buildRun.tail())
      throw new Error(`vite build exited ${build.code}${build.timedOut ? ' (timed out)' : ''}`)
    }

    console.log('capture-screenshots: starting vite preview')
    run = spawnManaged(
      [process.execPath, cli, 'preview', '--port', String(PORT), '--strictPort'],
      { detached: !IS_WINDOWS },
    )
    const deadline = Date.now() + SERVE_TIMEOUT_MS
    let serving = false
    while (!serving && Date.now() < deadline) {
      if (hasExited(run.child)) {
        throw new Error(`vite preview exited early\n${run.tail()}`)
      }
      const attempt = await probe()
      serving = attempt.status === 200
      if (!serving) await delay(POLL_MS)
    }
    if (!serving) throw new Error(`no HTTP 200 from ${BASE} within ${SERVE_TIMEOUT_MS} ms\n${run.tail()}`)
    console.log(`capture-screenshots: preview is serving ${BASE}`)

    browser = await chromium.launch()
    const browserVersion = await browser.version()
    console.log(`capture-screenshots: chromium ${browserVersion}`)

    for (const theme of ['light', 'dark']) {
      console.log(`capture-screenshots: desktop ${theme}`)
      await captureDesktop(browser, theme, state)
    }
    console.log('capture-screenshots: mobile light')
    await captureMobile(browser, state)

    manifest = buildManifest(browserVersion, appCommit)
    writeFileSync(join(OUT_DIR, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
    console.log(`capture-screenshots: wrote manifest.json (${manifest.images.length} entries)`)
  } catch (error) {
    console.error(`capture-screenshots: ${String(error)}`)
    code = 1
  } finally {
    if (browser !== null) await browser.close().catch(() => undefined)
    if (run !== null) await killTree(run.child)
    process.off('SIGINT', stop)
    process.off('SIGTERM', stop)
    const after = await probe()
    check(
      '14',
      'the preview child is gone and port 4173 is free',
      !after.listening,
      after.listening ? `still serving HTTP ${after.status}` : after.reason,
    )
  }

  const measured = validate(manifest, state)
  if (failures.length > 0) code = 1

  console.log('\n--- export geometry ---')
  for (const line of geometry) console.log(line)

  console.log('\n--- summary ---')
  console.log(`browser          chromium ${manifest?.browser.version ?? 'unknown'}`)
  console.log(`app source commit ${appCommit === '' ? 'unknown' : appCommit}`)
  console.log(`capturedAt        ${manifest?.capturedAt ?? 'not written'}`)
  console.log(`fixedTime         ${FIXED_TIME}`)
  console.log(`total PNG bytes   ${measured.totalBytes}`)
  for (const row of measured.rows) {
    const size = row.dims === null ? 'unreadable' : `${row.dims.width}x${row.dims.height}`
    console.log(
      `  ${row.name.padEnd(22)} ${size.padEnd(11)} ${String(row.bytes).padStart(9)} B  ${row.sha256.slice(0, 16)}`,
    )
  }
  for (const row of EXPECTED.filter((file) => !measured.rows.some((entry) => entry.name === file))) {
    console.log(`  ${row.padEnd(22)} MISSING`)
  }
  console.log(`elapsed           ${((Date.now() - startedAt) / 1000).toFixed(2)} s`)
  console.log(`validation        ${failures.length === 0 ? 'PASS' : `FAIL (${failures.length})`}`)
  for (const failure of failures) console.error(`  failed: ${failure}`)
  return code
}

process.exitCode = await main()
