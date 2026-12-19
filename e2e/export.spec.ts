import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { at } from '../mount-path'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FIXTURE_DIR = join(ROOT, 'fixtures')
const LARGE_FIXTURE = join(ROOT, '.cache', 'large-100k.csv')
const LARGE_FIXTURE_ROWS = 100_000

const FALLBACK_NOTICE =
  'Background processing is unavailable; Tabelform is running on the main page, which may freeze on large files.'

const MITIGATION_LABEL =
  'Prefix these values with an apostrophe so spreadsheets read them as text'
const LIMITATION =
  'This check covers common patterns only. Tabelform cannot guarantee that a file is safe to open in every spreadsheet program.'

const fixture = (name: string): string => join(FIXTURE_DIR, name)

function ensureLargeFixture(): void {
  if (!existsSync(LARGE_FIXTURE)) {
    execFileSync(process.execPath, ['scripts/gen-large-fixture.mjs'], { cwd: ROOT, stdio: 'inherit' })
  }
}

async function openWorkspace(page: Page, file: string): Promise<void> {
  await page.goto(at('/clean'))
  await page.getByRole('button', { name: 'Import' }).click()
  await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles(fixture(file))
  await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('records')
  await page.getByRole('button', { name: 'Continue to cleaning' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cleaning workspace')
}

interface CapturedDownload {
  name: string
  bytes: Buffer
}

/**
 * BEHAVIOR section 21 fallback: the browser sometimes cancels its own download after the
 * `download` event fires (download.path() then reports "canceled"), so content checks read
 * the Blob the app actually handed to the object URL instead of the browser's saved copy.
 * The Blob is captured in the page; the real download event is still covered by the
 * separate download-event test below.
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

function capturedCount(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      (
        window as unknown as { __tabelformCapturedDownloads?: { downloads: unknown[] } }
      ).__tabelformCapturedDownloads?.downloads.length ?? 0,
  )
}

async function downloadFrom(page: Page, buttonName: string): Promise<CapturedDownload> {
  const before = await capturedCount(page)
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

test.describe('export screen at 1440 px', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('shows the export summary and the formula-like warning', async ({ page }) => {
    await openWorkspace(page, 'formula-like.csv')

    await expect(
      page.getByRole('heading', { level: 2, name: 'Export cleaned CSV' }),
    ).toBeVisible()
    await expect(page.getByText('The export will contain 4 rows × 2 columns.')).toBeVisible()
    await expect(
      page.getByText('No steps are applied, so this re-serializes the imported data.'),
    ).toBeVisible()

    await expect(page.getByRole('heading', { name: 'Formula-like values found' })).toBeVisible()
    await expect(
      page.getByText('Found 2 values and 0 headers that start with a formula character.'),
    ).toBeVisible()
    await expect(page.getByText('Columns affected: value.')).toBeVisible()
    const warningTable = page
      .getByRole('region', { name: 'Formula-like values found' })
      .getByRole('table')
    await expect(warningTable).toContainText('Imported record')
    await expect(warningTable).toContainText('=1+2')
    await expect(warningTable).toContainText('@SUM(A1)')
    await expect(page.getByText(LIMITATION)).toBeVisible()

    await expect(page.getByRole('button', { name: 'Download CSV' })).toBeEnabled()
  })

  test('downloads the cleaned CSV with default options and reports the size', async ({ page }) => {
    await installDownloadCapture(page)
    await openWorkspace(page, 'formula-like.csv')
    await expect(page.getByText('The export will contain 4 rows × 2 columns.')).toBeVisible()
    const button = page.getByRole('button', { name: 'Download CSV' })
    await expect(button).toBeEnabled()

    const download = await downloadFrom(page, 'Download CSV')

    const expectedText =
      'id,value\r\n1,=1+2\r\n2,@SUM(A1)\r\n3,-42\r\n4,+234 803 000 0000\r\n'
    expect(download.name).toBe('formula-like-cleaned.csv')
    expect(download.bytes.subarray(0, 3)).not.toEqual(Buffer.from([0xef, 0xbb, 0xbf]))
    expect(download.bytes.toString('utf8')).toBe(expectedText)

    const byteLength = Buffer.byteLength(expectedText, 'utf8')
    await expect(
      page.getByRole('status', { name: 'Export result status' }),
    ).toHaveText(
      `Downloaded formula-like-cleaned.csv — 4 rows, 2 columns, ${byteLength.toLocaleString('en-US')} bytes.`,
    )
  })

  test('prefixes only flagged values with an apostrophe when mitigation is chosen', async ({
    page,
  }) => {
    await installDownloadCapture(page)
    await openWorkspace(page, 'export-edge-cases.csv')
    await expect(page.getByText('The export will contain 8 rows × 4 columns.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Download CSV' })).toBeEnabled()

    const mitigation = page.getByLabel(MITIGATION_LABEL)
    await expect(mitigation).not.toBeChecked()
    await expect(
      page.getByText(
        'Prefixing will change 5 values in the exported file. The data in Tabelform is not changed.',
      ),
    ).toBeVisible()
    await mitigation.check()

    const download = await downloadFrom(page, 'Download CSV')
    const text = download.bytes.toString('utf8')

    expect(text.split("'").length - 1).toBe(5)
    expect(text).toContain("'=1+2")
    expect(text).toContain("'@SUM(A1)")
    expect(text).toContain("'-2+3")
    expect(text).toContain("'+1-1")
    expect(text).toContain("'-A1")
    expect(text).toContain('-12.5')
    expect(text).not.toContain("'-12.5")
    expect(text).toContain('+234 803 000 0000')
    expect(text).not.toContain("'+234")
    expect(text).toContain(',+5')
    expect(text).not.toContain("'+5")
    expect(text).toContain(',-3')
    expect(text).not.toContain("'-3")

    const resultRegion = page.getByRole('status', { name: 'Export result status' })
    await expect(resultRegion).toContainText('Downloaded export-edge-cases-cleaned.csv')
    await expect(resultRegion).toContainText('; 5 values prefixed with an apostrophe.')
  })

  test('honors the BOM and line-ending options', async ({ page }) => {
    await installDownloadCapture(page)
    await openWorkspace(page, 'formula-like.csv')
    await expect(page.getByText('The export will contain 4 rows × 2 columns.')).toBeVisible()

    await page.getByRole('button', { name: 'Export options' }).click()
    await page.getByLabel('Include a UTF-8 byte order mark (BOM)').check()
    await page.getByRole('radio', { name: 'Unix (LF)' }).check()

    const download = await downloadFrom(page, 'Download CSV')

    expect(download.bytes.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]))
    expect(download.bytes.subarray(3).toString('utf8')).toBe(
      'id,value\n1,=1+2\n2,@SUM(A1)\n3,-42\n4,+234 803 000 0000\n',
    )
    expect(download.name).toBe('formula-like-cleaned.csv')
  })

  test('exports a semicolon file with the semicolon delimiter it was read with', async ({ page }) => {
    await installDownloadCapture(page)
    await openWorkspace(page, 'semicolon-embedded.csv')
    await expect(page.getByText('The export will contain 2 rows × 2 columns.')).toBeVisible()
    await expect(
      page.getByText('The downloaded file uses the semicolon delimiter your file was read with.'),
    ).toBeVisible()

    const download = await downloadFrom(page, 'Download CSV')
    const text = download.bytes.toString('utf8')

    expect(download.name).toBe('semicolon-embedded-cleaned.csv')
    expect(text).toBe('id;note\r\n1;"alpha;beta"\r\n2;"say ""hi"", done"\r\n')
    expect(text).not.toContain('id,note')
  })

  test('names the cleaned file after the imported file', async ({ page }) => {
    await installDownloadCapture(page)
    await page.goto(at('/clean'))
    await page.getByRole('button', { name: 'Import' }).click()
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles({
      name: 'Staff Data (final).csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('id,name\n1,Ada\n', 'utf8'),
    })
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('Staff Data (final).csv')
    await page.getByRole('button', { name: 'Continue to cleaning' }).click()
    await expect(page.getByText('The export will contain 1 row × 2 columns.')).toBeVisible()

    const download = await downloadFrom(page, 'Download CSV')

    expect(download.name).toBe('Staff Data (final)-cleaned.csv')
    expect(download.bytes.toString('utf8')).toBe('id,name\r\n1,Ada\r\n')
  })

  test('round-trips the downloaded CSV back into the importer', async ({ page }) => {
    await installDownloadCapture(page)
    await openWorkspace(page, 'formula-like.csv')
    await expect(page.getByText('The export will contain 4 rows × 2 columns.')).toBeVisible()
    const download = await downloadFrom(page, 'Download CSV')

    await page.goto(at('/clean'))
    await page.getByRole('button', { name: 'Import' }).click()
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( {
      name: 'formula-like-cleaned.csv',
      mimeType: 'text/csv;charset=utf-8',
      buffer: download.bytes,
    })
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('formula-like-cleaned.csv')
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('4 records')

    const table = page.getByRole('table')
    await expect(table).toContainText('=1+2')
    await expect(table).toContainText('@SUM(A1)')
    await expect(table).toContainText('-42')
    const headers = await page.getByRole('columnheader').allInnerTexts()
    expect(headers.map((label) => label.trim())).toEqual(['id', 'value'])
  })

  test('exports exactly the rows left after a step', async ({ page }) => {
    await installDownloadCapture(page)
    await openWorkspace(page, 'empty-rows-variants.csv')

    await page.selectOption('#operation', 'removeEmptyRows')
    await page.getByRole('button', { name: 'Preview effect' }).click()
    await expect(page.getByRole('heading', { name: 'Preview: Remove empty rows' })).toBeVisible()
    await page.getByRole('button', { name: 'Add step' }).click()
    await expect(page.getByText(/7 rows imported → 3 rows now; 1 step/)).toBeVisible()

    await page.getByRole('button', { name: 'Cleaned' }).click()
    const cleaned = page.getByRole('region', { name: 'Cleaned data rows' })
    await expect(cleaned.locator('tbody tr')).toHaveCount(3)

    await expect(page.getByText('The export will contain 3 rows × 3 columns.')).toBeVisible()
    const download = await downloadFrom(page, 'Download CSV')
    expect(download.bytes.toString('utf8')).toBe(
      'id,name,note\r\n42,,\r\n7,Ada,\r\n8,Grace,note\r\n',
    )
  })

  test('downloads the original file unchanged from the cleaning workspace', async ({ page }) => {
    await installDownloadCapture(page)
    await openWorkspace(page, 'formula-like.csv')
    const expected = readFileSync(fixture('formula-like.csv'))

    const download = await downloadFrom(page, 'Download original file (unchanged)')

    expect(download.name).toBe('formula-like.csv')
    expect(download.bytes.toString('base64')).toBe(expected.toString('base64'))
  })

  // BEHAVIOR section 21: one real browser download per flow, checked only through the
  // download event — download.path() is the part that this browser sometimes cancels.
  test('delivers a real download event with the cleaned file name', async ({ page }) => {
    await openWorkspace(page, 'formula-like.csv')
    await expect(page.getByRole('button', { name: 'Download CSV' })).toBeEnabled()

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download CSV' }).click(),
    ])

    expect(download.suggestedFilename()).toBe('formula-like-cleaned.csv')
  })

  test('shows the fallback notice and still exports without a worker', async ({ page }) => {
    await installDownloadCapture(page)
    await page.addInitScript(() => {
      Object.defineProperty(window, 'Worker', {
        configurable: true,
        writable: true,
        value: undefined,
      })
    })

    await openWorkspace(page, 'formula-like.csv')
    await expect(page.getByText(FALLBACK_NOTICE)).toBeVisible()
    await expect(page.getByText('The export will contain 4 rows × 2 columns.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Download CSV' })).toBeEnabled()

    const download = await downloadFrom(page, 'Download CSV')
    expect(download.name).toBe('formula-like-cleaned.csv')
    expect(download.bytes.toString('utf8')).toBe(
      'id,value\r\n1,=1+2\r\n2,@SUM(A1)\r\n3,-42\r\n4,+234 803 000 0000\r\n',
    )
  })

  test('exports 100,000 rows through the real worker', async ({ page }) => {
    test.slow()
    await installDownloadCapture(page)
    ensureLargeFixture()

    await page.goto(at('/clean'))
    await page.getByRole('button', { name: 'Import' }).click()
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles(LARGE_FIXTURE)
    await expect(page.getByRole('table')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText(
      `${LARGE_FIXTURE_ROWS.toLocaleString('en-US')} records`,
      { timeout: 30_000 },
    )
    await page.getByRole('button', { name: 'Continue to cleaning' }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cleaning workspace')

    await expect(page.getByText('The export will contain 100,000 rows × 6 columns.')).toBeVisible({
      timeout: 60_000,
    })
    const button = page.getByRole('button', { name: 'Download CSV' })
    await expect(button).toBeEnabled({ timeout: 60_000 })

    const download = await downloadFrom(page, 'Download CSV')
    expect(download.name).toBe('large-100k-cleaned.csv')
    expect(download.bytes.length).toBeGreaterThan(6_000_000)

    const text = download.bytes.toString('utf8')
    const lines = text.split('\r\n')
    expect(lines[0]).toBe('id,name,email,city,amount,tag')
    expect(lines.at(-1)).toBe('')
    expect(lines.filter((line) => line !== '')).toHaveLength(LARGE_FIXTURE_ROWS + 1)

    const message = page.getByRole('status', { name: 'Export result status' })
    await expect(message).toHaveText(
      /^Downloaded large-100k-cleaned\.csv — 100,000 rows, 6 columns, [\d,]+ bytes\.$/,
    )
    const reported = await message.textContent()
    const byteCount = reported?.match(/([\d,]+) bytes\.$/)?.[1]
    if (byteCount === undefined) throw new Error('the status message did not report the byte count')
    expect(Number(byteCount.replaceAll(',', ''))).toBe(download.bytes.length)
  })
})

test.describe('export screen at 375 px', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('the page never scrolls sideways with the warning table visible', async ({ page }) => {
    await openWorkspace(page, 'formula-like.csv')
    await expect(
      page.getByRole('heading', { level: 2, name: 'Export cleaned CSV' }),
    ).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Formula-like values found' })).toBeVisible()

    const pageScroll = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }))
    expect(pageScroll.scrollWidth).toBeLessThanOrEqual(pageScroll.clientWidth)
  })
})


test.describe('project CSV export and original download', () => {
  test('keeps original bytes and default cleaned CSV output in project context', async ({ page }) => {
    await installDownloadCapture(page)
    const originalBytes = Buffer.from('id,name\n1, Ada \n2,=1+1\n')

    await page.goto(at('/projects'))
    await page.getByLabel('Project name').fill('Project export')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByRole('heading', { name: 'Project export' })).toBeVisible()
    await page.getByRole('link', { name: 'Import file to project' }).click()
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( {
      name: 'project-export.csv',
      mimeType: 'text/csv',
      buffer: originalBytes,
    })
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('records')

    const importOriginal = await downloadFrom(page, 'Download original file')
    expect(importOriginal.name).toBe('project-export.csv')
    expect(importOriginal.bytes).toEqual(originalBytes)

    await page.getByRole('button', { name: 'Continue to cleaning' }).click()
    await expect(page).toHaveURL(/\/clean\?projectId=.*&datasetId=.*&versionId=/)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cleaning workspace')

    await page.selectOption('#operation', 'trim')
    await page.getByRole('button', { name: 'Preview effect' }).click()
    await expect(page.getByRole('heading', { name: 'Preview: Trim whitespace (all columns)' })).toBeVisible()
    await page.getByRole('button', { name: 'Add step' }).click()
    await expect(page.getByRole('heading', { name: 'Formula-like values found' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Download CSV' })).toBeEnabled()

    const cleaned = await downloadFrom(page, 'Download CSV')
    expect(cleaned.name).toBe('project-export-cleaned.csv')
    expect(cleaned.bytes).toEqual(Buffer.from('id,name\r\n1,Ada\r\n2,=1+1\r\n'))

    const original = await downloadFrom(page, 'Download original file (unchanged)')
    expect(original.name).toBe('project-export.csv')
    expect(original.bytes).toEqual(originalBytes)

    const params = new URL(page.url()).searchParams
    const projectId = params.get('projectId') ?? ''
    const datasetId = params.get('datasetId') ?? ''
    const versionCount = await page.evaluate(async ({ projectId, datasetId }) => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('tabelform:projects')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const transaction = database.transaction('datasetVersions', 'readonly')
      const records = await new Promise<Array<{ projectId: string; datasetId: string }>>((resolve, reject) => {
        const request = transaction.objectStore('datasetVersions').getAll()
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      database.close()
      return records.filter((record) => record.projectId === projectId && record.datasetId === datasetId).length
    }, { projectId, datasetId })
    expect(versionCount).toBe(1)
  })
})
