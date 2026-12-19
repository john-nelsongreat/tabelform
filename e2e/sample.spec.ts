import { expect, test, type Page } from '@playwright/test'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { at } from '../mount-path'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SAMPLE_CSV = join(ROOT, 'src', 'assets', 'sample-customers.csv')

const NON_ASCII_SEVEN =
  '7 values contain non-ASCII characters. Excel on Windows shows them garbled unless the BOM option is on.'

const RECIPE_KEY_PREFIX = 'tabelform:recipes:v1:'

async function clearRecipeKeys(page: Page): Promise<void> {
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
}

test.afterEach(async ({ page }) => {
  await clearRecipeKeys(page)
})

/** Upload method: clicking the in-page "Try the sample file" button (bundled bytes, no file input). */
async function openSampleFromHome(page: Page): Promise<void> {
  await page.goto(at('/'))
  await page.getByRole('button', { name: 'Try the sample file' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Cleaning workspace' })).toBeVisible()
  await expect(page.getByText(/30 rows imported → 30 rows now/)).toBeVisible()
}

/** Upload method: clicking the in-page "Try the sample file" button on the empty import screen. */
async function openSampleFromImport(page: Page): Promise<void> {
  await page.goto(at('/import?unified=1'))
  await page.getByRole('button', { name: 'Try the sample file' }).click()
  await expect(page.getByText('File: sample-customers.csv')).toBeVisible()
}

async function continueToCleaning(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Continue to cleaning' }).click()
  await expect(page).toHaveURL(/\/clean$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cleaning workspace')
}

async function addTrimAndDedupeSteps(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Add step' }).click()
  await expect(page.getByText('Step 1: Trim whitespace (all columns)')).toBeVisible()

  await page.selectOption('#operation', 'removeDuplicates')
  await page.getByRole('button', { name: 'Add step' }).click()
  await expect(page.getByText('Step 2: Remove duplicates (all columns; keep first)')).toBeVisible()
  // The exact duplicate and the second empty row are removed: 30 → 28.
  await expect(page.getByText(/30 rows imported → 28 rows now; 2 steps/)).toBeVisible()
}

test.describe('sample data at 1440 px', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('opens the bundled sample from Home through the normal import path', async ({ page }) => {
    await openSampleFromHome(page)

    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('30 records')
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('6 columns')
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('sample-customers.csv')
    await expect(page.getByRole('heading', { name: 'Warnings' })).toHaveCount(0)
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Try the sample file' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Download original file' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Continue to cleaning' })).toBeVisible()
  })

  test('offers the sample in the import empty state until a real upload replaces it', async ({
    page,
  }) => {
    await page.goto(at('/import?unified=1'))
    await expect(
      page.getByRole('heading', { level: 2, name: 'Sample data (fictional)' }),
    ).toBeVisible()
    await expect(page.getByRole('button', { name: 'Try the sample file' })).toBeVisible()

    await openSampleFromImport(page)
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('30 records')

    // Upload method: Playwright's setInputFiles on the labelled file input.
    await page.goto(at('/clean'))
    await page.getByRole('button', { name: 'Import' }).click()
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles(join(ROOT, 'fixtures', 'customers-messy.csv'))
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('5 records')
    await expect(page.getByText('File: customers-messy.csv')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Try the sample file' })).toHaveCount(0)
    await expect(
      page.getByRole('heading', { level: 2, name: 'Sample data (fictional)' }),
    ).toHaveCount(0)
  })

  test('cleans the sample, saves a recipe and replays it on the same bundled file', async ({
    page,
  }) => {
    await openSampleFromImport(page)
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('30 records')
    await continueToCleaning(page)

    await expect(page.getByText(/30 rows imported → 30 rows now/)).toBeVisible()
    await addTrimAndDedupeSteps(page)

    await page.getByRole('button', { name: 'Save steps as a recipe' }).click()
    const form = page.getByRole('form', { name: 'Save steps as a recipe' })
    await form.getByLabel('Recipe name').fill('Sample cleanup')
    await form.getByRole('button', { name: 'Save recipe' }).click()
    const savedRegion = page.getByRole('status', { name: 'Recipe save status' })
    await expect(savedRegion).toContainText('Recipe saved.')
    await expect(savedRegion).toBeVisible()

    await page.getByRole('link', { name: 'View recipes' }).click()
    const card = page
      .getByRole('list', { name: 'Saved recipes' })
      .getByRole('listitem')
      .filter({ has: page.getByRole('heading', { level: 2, name: 'Sample cleanup' }) })
    await expect(card).toContainText('2 steps')
    await card.getByRole('link', { name: 'Replay' }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sample cleanup')

    // Upload method: Playwright's setInputFiles with the same bundled file, read from the repo.
    await page.goto(at('/clean'))
    await page.getByRole('button', { name: 'Import' }).click()
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles(SAMPLE_CSV)
    await expect(page.getByRole('heading', { level: 2, name: 'Replay result' })).toBeVisible()

    const result = page.getByRole('region', { name: 'Replay result' })
    await expect(result).toContainText('Records in: 30 records')
    await expect(result).toContainText('Records after the recipe: 28 records')
    await expect(result).toContainText('Rows removed: 2')
    await expect(result).toContainText('Values changed: 3')

    await page
      .getByRole('region', { name: 'Apply to my workspace' })
      .getByRole('button', { name: 'Apply to my workspace' })
      .click()

    await expect(page).toHaveURL(/\/clean$/)
    await expect(
      page.getByText(
        'Applied "Sample cleanup" to sample-customers.csv. The recipe steps are in the cleaning workspace.',
      ),
    ).toBeVisible()
    await expect(page.getByText(/30 rows imported → 28 rows now; 2 steps/)).toBeVisible()

    await expect(page.getByText('The export will contain 28 rows × 6 columns.')).toBeVisible()
    await expect(
      page.getByRole('heading', { name: 'Formula-like values found' }),
    ).toBeVisible()
    await expect(
      page.getByText('Found 3 values and 0 headers that start with a formula character.'),
    ).toBeVisible()
    await expect(page.getByText(NON_ASCII_SEVEN)).toBeVisible()
  })

  test('downloads the cleaned sample with its non-ASCII names intact', async ({ page }) => {
    await installDownloadCapture(page)
    await openSampleFromImport(page)
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('30 records')
    await continueToCleaning(page)
    await addTrimAndDedupeSteps(page)

    await expect(page.getByText(NON_ASCII_SEVEN)).toBeVisible()

    // Download method: the Download CSV button, read back through the blob-capture helper.
    const download = await downloadFrom(page, 'Download CSV')

    expect(download.name).toBe('sample-customers-cleaned.csv')
    expect(download.bytes.subarray(0, 3)).not.toEqual(Buffer.from([0xef, 0xbb, 0xbf]))
    const text = download.bytes.toString('utf8')
    expect(text.split('\r\n')[0]).toBe('id,name,email,phone,city,notes')
    expect(text).toContain('Adékúnlé')
    expect(text).toContain('Àdùkẹ́')
    expect(text).toContain('@SUM(1,2)')
    expect(text).toContain('Port Harcourt, Rivers')
    expect(text.split('\r\n').filter((line) => line !== '')).toHaveLength(29)

    await expect(
      page.getByRole('status', { name: 'Export result status' }),
    ).toHaveText(/^Downloaded sample-customers-cleaned\.csv — 28 rows, 6 columns, [\d,]+ bytes\.$/)
  })
})

test.describe('sample data at 375 px', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('the sample-loaded pages never scroll sideways', async ({ page }) => {
    await openSampleFromImport(page)
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('30 records')
    await expectNoPageSidewaysScroll(page)

    await continueToCleaning(page)
    await expect(page.getByText(/30 rows imported → 30 rows now/)).toBeVisible()
    await expect(
      page.getByText(
        '8 values contain non-ASCII characters. Excel on Windows shows them garbled unless the BOM option is on.',
      ),
    ).toBeVisible()
    await expectNoPageSidewaysScroll(page)
  })
})

interface CapturedDownload {
  name: string
  bytes: Buffer
}

async function expectNoPageSidewaysScroll(page: Page): Promise<void> {
  const sizes = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  expect(sizes.scrollWidth).toBeLessThanOrEqual(sizes.clientWidth)
}

/**
 * BEHAVIOR section 21 fallback: the browser sometimes cancels its own download after the
 * `download` event fires, so content checks read the Blob the app handed to the object URL.
 */
async function installDownloadCapture(page: Page): Promise<void> {
  await page.addInitScript(() => {
    interface InPageDownload {
      name: string
      blob: Blob
    }
    const store: { downloads: InPageDownload[] } = { downloads: [] }
    ;(
      window as unknown as { __tabelformCapturedDownloads: { downloads: InPageDownload[] } }
    ).__tabelformCapturedDownloads = store
    const blobs = new Map<string, Blob>()
    const originalCreateObjectURL = URL.createObjectURL.bind(URL)
    URL.createObjectURL = (object: Blob | MediaSource): string => {
      const url = originalCreateObjectURL(object)
      if (object instanceof Blob) blobs.set(url, object)
      return url
    }
    const originalClick = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement): void {
      const blob = blobs.get(this.getAttribute('href') ?? '') ?? blobs.get(this.href)
      if (blob !== undefined && this.download !== '') {
        store.downloads.push({ name: this.download, blob })
      }
      originalClick.call(this)
    }
  })
}

async function downloadFrom(page: Page, buttonName: string): Promise<CapturedDownload> {
  const before = await page.evaluate(
    () =>
      (
        window as unknown as { __tabelformCapturedDownloads?: { downloads: unknown[] } }
      ).__tabelformCapturedDownloads?.downloads.length ?? 0,
  )
  await page.getByRole('button', { name: buttonName }).click()
  await page.waitForFunction(
    (count) => {
      const capture = (
        window as unknown as { __tabelformCapturedDownloads?: { downloads: unknown[] } }
      ).__tabelformCapturedDownloads
      return (capture?.downloads.length ?? 0) > count
    },
    before,
    { timeout: 60_000 },
  )
  const captured = await page.evaluate(async () => {
    const capture = (
      window as unknown as {
        __tabelformCapturedDownloads?: { downloads: { name: string; blob: Blob }[] }
      }
    ).__tabelformCapturedDownloads
    if (capture === undefined) throw new Error('the download capture is missing')
    const last = capture.downloads[capture.downloads.length - 1]
    if (last === undefined) throw new Error('the download was not captured')
    const base64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onerror = () =>
        reject(
          new Error(
            `the captured blob could not be read (${reader.error?.name ?? 'unknown'}: ${reader.error?.message ?? 'no detail'})`,
          ),
        )
      reader.onload = () => {
        const result = String(reader.result)
        const comma = result.indexOf(',')
        resolve(comma === -1 ? '' : result.slice(comma + 1))
      }
      reader.readAsDataURL(last.blob)
    })
    return { name: last.name, base64 }
  })
  return { name: captured.name, bytes: Buffer.from(captured.base64, 'base64') }
}
