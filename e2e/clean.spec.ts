import { expect, test, type Page } from '@playwright/test'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { at } from '../mount-path'

const FIXTURE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures')
const fixture = (name: string): string => join(FIXTURE_DIR, name)

const MIDDLE_DOT = String.fromCharCode(0xb7)
const PREVIEW_OUT_OF_DATE = 'Preview is out of date — preview again'

async function openImportScreen(page: Page): Promise<void> {
  await page.goto(at('/clean'))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cleaning workspace')
  await page.getByRole('button', { name: 'Import' }).click()
}

async function continueToCleaning(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Continue to cleaning' }).click()
  await expect(page).toHaveURL(/\/clean$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cleaning workspace')
}

function tableRegion(page: Page, name: 'Imported data rows' | 'Cleaned data rows') {
  return page.getByRole('region', { name })
}

test.describe('cleaning workspace at 1440 px', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('previews, applies, and removes a trim step after continuing from import', async ({ page }) => {
    await openImportScreen(page)

    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('customers-messy.csv'))
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('5 records')
    await continueToCleaning(page)

    await expect(page.getByText(/5 rows imported → 5 rows now; 0 steps/)).toBeVisible()

    await page.getByRole('button', { name: 'Preview effect' }).click()
    await expect(page.getByRole('heading', { name: 'Preview: Trim whitespace (all columns)' })).toBeVisible()
    await expect(page.getByText('Rows removed: 0')).toBeVisible()
    await expect(page.getByText('Values changed: 2')).toBeVisible()
    await expect(page.getByText('Columns affected: name')).toBeVisible()
    await expect(page.getByText(/Imported record 1 · name:/)).toContainText(
      `"Ada${MIDDLE_DOT}Lovelace${MIDDLE_DOT}" → "Ada${MIDDLE_DOT}Lovelace"`,
    )

    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByRole('heading', { name: /Preview:/ })).toHaveCount(0)
    await expect(page.getByText('No steps yet.')).toBeVisible()

    await page.getByRole('button', { name: 'Add step' }).click()
    await expect(page.getByText('Step 1: Trim whitespace (all columns)')).toBeVisible()
    await expect(page.getByText('2 values changed · 0 rows removed · Columns affected: name')).toBeVisible()
    await expect(page.getByText(/5 rows imported → 5 rows now; 1 step/)).toBeVisible()

    await page.getByRole('button', { name: 'Cleaned' }).click()
    const cleaned = tableRegion(page, 'Cleaned data rows')
    await expect(cleaned.getByText('Changed', { exact: true })).toHaveCount(2)
    await expect(cleaned).toContainText('Ada Lovelace')
    await expect(cleaned).toContainText('Grace Hopper')

    await page.getByRole('button', { name: 'Remove step 1' }).click()
    await expect(page.getByRole('status', { name: 'Cleaning steps status' })).toContainText('Removed step 1.')
    await expect(page.getByText(/5 rows imported → 5 rows now; 0 steps/)).toBeVisible()
    await expect(tableRegion(page, 'Cleaned data rows')).toContainText(' Grace Hopper')
  })

  test('previews and applies remove-empty-rows with imported record numbers', async ({ page }) => {
    await openImportScreen(page)

    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('empty-rows-variants.csv'))
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('7 records')
    await continueToCleaning(page)

    await page.selectOption('#operation', 'removeEmptyRows')
    await page.getByRole('button', { name: 'Preview effect' }).click()

    await expect(page.getByRole('heading', { name: 'Preview: Remove empty rows' })).toBeVisible()
    await expect(page.getByText('Rows removed: 4')).toBeVisible()
    await expect(page.getByText('Values changed: 0')).toBeVisible()
    await expect(page.getByText('Columns affected: none')).toBeVisible()
    await expect(
      page.getByText('Imported record 1: (empty) | (empty) | (empty)'),
    ).toBeVisible()
    await expect(
      page.getByText(`Imported record 3: ${MIDDLE_DOT} | ${MIDDLE_DOT} | ${MIDDLE_DOT}`),
    ).toBeVisible()

    await page.getByRole('button', { name: 'Add step' }).click()
    await expect(page.getByText('0 values changed · 4 rows removed · Columns affected: none')).toBeVisible()
    await expect(page.getByText(/7 rows imported → 3 rows now; 1 step/)).toBeVisible()
    await expect(page.getByText('Imported file records: 1, 4')).toBeVisible()

    await page.getByRole('button', { name: 'Cleaned' }).click()
    const cleaned = tableRegion(page, 'Cleaned data rows')
    await expect(page.getByText('4 rows removed; removed rows are not shown.')).toBeVisible()
    await expect(cleaned.locator('tbody tr')).toHaveCount(3)
    await expect(cleaned).toContainText('42')
    await expect(cleaned).toContainText('Ada')
    await expect(cleaned).toContainText('Grace')
  })

  test('marks the preview out of date when the form changes and adds exactly the previewed step', async ({
    page,
  }) => {
    await openImportScreen(page)

    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('customers-messy.csv'))
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('5 records')
    await continueToCleaning(page)

    await page.getByRole('button', { name: 'Preview effect' }).click()
    await expect(
      page.getByRole('heading', { name: 'Preview: Trim whitespace (all columns)' }),
    ).toBeVisible()
    await expect(page.getByText(PREVIEW_OUT_OF_DATE)).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Add step' })).toBeEnabled()

    await page.getByRole('radio', { name: 'Selected columns' }).check()
    await page.getByRole('checkbox', { name: 'name', exact: true }).check()
    await expect(page.getByText(PREVIEW_OUT_OF_DATE)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Add step' })).toBeDisabled()
    await expect(page.getByText('No steps yet.')).toBeVisible()

    await page.getByRole('button', { name: 'Preview effect' }).click()
    await expect(
      page.getByRole('heading', { name: 'Preview: Trim whitespace (1 selected column)' }),
    ).toBeVisible()
    await expect(page.getByText(PREVIEW_OUT_OF_DATE)).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Add step' })).toBeEnabled()

    await page.getByRole('button', { name: 'Add step' }).click()
    await expect(page.getByText('Step 1: Trim whitespace (1 selected column)')).toBeVisible()
    await expect(
      page.getByText('2 values changed · 0 rows removed · Columns affected: name'),
    ).toBeVisible()
    await expect(page.getByRole('heading', { name: /Preview:/ })).toHaveCount(0)
  })

  test('leading zeros and long identifiers survive a trim unchanged', async ({ page }) => {
    await openImportScreen(page)

    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('leading-zeros-long-ids.csv'))
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('3 records')
    await continueToCleaning(page)

    await page.getByRole('button', { name: 'Add step' }).click()
    await expect(page.getByText('0 values changed · 0 rows removed · Columns affected: none')).toBeVisible()

    await page.getByRole('button', { name: 'Cleaned' }).click()
    const cleaned = tableRegion(page, 'Cleaned data rows')
    for (const value of [
      '007',
      '000123',
      '900719925474099312345',
      '123456789012345678901234567890',
    ]) {
      await expect(cleaned.getByRole('cell', { name: value, exact: true })).toBeVisible()
    }
    await expect(cleaned.getByText('Changed', { exact: true })).toHaveCount(0)
  })

  test('pages through 250 imported and cleaned rows supplied in memory', async ({ page }) => {
    await openImportScreen(page)

    // Input method for this upload: setInputFiles with an in-memory buffer, so this test
    // creates the 250-record file itself instead of adding another fixture.
    const lines = Array.from({ length: 250 }, (_, index) => `${index},  value ${index}  `)
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( {
      name: 'many-rows.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(`id,note\n${lines.join('\n')}\n`),
    })
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('250 records')
    await continueToCleaning(page)

    const imported = tableRegion(page, 'Imported data rows')
    await expect(imported.locator('tbody tr')).toHaveCount(100)
    await expect(page.getByText('Showing 100 of 250 rows')).toBeVisible()
    await expect(page.getByText('Page 1 of 3')).toBeVisible()

    await page.getByRole('button', { name: 'Next' }).click()
    await expect(imported.locator('tbody tr')).toHaveCount(100)
    await expect(imported.locator('tbody tr').first()).toContainText('value 100')
    await expect(page.getByText('Page 2 of 3')).toBeVisible()

    await page.getByRole('button', { name: 'Next' }).click()
    await expect(imported.locator('tbody tr')).toHaveCount(50)
    await expect(imported.locator('tbody tr').first()).toContainText('value 200')
    await expect(page.getByText('Showing 50 of 250 rows')).toBeVisible()
    await expect(page.getByText('Page 3 of 3')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Next' })).toBeDisabled()

    await page.getByRole('button', { name: 'Add step' }).click()
    await expect(page.getByText('250 values changed · 0 rows removed · Columns affected: note')).toBeVisible()

    await page.getByRole('button', { name: 'Cleaned' }).click()
    const cleaned = tableRegion(page, 'Cleaned data rows')
    await expect(cleaned.locator('tbody tr')).toHaveCount(100)
    await expect(cleaned.getByText('Changed', { exact: true })).toHaveCount(100)
    await expect(page.getByText('Page 1 of 3')).toBeVisible()

    await page.getByRole('button', { name: 'Next' }).click()
    await expect(cleaned.locator('tbody tr')).toHaveCount(100)
    await expect(cleaned.locator('tbody tr').first()).toContainText('value 100')
    await expect(page.getByText('Page 2 of 3')).toBeVisible()
  })
})

test.describe('cleaning workspace at 375 px', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('the page never scrolls sideways and the table scrolls inside its region', async ({ page }) => {
    await openImportScreen(page)

    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('leading-zeros-long-ids.csv'))
    await continueToCleaning(page)

    await page.getByRole('button', { name: 'Add step' }).click()
    await expect(page.getByText(/3 rows imported → 3 rows now; 1 step/)).toBeVisible()
    await page.getByRole('button', { name: 'Cleaned' }).click()

    const pageScroll = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }))
    expect(pageScroll.scrollWidth).toBeLessThanOrEqual(pageScroll.clientWidth)

    const regionScroll = await tableRegion(page, 'Cleaned data rows').evaluate((element) => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    }))
    expect(regionScroll.scrollWidth).toBeGreaterThan(regionScroll.clientWidth)
  })
})
