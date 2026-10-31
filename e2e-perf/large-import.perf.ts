import { expect, test } from '@playwright/test'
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

test('measures a 100,000-row import through the real UI (no timing assertions)', async ({ page }) => {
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

  const longTasks = await page.evaluate(() => (window as WindowWithLongTasks).__longTasks ?? [])
  const totalMs = longTasks.reduce((sum, task) => sum + task.duration, 0)
  const longestMs = longTasks.reduce((max, task) => Math.max(max, task.duration), 0)

  // Correctness of the whole file, asserted so the timings below mean something.
  await expect(page.getByText(`Showing 100 of ${LARGE_FIXTURE_ROWS.toLocaleString('en-US')} rows`)).toBeVisible()
  await expect(page.getByRole('status')).toContainText(`${LARGE_FIXTURE_ROWS.toLocaleString('en-US')} records`)
  const summary = await page.getByRole('status').innerText()

  console.log('')
  console.log('browser import measurement (chromium, 1440x900, no Web Worker)')
  console.log(`  target                     ${TARGET}`)
  console.log(`  file                       ${LARGE_FIXTURE_ROWS.toLocaleString('en-US')} data rows, ${fileBytes.toLocaleString('en-US')} bytes`)
  console.log(`  setInputFiles -> preview   ${previewMs.toLocaleString('en-US')} ms (includes Playwright round trip + visibility poll)`)
  console.log(`  long tasks                 ${longTasks.length} task(s), ${Math.round(totalMs).toLocaleString('en-US')} ms total, ${Math.round(longestMs).toLocaleString('en-US')} ms longest`)
  console.log(`  summary                    ${summary.replace(/\s+/g, ' ')}`)
  console.log('  Web Worker trigger in BEHAVIOR section 10 is about 200 ms; no worker added and nothing optimized.')
  console.log('')
})
