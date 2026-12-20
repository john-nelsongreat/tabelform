import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { at } from '../mount-path'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FIXTURE_DIR = join(ROOT, 'fixtures')
const LARGE_FIXTURE = join(ROOT, '.cache', 'large-100k.csv')
const LARGE_FIXTURE_ROWS = 100_000

// Written out so the test pins the exact user-visible sentence.
const FALLBACK_NOTICE =
  'Background processing is unavailable; Tabelform is running on the main page, which may freeze on large files.'

const fixture = (name: string): string => join(FIXTURE_DIR, name)

async function openImportScreen(page: Page): Promise<void> {
  await page.goto(at('/clean'))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cleaning workspace')
  await expect(page.getByLabel('Choose a CSV or Excel workbook')).toBeAttached()
}

async function headerLabels(page: Page): Promise<string[]> {
  const labels = await page.getByRole('columnheader').allInnerTexts()
  return labels.map((label) => label.replace(/\s+/g, ' ').trim())
}

function ensureLargeFixture(): void {
  if (!existsSync(LARGE_FIXTURE)) {
    execFileSync(process.execPath, ['scripts/gen-large-fixture.mjs'], { cwd: ROOT, stdio: 'inherit' })
  }
}

test.describe('web worker', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('constructs exactly one worker and cleans the messy fixture through it', async ({ page }) => {
    await page.addInitScript(() => {
      const holder = window as Window & { __workerCount?: number }
      holder.__workerCount = 0
      const Original = window.Worker
      class CountingWorker extends Original {
        constructor(url: string | URL, options?: WorkerOptions) {
          super(url, options)
          holder.__workerCount = (holder.__workerCount ?? 0) + 1
        }
      }
      Object.defineProperty(window, 'Worker', {
        configurable: true,
        writable: true,
        value: CountingWorker,
      })
    })

    await openImportScreen(page)
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('customers-messy.csv'))
    // The first worker of the run pays for the dev server compiling the worker chunk.
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('5 records', { timeout: 30_000 })
    await expect(page.getByText(FALLBACK_NOTICE)).toHaveCount(0)
    expect(await page.evaluate(() => (window as Window & { __workerCount?: number }).__workerCount)).toBe(1)

    await page.getByRole('button', { name: 'Continue to cleaning' }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cleaning workspace')

    await page.getByRole('button', { name: 'Preview effect' }).click()
    await expect(
      page.getByRole('heading', { name: 'Preview: Trim whitespace (all columns)' }),
    ).toBeVisible()
    await expect(page.getByText('Values changed: 2')).toBeVisible()

    await page.getByRole('button', { name: 'Add step' }).click()
    await expect(
      page.getByText('2 values changed · 0 rows removed · Columns affected: name'),
    ).toBeVisible()

    await page.getByRole('button', { name: 'Cleaned' }).click()
    const cleaned = page.getByRole('region', { name: 'Cleaned data rows' })
    await expect(cleaned.getByText('Changed', { exact: true })).toHaveCount(2)
    await expect(cleaned).toContainText('Ada Lovelace')
    await expect(cleaned).toContainText('Grace Hopper')

    expect(await page.evaluate(() => (window as Window & { __workerCount?: number }).__workerCount)).toBe(1)
  })

  test('keeps the page responsive during a 100,000-row import', async ({ page }) => {
    test.slow()
    ensureLargeFixture()

    await openImportScreen(page)
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( LARGE_FIXTURE)
    await expect(page.getByLabel('Import validation status')).toContainText(
      'Validating selected file before replacing the active dataset.',
    )
    await expect(page.getByRole('button', { name: 'Importing…' })).toBeDisabled()

    // The shell remains interactive while the large CSV is parsed in the Worker.
    const themeToggle = page.getByRole('button', { name: /Switch to (dark|light) theme/ })
    await themeToggle.click()
    await expect(page.getByRole('button', { name: /Switch to (dark|light) theme/ })).toBeVisible()

    await expect(page.getByRole('table')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText(
      `${LARGE_FIXTURE_ROWS.toLocaleString('en-US')} records`,
      { timeout: 30_000 },
    )
    await expect(page.getByText(FALLBACK_NOTICE)).toHaveCount(0)
  })

  test('a later unified upload replaces the current import with fresh default settings', async ({ page }) => {
    test.slow()
    ensureLargeFixture()

    await openImportScreen(page)
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( LARGE_FIXTURE)
    await expect(page.getByLabel('Delimiter')).toBeVisible()

    await page.selectOption('#delimiter', ';')

    await page.goto(at('/clean'))
    await page.getByRole('button', { name: 'Import' }).click()
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles(fixture('customers-clean.csv'))

    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('customers-clean.csv', { timeout: 30_000 })
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('3 records')
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('Delimiter: comma (detected by Tabelform)')
    await expect(page.getByRole('table')).toContainText('Ada Lovelace')
    expect(await headerLabels(page)).toEqual(['id', 'name', 'email', 'city'])
  })

  test('shows the fallback notice and still imports when Worker is unavailable', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'Worker', {
        configurable: true,
        writable: true,
        value: undefined,
      })
    })

    await openImportScreen(page)
    await expect(page.getByText(FALLBACK_NOTICE)).toBeVisible()

    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('customers-clean.csv'))

    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('3 records')
    await expect(page.getByRole('table')).toContainText('Ada Lovelace')
    await expect(page.getByText(FALLBACK_NOTICE)).toBeVisible()
  })
})
