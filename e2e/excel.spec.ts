import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { at } from '../mount-path'
import { buildWorksheetFixture } from '../tests/support/xlsx-fixture'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

async function openExcelScreen(page: Page): Promise<void> {
  await page.goto(at('/excel'))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Preview an Excel worksheet',
  )
}

function fixturePath(name: string): string {
  const directory = join(ROOT, '.cache', 'excel-e2e')
  mkdirSync(directory, { recursive: true })
  const path = join(directory, `${test.info().testId}-${name}`)
  if (name.endsWith('.xlsx')) writeFileSync(path, buildWorksheetFixture())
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
    await page.setInputFiles('#excel-file', fixturePath('worksheet.xlsx'))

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

    const options = await page
      .locator('#excel-worksheet option')
      .evaluateAll((nodes) => nodes.map((node) => node.textContent ?? ''))
    expect(options).toEqual([
      'Data — visible (5 rows × 7 columns)',
      'Hidden — hidden (1 rows × 2 columns)',
      'VeryHidden — very hidden (1 rows × 1 columns)',
      'Empty — visible (0 rows × 0 columns)',
    ])

    await page.selectOption('#excel-worksheet', '2')
    await expect(table).toContainText('hidden-value')
    await expect(page.getByText(/This worksheet is marked hidden in the workbook/)).toBeVisible()

    await page.selectOption('#excel-worksheet', '3')
    await expect(table).toContainText('very-hidden-value')
    await expect(
      page.getByText(/This worksheet is marked very hidden in the workbook/),
    ).toBeVisible()

    await page.selectOption('#excel-worksheet', '4')
    await expect(page.getByRole('alert')).toContainText(
      'The selected worksheet could not be previewed.',
    )
    await expect(page.getByRole('alert')).toContainText('contains no cells to preview')
    await expect(page.locator('#excel-worksheet')).toBeEnabled()
    await expect(page.getByRole('table')).toHaveCount(0)

    expect(
      await page.evaluate(
        () => (window as Window & { __excelWorkerCount?: number }).__excelWorkerCount,
      ),
    ).toBe(1)
  })

  test('rejects a non-XLSX file in the Worker and never falls back to the main thread', async ({
    page,
  }) => {
    await openExcelScreen(page)
    await page.setInputFiles('#excel-file', fixturePath('broken.txt'))

    await expect(page.getByRole('alert')).toContainText(
      'The workbook could not be inspected safely.',
    )
    await expect(page.getByRole('alert')).toContainText(
      'The file contents are not a supported XLSX workbook. It was not parsed as CSV.',
    )
    await expect(page.getByRole('table')).toHaveCount(0)
  })

  test('keeps the loaded worksheet controls inside a 340 px viewport', async ({ page }) => {
    // The select's intrinsic width follows its longest option label. On Linux font metrics that
    // width pushed the page to 400 px at a 375 px viewport; 340 px reproduces it on every platform.
    await page.setViewportSize({ width: 340, height: 900 })
    await openExcelScreen(page)
    await page.setInputFiles('#excel-file', fixturePath('worksheet.xlsx'))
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
    await page.setInputFiles('#excel-file', fixturePath('worksheet.xlsx'))

    await expect(page.getByRole('alert')).toContainText('The Excel background Worker failed.')
    await expect(page.getByRole('alert')).toContainText(
      'No worksheet data was read on the main thread.',
    )
    await expect(page.getByRole('table')).toHaveCount(0)
  })
})
