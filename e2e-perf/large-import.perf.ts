import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { at } from '../mount-path'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const LARGE_FIXTURE = join(ROOT, '.cache', 'large-100k.csv')
const LARGE_FIXTURE_ROWS = 100_000
const TARGET = process.env.PERF_TARGET === 'preview' ? 'production preview (built bundle)' : 'dev server (unminified React)'

const RECIPE_KEY_PREFIX = 'tabelform:recipes:v1:'
const REPLAY_RECIPE_ID = 'recipe-e2e-perf-large'
const REPLAY_RECIPE_NAME = 'Perf replay: trim and deduplicate'
const LARGE_COLUMNS = [
  { name: 'id', occurrence: 1 },
  { name: 'name', occurrence: 1 },
  { name: 'email', occurrence: 1 },
  { name: 'city', occurrence: 1 },
  { name: 'amount', occurrence: 1 },
  { name: 'tag', occurrence: 1 },
]
const REPLAY_OPERATIONS = [
  { type: 'trim', scope: { kind: 'all' } },
  {
    type: 'removeDuplicates',
    keys: { kind: 'columns', columns: [{ name: 'email', occurrence: 1 }] },
    keep: 'first',
    caseSensitive: true,
    compareAfterTrim: false,
  },
]

interface LongTaskRecord {
  startTime: number
  duration: number
}

type WindowWithLongTasks = Window & { __longTasks?: LongTaskRecord[] }

// Runs in the page before the app boots, so tasks during the import itself are captured.
function observeLongTasks(): void {
  const target = window as WindowWithLongTasks
  target.__longTasks = []
  const observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      target.__longTasks?.push({ startTime: entry.startTime, duration: entry.duration })
    }
  })
  observer.observe({ type: 'longtask', buffered: true })
}

async function resetLongTasks(page: Page): Promise<void> {
  await page.evaluate(() => {
    ;(window as WindowWithLongTasks).__longTasks = []
  })
}

async function longTasks(page: Page): Promise<LongTaskRecord[]> {
  return page.evaluate(() => (window as WindowWithLongTasks).__longTasks ?? [])
}

function taskSummary(tasks: LongTaskRecord[]): string {
  const totalMs = tasks.reduce((sum, task) => sum + task.duration, 0)
  const longestMs = tasks.reduce((max, task) => Math.max(max, task.duration), 0)
  return `${tasks.length} task(s), ${Math.round(totalMs).toLocaleString('en-US')} ms total, ${Math.round(longestMs).toLocaleString('en-US')} ms longest`
}

function ensureLargeFixture(): number {
  if (!existsSync(LARGE_FIXTURE)) {
    execFileSync(process.execPath, ['scripts/gen-large-fixture.mjs'], { cwd: ROOT, stdio: 'inherit' })
  }
  return statSync(LARGE_FIXTURE).size
}

// The replay screen keeps this recipe in localStorage only; the test removes exactly the
// keys it can create there.
test.afterEach(async ({ page }) => {
  await page
    .evaluate((prefix) => {
      const keys: string[] = []
      for (let index = 0; index < localStorage.length; index += 1) {
        const key = localStorage.key(index)
        if (key !== null && key.startsWith(prefix)) keys.push(key)
      }
      for (const key of keys) localStorage.removeItem(key)
    }, RECIPE_KEY_PREFIX)
    .catch(() => undefined)
})

