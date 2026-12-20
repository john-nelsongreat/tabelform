import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { at } from '../mount-path'
import { buildMultiWorksheetFixture, buildWorksheetFixture } from '../tests/support/xlsx-fixture'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

async function openExcelScreen(page: Page): Promise<void> {
  await page.goto(at('/clean'))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cleaning workspace')
  await page.getByRole('button', { name: 'Import' }).click()
}

function fixturePath(name: string, bytes?: Uint8Array): string {
  const directory = join(ROOT, '.cache', 'excel-e2e')
  mkdirSync(directory, { recursive: true })
  const path = join(directory, `${test.info().testId}-${name}`)
  if (bytes !== undefined) writeFileSync(path, bytes)
  else if (name.endsWith('.xlsx')) writeFileSync(path, buildWorksheetFixture())
  else writeFileSync(path, 'this is not an XLSX workbook\n')
  return path
}

test.describe('Excel worksheet preview', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('previews a real workbook through exactly one dedicated Worker and selects hidden sheets', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const holder = window as Window & { __excelWorkerCount?: number }
      holder.__excelWorkerCount = 0
      const Original = window.Worker
      class CountingWorker extends Original {
        constructor(url: string | URL, options?: WorkerOptions) {
          super(url, options)
          holder.__excelWorkerCount = (holder.__excelWorkerCount ?? 0) + 1
        }
      }
      Object.defineProperty(window, 'Worker', {
        configurable: true,
        writable: true,
        value: CountingWorker,
      })
    })

    await openExcelScreen(page)
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixturePath('worksheet.xlsx'))

    const table = page.getByRole('table')
    await expect(table).toBeVisible({ timeout: 30_000 })
    await expect(table).toContainText('00123')
    await expect(table).toContainText('191.34')
    await expect(table).toContainText('2024-01-02T00:00:00.000Z')
    await expect(table).toContainText('spaced')
    await expect(page.getByText('Formula cells show cached values')).toBeVisible()
    await expect(page.getByText('Dates shown as ISO timestamps')).toBeVisible()
    await expect(
      page.getByText(
        'Formula cells show the saved cached result; Tabelform does not recalculate formulas.',
      ),
    ).toBeVisible()
    expect(await table.locator('a').count()).toBe(0)

    const dataCheckbox = page.getByRole('checkbox', { name: /^Data / })
    const hiddenCheckbox = page.getByRole('checkbox', { name: /^Hidden / })
    const veryHiddenCheckbox = page.getByRole('checkbox', { name: /^VeryHidden / })
    const emptyCheckbox = page.getByRole('checkbox', { name: /^Empty / })
    await expect(dataCheckbox).toBeChecked()
    await expect(hiddenCheckbox).not.toBeChecked()

    await hiddenCheckbox.check()
    await expect(table).toContainText('hidden-value')
    await expect(page.getByText(/This worksheet is marked hidden in the workbook/)).toBeVisible()
    await expect(
      page.getByRole('button', { name: /Preview Hidden/ }),
    ).toHaveAttribute('aria-pressed', 'true')

    await veryHiddenCheckbox.check()
    await expect(table).toContainText('very-hidden-value')
    await expect(
      page.getByText(/This worksheet is marked very hidden in the workbook/),
    ).toBeVisible()

    await emptyCheckbox.check()
    await expect(page.getByRole('alert')).toContainText(
      'Worksheet "Empty" could not be previewed safely.',
    )
    await expect(page.getByRole('alert')).toContainText('contains no cells to preview')
    await expect(dataCheckbox).toBeChecked()
    await expect(page.getByRole('table')).toHaveCount(0)

    await page.getByRole('button', { name: /Preview Data/ }).click()
    await expect(table).toContainText('00123')
    await expect(page.getByLabel('Header row for Data')).toHaveValue('1')

    expect(
      await page.evaluate(
        () => (window as Window & { __excelWorkerCount?: number }).__excelWorkerCount,
      ),
    ).toBe(1)
  })

  test('selects multiple worksheets with independent previews and header rows', async ({
    page,
  }) => {
    await openExcelScreen(page)
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles(
      fixturePath('multi.xlsx', buildMultiWorksheetFixture()),
    )

    const table = page.getByRole('table')
    await expect(table).toContainText('00123')
    await expect(page.getByRole('checkbox', { name: /^Sales / })).toBeChecked()
    await expect(page.getByRole('checkbox', { name: /^Customers / })).not.toBeChecked()

    await page.getByRole('checkbox', { name: /^Customers / }).check()
    await expect(page.getByLabel('Header row for Customers')).toBeVisible()
    await expect(table).toContainText('Customer report')
    await page.getByLabel('Header row for Customers').fill('2')
    await page.getByRole('button', { name: 'Use header row' }).click()
    await expect(table).toContainText('Ada')
    await expect(table.getByRole('columnheader', { name: 'Name' })).toBeVisible()

    await page.getByRole('button', { name: /Preview Sales/ }).click()
    await expect(table).toContainText('00123')
    await expect(page.getByLabel('Header row for Sales')).toHaveValue('1')

    await page.getByRole('button', { name: /Preview Customers/ }).click()
    await expect(table).toContainText('Ada')
    await expect(page.getByLabel('Header row for Customers')).toHaveValue('2')

    await page.getByRole('checkbox', { name: /^Hidden / }).check()
    await expect(table).toContainText('Jan')
    await expect(page.getByText(/This worksheet is marked hidden in the workbook/)).toBeVisible()
    await expect(page.getByRole('button', { name: /Preview Sales/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /Preview Customers/ })).toBeVisible()

    await page.getByRole('checkbox', { name: /^Customers / }).uncheck()
    await expect(page.getByRole('button', { name: /Preview Customers/ })).toHaveCount(0)
    await expect(page.getByRole('checkbox', { name: /^Sales / })).toBeChecked()

    await page.getByRole('checkbox', { name: /^Empty / }).check()
    await expect(page.getByRole('alert')).toContainText('contains no cells to preview')
    await page.getByRole('button', { name: /Preview Sales/ }).click()
    await expect(table).toContainText('00123')
    await expect(page.getByRole('button', { name: /Preview Empty/ })).toContainText(
      'Needs attention',
    )
  })

  test('offers an XLSX chooser when the unified Excel route is reopened without a pending file', async ({
    page,
  }) => {
    await page.goto(at('/excel?unified=1'))
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Preview an Excel worksheet')
    await expect(page.getByLabel('Choose an XLSX workbook')).toBeVisible()
  })

  test('rejects a corrupt workbook before starting the Excel Worker', async ({ page }) => {
    await openExcelScreen(page)
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles(
      fixturePath('broken.xlsx', new Uint8Array([0x50, 0x4b, 0x03, 0x04])),
    )

    // Content detection rejects the damaged package in the unified entry. It must not
    // navigate into the Excel screen or attempt a CSV/main-thread fallback.
    await expect(page.getByRole('alert')).toContainText(
      'The selected workbook package is damaged or incomplete.',
    )
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cleaning workspace')
    await expect(page.getByRole('table')).toHaveCount(0)
  })

  test('keeps the loaded worksheet controls inside a 340 px viewport', async ({ page }) => {
    // The select's intrinsic width follows its longest option label. On Linux font metrics that
    // width pushed the page to 400 px at a 375 px viewport; 340 px reproduces it on every platform.
    await page.setViewportSize({ width: 340, height: 900 })
    await openExcelScreen(page)
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixturePath('worksheet.xlsx'))
    await expect(page.getByRole('table')).toBeVisible({ timeout: 30_000 })

    const sizes = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }))
    expect(sizes.scrollWidth).toBeLessThanOrEqual(sizes.clientWidth)
  })

  test('reports a missing Worker without reading any worksheet on the main thread', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'Worker', {
        configurable: true,
        writable: true,
        value: undefined,
      })
    })

    await openExcelScreen(page)
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixturePath('worksheet.xlsx'))

    await expect(page.getByRole('alert')).toContainText('Excel import requires a Web Worker, which is unavailable in this browser.')
    await expect(page.getByRole('alert')).toContainText(
      'No worksheet data was read on the main thread.',
    )
    await expect(page.getByRole('table')).toHaveCount(0)
  })
})
