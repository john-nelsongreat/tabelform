import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const LARGE_FIXTURE = join(ROOT, '.cache', 'large-100k.csv')
const LARGE_FIXTURE_ROWS = 100_000
const TARGET = process.env.PERF_TARGET === 'preview' ? 'production preview (built bundle)' : 'dev server (unminified React)'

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

test('measures a 100,000-row import and cleaning through the real UI (no timing assertions)', async ({ page }) => {
  test.slow()

  if (!existsSync(LARGE_FIXTURE)) {
    execFileSync(process.execPath, ['scripts/gen-large-fixture.mjs'], { cwd: ROOT, stdio: 'inherit' })
  }
  const fileBytes = statSync(LARGE_FIXTURE).size

  await page.addInitScript(observeLongTasks)
  await page.goto('/import')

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