test('measures a 100,000-row import and cleaning through the real UI (no timing assertions)', async ({ page }) => {
  test.slow()

  const fileBytes = ensureLargeFixture()

  await page.addInitScript(observeLongTasks)
  await page.goto(at('/clean'))
  await page.getByRole('button', { name: 'Import' }).click()

  const startedAt = Date.now()
  await page.setInputFiles('#csv-file', LARGE_FIXTURE)
  await expect(page.getByRole('table')).toBeVisible()
  const previewMs = Date.now() - startedAt
  const importTasks = await longTasks(page)

  // Correctness of the whole file, asserted so the timings below mean something.
  await expect(page.getByText(`Showing 100 of ${LARGE_FIXTURE_ROWS.toLocaleString('en-US')} rows`)).toBeVisible()
  await expect(page.getByRole('status')).toContainText(`${LARGE_FIXTURE_ROWS.toLocaleString('en-US')} records`)
  const importSummary = await page.getByRole('status').innerText()

  await page.getByRole('button', { name: 'Continue to cleaning' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cleaning workspace')

  await resetLongTasks(page)
  const trimStartedAt = Date.now()
  await page.getByRole('button', { name: 'Add step' }).click()
  await expect(page.getByText(/100,000 rows imported → 100,000 rows now; 1 step/)).toBeVisible({
    timeout: 120_000,
  })
  const trimMs = Date.now() - trimStartedAt
  const trimTasks = await longTasks(page)
  const trimReport = await page
    .getByText(/values changed · .* rows removed · Columns affected:/)
    .last()
    .innerText()

  await page.selectOption('#operation', 'removeDuplicates')
  await resetLongTasks(page)
  const duplicatesStartedAt = Date.now()
  await page.getByRole('button', { name: 'Add step' }).click()
  await expect(page.getByText(/100,000 rows imported → 100,000 rows now; 2 steps/)).toBeVisible({
    timeout: 120_000,
  })
  const duplicatesMs = Date.now() - duplicatesStartedAt
  const duplicatesTasks = await longTasks(page)
  const duplicatesReport = await page
    .getByText(/values changed · .* rows removed · Columns affected:/)
    .last()
    .innerText()

  console.log('')
  console.log('browser measurement (chromium, 1440x900, web worker)')
  console.log(`  target                          ${TARGET}`)
  console.log(`  file                            ${LARGE_FIXTURE_ROWS.toLocaleString('en-US')} data rows, ${fileBytes.toLocaleString('en-US')} bytes`)
  console.log(`  import   setInputFiles -> preview visible   ${previewMs.toLocaleString('en-US')} ms (includes Playwright round trip + visibility poll)`)
  console.log(`           long tasks                        ${taskSummary(importTasks)}`)
  console.log(`           summary                           ${importSummary.replace(/\s+/g, ' ')}`)
  console.log(`  trim     Add step -> summary updated        ${trimMs.toLocaleString('en-US')} ms`)
  console.log(`           long tasks                        ${taskSummary(trimTasks)}`)
  console.log(`           report                            ${trimReport.replace(/\s+/g, ' ')}`)
  console.log(`  duplicates Add step -> summary updated      ${duplicatesMs.toLocaleString('en-US')} ms`)
  console.log(`           long tasks                        ${taskSummary(duplicatesTasks)}`)
  console.log(`           report                            ${duplicatesReport.replace(/\s+/g, ' ')}`)
  console.log('  Import parsing, cleaning and previews run in the module worker; results cross the')
  console.log('  boundary by structured clone. No transferables, paging or cancellation were added.')
  console.log('')
})

test('measures a 100,000-row export through the real UI (no timing assertions)', async ({ page }) => {
  test.slow()

  const fileBytes = ensureLargeFixture()

  await page.addInitScript(observeLongTasks)
  await page.goto(at('/clean'))
  await page.getByRole('button', { name: 'Import' }).click()
  await page.setInputFiles('#csv-file', LARGE_FIXTURE)
  await expect(page.getByRole('table')).toBeVisible()

  await resetLongTasks(page)
  const analysisStartedAt = Date.now()
  await page.getByRole('button', { name: 'Continue to cleaning' }).click()
  await expect(page.getByText('The export will contain 100,000 rows × 6 columns.')).toBeVisible({
    timeout: 120_000,
  })
  const analysisMs = Date.now() - analysisStartedAt
  const analysisTasks = await longTasks(page)

  const button = page.getByRole('button', { name: 'Download CSV' })
  await expect(button).toBeEnabled({ timeout: 120_000 })
  await resetLongTasks(page)
  const exportStartedAt = Date.now()
  const [download] = await Promise.all([page.waitForEvent('download'), button.click()])
  const downloadEventMs = Date.now() - exportStartedAt

  const status = page.getByRole('status').filter({ hasText: 'Downloaded large-100k-cleaned.csv' })
  await expect(status).toBeVisible({ timeout: 120_000 })
  const statusMs = Date.now() - exportStartedAt
  const exportTasks = await longTasks(page)

  const downloadedPath = await download.path()
  if (downloadedPath === null) throw new Error('the download produced no file to read')
  const downloadedBytes = statSync(downloadedPath).size
  const successMessage = (await status.innerText()).replace(/\s+/g, ' ')

  console.log('')
  console.log('export measurement (chromium, 1440x900, web worker)')
  console.log(`  target                          ${TARGET}`)
  console.log(
    `  file                            ${LARGE_FIXTURE_ROWS.toLocaleString('en-US')} data rows, ${fileBytes.toLocaleString('en-US')} bytes`,
  )
  console.log(
    `  analyze  Continue -> summary visible        ${analysisMs.toLocaleString('en-US')} ms (workspace mount, initial apply and export analysis; includes Playwright round trip + visibility poll)`,
  )
  console.log(`           long tasks                        ${taskSummary(analysisTasks)}`)
  console.log(
    `  export   Download CSV -> download event     ${downloadEventMs.toLocaleString('en-US')} ms (serialization, transfer and anchor click)`,
  )
  console.log(
    `           download event -> status visible  ${(statusMs - downloadEventMs).toLocaleString('en-US')} ms`,
  )
  console.log(`           long tasks                        ${taskSummary(exportTasks)}`)
  console.log(
    `           file                              ${download.suggestedFilename()}, ${downloadedBytes.toLocaleString('en-US')} bytes`,
  )
  console.log(`           summary                           ${successMessage}`)
  console.log('  The export analysis and serialization run in the module worker; the page receives the')
  console.log('  finished byte buffer and hands it to the browser download. There is no progress bar')
  console.log('  and no cancellation, and the worker keeps one full export result in memory.')
  console.log('')
})

test('measures a trim and deduplicate replay on the same 100,000-row file (no timing assertions)', async ({
  page,
}) => {  test.slow()

  const fileBytes = ensureLargeFixture()

  await page.addInitScript(observeLongTasks)
  await page.goto(at('/recipes'))
  await page.evaluate((data) => {
    const recipe = {
      schemaVersion: 1,
      id: data.id,
      name: data.name,
      importSettings: { delimiter: 'auto', encoding: 'utf-8', headerRecordIndex: 1 },
      operations: data.operations,
      sourceColumns: data.sourceColumns,
      createdAt: '2026-11-01T09:00:00.000Z',
      updatedAt: '2026-11-01T09:00:00.000Z',
    }
    const prefix = 'tabelform:recipes:v1:'
    localStorage.setItem(`${prefix}index`, JSON.stringify([recipe.id]))
    localStorage.setItem(`${prefix}item:${recipe.id}`, JSON.stringify(recipe))
  }, {
    id: REPLAY_RECIPE_ID,
    name: REPLAY_RECIPE_NAME,
    operations: REPLAY_OPERATIONS,
    sourceColumns: LARGE_COLUMNS,
  })

  await page.goto(at(`/replay/${REPLAY_RECIPE_ID}`))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(REPLAY_RECIPE_NAME)

  await resetLongTasks(page)
  const startedAt = Date.now()
  await page.setInputFiles('#csv-file', LARGE_FIXTURE)
  await expect(page.getByRole('heading', { name: 'Replay result' })).toBeVisible({
    timeout: 120_000,
  })
  const replayMs = Date.now() - startedAt
  const replayTasks = await longTasks(page)

  const resultRegion = page.getByRole('region', { name: 'Replay result' })
  await expect(resultRegion.getByText('Records in: 100,000 records')).toBeVisible()
  const resultSummary = (await resultRegion.innerText()).replace(/\s+/g, ' ')

  console.log('')
  console.log('replay measurement (chromium, 1440x900, web worker)')
  console.log(`  target                          ${TARGET}`)
  console.log(
    `  file                            ${LARGE_FIXTURE_ROWS.toLocaleString('en-US')} data rows, ${fileBytes.toLocaleString('en-US')} bytes`,
  )
  console.log('  recipe                          Trim whitespace (all columns) -> Remove duplicates (1 selected column; keep first)')
  console.log(
    `  replay   setInputFiles -> result visible    ${replayMs.toLocaleString('en-US')} ms (staging, preflight and projection; includes Playwright round trip + visibility poll)`,
  )
  console.log(`           long tasks                        ${taskSummary(replayTasks)}`)
  console.log(`           summary                           ${resultSummary}`)
  console.log('  The staged import and the projection run in the module worker; confirming is not')
  console.log('  part of this measurement, so no workspace adoption is timed here.')
  console.log('')
})
