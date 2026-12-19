import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { at } from '../mount-path'

const FIXTURE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures')
const fixture = (name: string): string => join(FIXTURE_DIR, name)

/** Input method for the uploads that use this helper: Playwright's setInputFiles on the labelled file input. */
async function upload(page: Page, name: string): Promise<void> {
  await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture(name))
}

async function openImportScreen(page: Page): Promise<void> {
  await page.goto(at('/clean'))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cleaning workspace')
  await page.getByRole('button', { name: 'Import' }).click()
}

async function headerLabels(page: Page): Promise<string[]> {
  const labels = await page.getByRole('columnheader').allInnerTexts()
  return labels.map((label) => label.replace(/\s+/g, ' ').trim())
}

interface CapturedDownload {
  name: string
  bytes: Buffer
}

/**
 * BEHAVIOR section 21 fallback: the browser sometimes cancels its own download after the
 * `download` event fires (download.path() then reports "canceled"), so content checks read
 * the Blob the app actually handed to the object URL. The real download event is still
 * covered by the separate download-event test.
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

test.describe('import screen at 1440 px', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('shows the limits before a file is chosen and links from home', async ({ page }) => {
    await page.goto(at('/'))
    await page.getByRole('link', { name: 'Cleaning' }).click()
    await page.getByRole('button', { name: 'Import' }).click()

    await expect(page).toHaveURL(/\/clean$/)
    await expect(page.getByLabel('Choose a CSV or Excel workbook')).toHaveAttribute('accept', /\.csv/)
    await expect(page.getByLabel('Choose a CSV or Excel workbook')).toHaveAttribute('accept', /\.xlsx/)
    await expect(page.getByRole('button', { name: 'Import' })).toBeVisible()
  })

  test('imports a file dropped on the drop zone', async ({ page }) => {
    await openImportScreen(page)

    // Input method for this upload: a DragEvent dispatched inside the page, carrying a
    // DataTransfer with a File — the shape a browser builds for a real mouse drop.
    await page
      .getByRole('button', { name: /Drop a CSV file here/i })
      .evaluate((element) => {
        const dataTransfer = new DataTransfer()
        dataTransfer.items.add(new File(['id,city\n1,Oslo\n'], 'dropped.csv', { type: 'text/csv' }))
        element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }))
      })

    await expect(page.getByRole('table')).toBeVisible()
    expect(await headerLabels(page)).toEqual(['id', 'city'])
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('dropped.csv')
    await expect(page.getByRole('button', { name: 'Download original file' })).toBeEnabled()
  })

  test('imports customers-clean.csv and shows the headers and first row', async ({ page }) => {
    await openImportScreen(page)

    await upload(page, 'customers-clean.csv')

    await expect(page.getByRole('table')).toBeVisible()
    expect(await headerLabels(page)).toEqual(['id', 'name', 'email', 'city'])
    await expect(page.getByRole('cell', { name: 'Ada Lovelace' })).toBeVisible()
    await expect(page.getByText('Showing 3 of 3 rows')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('customers-clean.csv')
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('3 records')
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('Delimiter: comma (detected by Tabelform)')
  })

  test('windows-1252.csv warns, and the encoding override fixes the text', async ({ page }) => {
    await openImportScreen(page)
    const table = page.getByRole('table')

    await upload(page, 'windows-1252.csv')

    await expect(table).toBeVisible()
    await expect(table).toContainText(`Z${String.fromCharCode(0xfffd)}rich`)
    await expect(page.getByRole('article', { name: 'Text that could not be decoded' })).toBeVisible()

    await page.selectOption('#encoding', 'windows-1252')

    await expect(table).toContainText(`Z${String.fromCharCode(0xfc)}rich`)
    await expect(table).toContainText(`Caf${String.fromCharCode(0xe9)}`)
    await expect(page.getByRole('article', { name: 'Text that could not be decoded' })).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('Encoding: Windows-1252')
  })

  test('malformed-unterminated-quote.csv shows the error panel and recovers', async ({ page }) => {
    await openImportScreen(page)

    await upload(page, 'malformed-unterminated-quote.csv')

    const alert = page.getByRole('alert')
    await expect(alert).toBeVisible()
    await expect(alert).toContainText('The file could not be read as CSV.')
    await expect(alert).toContainText('MissingQuotes')
    await expect(alert).toContainText('record 2')
    await expect(page.getByRole('table')).toHaveCount(0)

    await page.getByRole('button', { name: 'Try a different delimiter' }).click()
    await expect(page.getByLabel('Delimiter')).toBeFocused()

    // The same file re-imported with the delimiter set by hand: still a parse error, and the
    // summary now says "set by you" instead of "detected by Tabelform".
    await page.getByLabel('Delimiter').selectOption(',')
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('Delimiter: comma (set by you)')
    await expect(page.getByRole('alert')).toBeVisible()

    await page.getByRole('button', { name: 'Try another encoding' }).click()
    await expect(page.getByLabel('Encoding')).toBeFocused()

    // Input method for this upload: a file chooser event from the recovery button.
    const [fileChooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: 'Choose another file' }).click(),
    ])
    await fileChooser.setFiles(fixture('customers-clean.csv'))

    await expect(page.getByRole('table')).toBeVisible()
    expect(await headerLabels(page)).toEqual(['id', 'name', 'email', 'city'])
    await expect(page.getByRole('alert')).toHaveCount(0)
  })

  test('header-on-row-3.csv re-imports with header row 3 and lists the ignored records', async ({ page }) => {
    await openImportScreen(page)

    await upload(page, 'header-on-row-3.csv')

    // With the default header row, record 1 is a blank line, so the wider records below add a column.
    await expect(page.getByRole('columnheader')).toHaveCount(2)
    await expect(page.getByRole('table')).toContainText('Column 1')
    await expect(page.getByRole('table')).toContainText('Extra 1')

    await page.selectOption('#header-row', '3')

    expect(await headerLabels(page)).toEqual(['id', 'name'])
    await expect(page.getByRole('cell', { name: 'Ada' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('Header: record 3')

    const disclosure = page.getByRole('button', { name: /ignored records \(2\)/i })
    await expect(disclosure).toHaveAttribute('aria-expanded', 'false')
    await disclosure.click()
    await expect(disclosure).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByText('Record 1:')).toBeVisible()
  })

  test('download original gives back the fixture byte for byte', async ({ page }) => {
    await installDownloadCapture(page)
    await openImportScreen(page)
    const expected = readFileSync(fixture('quoted-delimiters-newlines.csv'))

    await upload(page, 'quoted-delimiters-newlines.csv')

    const download = await downloadFrom(page, 'Download original file')

    expect(download.bytes.toString('base64')).toBe(expected.toString('base64'))
    expect(download.name).toBe('quoted-delimiters-newlines.csv')
  })

  // BEHAVIOR section 21: one real browser download per flow, checked only through the
  // download event — download.path() is the part that this browser sometimes cancels.
  test('delivers a real download event with the original file name', async ({ page }) => {
    await openImportScreen(page)
    await upload(page, 'quoted-delimiters-newlines.csv')

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download original file' }).click(),
    ])

    expect(download.suggestedFilename()).toBe('quoted-delimiters-newlines.csv')
  })

  test('html-like-cells.csv stays text: no img, script or link and no dialog', async ({ page }) => {
    await openImportScreen(page)
    const dialogs: string[] = []
    page.on('dialog', (dialog) => {
      dialogs.push(dialog.message())
      void dialog.dismiss()
    })

    await upload(page, 'html-like-cells.csv')

    const table = page.getByRole('table')
    await expect(table).toContainText('<img src=x onerror=alert(1)>')
    await expect(table).toContainText('<script>alert(1)</script>')
    await expect(table).toContainText('javascript:alert(1)')
    await expect(table).toContainText('[Tabelform](https://example.com/privacy)')
    await expect(table.locator('img, script, a')).toHaveCount(0)
    expect(dialogs).toEqual([])
  })
})

test.describe('import screen at 375 px', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('the page itself never scrolls sideways with a wide file loaded', async ({ page }) => {
    await openImportScreen(page)

    await upload(page, 'leading-zeros-long-ids.csv')

    await expect(page.getByRole('table')).toBeVisible()
    const pageScroll = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }))
    expect(pageScroll.scrollWidth).toBeLessThanOrEqual(pageScroll.clientWidth)

    const previewScroll = await page
      .getByRole('region', { name: 'Table preview rows' })
      .evaluate((element) => ({ scrollWidth: element.scrollWidth, clientWidth: element.clientWidth }))
    expect(previewScroll.scrollWidth).toBeGreaterThan(previewScroll.clientWidth)
  })

  test('marks added columns with words as well as styling', async ({ page }) => {
    await openImportScreen(page)

    await upload(page, 'ragged-long-only.csv')

    await expect(page.getByRole('table')).toContainText('Extra 1')
    await expect(page.getByText('Added', { exact: true })).toHaveCount(2)
    await expect(page.getByRole('article', { name: 'Columns added for extra cells' })).toContainText(
      'Columns added: 2',
    )
  })
})
