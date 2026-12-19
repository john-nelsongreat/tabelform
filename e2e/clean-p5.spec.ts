import { expect, test, type Page } from '@playwright/test'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { at } from '../mount-path'

const FIXTURE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures')
const fixture = (name: string): string => join(FIXTURE_DIR, name)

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

const WHITESPACE_NOTE =
  'Whitespace-only cells in the selected columns: {count}. They are not treated as missing.'

test.describe('duplicates and missing values at 1440 px', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('previews, cancels, and applies duplicate removal with kept records', async ({ page }) => {
    await openImportScreen(page)

    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('duplicates-variants.csv'))
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('11 records')
    await continueToCleaning(page)

    await page.selectOption('#operation', 'removeDuplicates')
    await expect(page.getByText(/Only the key columns decide duplicates/)).toBeVisible()

    await page.getByRole('button', { name: 'Preview effect' }).click()
    await expect(
      page.getByRole('heading', { name: 'Preview: Remove duplicates (all columns; keep first)' }),
    ).toBeVisible()
    await expect(page.getByText('Rows removed: 2')).toBeVisible()
    await expect(page.getByText('Values changed: 0')).toBeVisible()
    await expect(page.getByText('Columns affected: id, name, city, left, right')).toBeVisible()
    await expect(
      page.getByText(/Imported record 2: 1 \| Ada \| London \| a \| b — kept: imported record 1/),
    ).toBeVisible()
    await expect(
      page.getByText(
        /Imported record 9: \(empty\) \| \(empty\) \| \(empty\) \| \(empty\) \| \(empty\) — kept: imported record 8/,
      ),
    ).toBeVisible()

    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByRole('heading', { name: /Preview:/ })).toHaveCount(0)
    await expect(page.getByText('No steps yet.')).toBeVisible()

    await page.getByRole('button', { name: 'Add step' }).click()
    await expect(
      page.getByText(
        '0 values changed · 2 rows removed · Columns affected: id, name, city, left, right',
      ),
    ).toBeVisible()
    await expect(page.getByText(/11 rows imported → 9 rows now; 1 step/)).toBeVisible()

    await page.getByRole('button', { name: 'Cleaned' }).click()
    await expect(tableRegion(page, 'Cleaned data rows').locator('tbody tr')).toHaveCount(9)
    await expect(page.getByText('2 rows removed; removed rows are not shown.')).toBeVisible()
  })

  test('keeps the last duplicate at its own position and reports its kept record', async ({
    page,
  }) => {
    await openImportScreen(page)

    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('duplicates-variants.csv'))
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('11 records')
    await continueToCleaning(page)

    await page.selectOption('#operation', 'removeDuplicates')
    await page.getByRole('radio', { name: 'Selected columns' }).check()
    await page.getByRole('checkbox', { name: 'name', exact: true }).check()
    await page.getByRole('radio', { name: 'Last row' }).check()

    await page.getByRole('button', { name: 'Preview effect' }).click()
    await expect(
      page.getByRole('heading', { name: 'Preview: Remove duplicates (1 selected column; keep last)' }),
    ).toBeVisible()
    await expect(page.getByText('Rows removed: 6')).toBeVisible()
    await expect(
      page.getByText(/Imported record 1: 1 \| Ada \| London \| a \| b — kept: imported record 11/),
    ).toBeVisible()
    await expect(
      page.getByText(/Imported record 10: 007 \| Ada \| London \| a \| b — kept: imported record 11/),
    ).toBeVisible()

    await page.getByRole('button', { name: 'Add step' }).click()
    await expect(
      page.getByText('0 values changed · 6 rows removed · Columns affected: name'),
    ).toBeVisible()
    await expect(page.getByText(/11 rows imported → 5 rows now; 1 step/)).toBeVisible()

    await page.getByRole('button', { name: 'Cleaned' }).click()
    const cleaned = tableRegion(page, 'Cleaned data rows')
    await expect(cleaned.locator('tbody tr')).toHaveCount(5)
    await expect(cleaned.getByRole('cell', { name: '7', exact: true })).toBeVisible()
    await expect(cleaned.getByRole('cell', { name: '1', exact: true })).toHaveCount(0)
  })

  test('fills missing cells with a literal value and marks every changed cell', async ({ page }) => {
    await openImportScreen(page)

    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('missing-variants.csv'))
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('10 records')
    await continueToCleaning(page)

    await page.selectOption('#operation', 'handleMissingValues')
    await page.selectOption('#missing-action', 'fill')
    await page.getByRole('checkbox', { name: 'email', exact: true }).check()
    await page.getByLabel('Fill value').fill('unknown@example.com')

    await page.getByRole('button', { name: 'Preview effect' }).click()
    await expect(
      page.getByRole('heading', { name: 'Preview: Fill missing values (1 column)' }),
    ).toBeVisible()
    await expect(page.getByText('Rows removed: 0')).toBeVisible()
    await expect(page.getByText('Values changed: 5')).toBeVisible()
    await expect(page.getByText('Columns affected: email')).toBeVisible()
    await expect(
      page.getByText(WHITESPACE_NOTE.replace('{count}', '1')),
    ).toBeVisible()

    await page.getByRole('button', { name: 'Add step' }).click()
    await expect(
      page.getByText('5 values changed · 0 rows removed · Columns affected: email'),
    ).toBeVisible()
    await expect(page.getByText(/10 rows imported → 10 rows now; 1 step/)).toBeVisible()

    await page.getByRole('button', { name: 'Cleaned' }).click()
    const cleaned = tableRegion(page, 'Cleaned data rows')
    await expect(cleaned.locator('td[data-changed="true"]')).toHaveCount(5)
    await expect(
      cleaned.getByRole('cell', { name: /unknown@example\.com/ }),
    ).toHaveCount(5)
  })

  test('removes rows for any missing value and for all missing values', async ({ page }) => {
    await openImportScreen(page)

    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('missing-variants.csv'))
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('10 records')
    await continueToCleaning(page)

    await page.selectOption('#operation', 'handleMissingValues')
    await page.getByRole('checkbox', { name: 'name', exact: true }).check()
    await page.getByRole('checkbox', { name: 'email', exact: true }).check()
    await expect(page.getByLabel('Any selected column is missing')).toBeChecked()

    await page.getByRole('button', { name: 'Preview effect' }).click()
    await expect(
      page.getByRole('heading', {
        name: 'Preview: Remove rows with missing values (2 columns; any missing)',
      }),
    ).toBeVisible()
    await expect(page.getByText('Rows removed: 7')).toBeVisible()
    await expect(page.getByText('Columns affected: name, email')).toBeVisible()
    await expect(page.getByText(WHITESPACE_NOTE.replace('{count}', '2'))).toBeVisible()

    await page.getByLabel('All selected columns are missing').check()
    await page.getByRole('button', { name: 'Preview effect' }).click()
    await expect(page.getByText('Rows removed: 1')).toBeVisible()

    await page.getByRole('button', { name: 'Add step' }).click()
    await expect(
      page.getByText('0 values changed · 1 row removed · Columns affected: name, email'),
    ).toBeVisible()
    await expect(page.getByText(/10 rows imported → 9 rows now; 1 step/)).toBeVisible()
    await page.getByRole('button', { name: 'Cleaned' }).click()
    await expect(tableRegion(page, 'Cleaned data rows').locator('tbody tr')).toHaveCount(9)

    await page.getByRole('button', { name: 'Remove step 1' }).click()
    await page.getByLabel('Any selected column is missing').check()
    await page.getByRole('button', { name: 'Add step' }).click()
    await expect(
      page.getByText('0 values changed · 7 rows removed · Columns affected: name, email'),
    ).toBeVisible()
    await expect(page.getByText(/10 rows imported → 3 rows now; 1 step/)).toBeVisible()
    await expect(tableRegion(page, 'Cleaned data rows').locator('tbody tr')).toHaveCount(3)
    await expect(page.getByText('7 rows removed; removed rows are not shown.')).toBeVisible()
  })

  test('shows the whitespace note and applies fills only after trimming when trim runs first', async ({
    page,
  }) => {
    await openImportScreen(page)

    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('missing-variants.csv'))
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('10 records')
    await continueToCleaning(page)

    await page.selectOption('#operation', 'handleMissingValues')
    await page.selectOption('#missing-action', 'fill')
    await page.getByRole('checkbox', { name: 'note', exact: true }).check()
    await page.getByLabel('Fill value').fill('none')

    await page.getByRole('button', { name: 'Preview effect' }).click()
    await expect(
      page.getByRole('heading', { name: 'Preview: Fill missing values (1 column)' }),
    ).toBeVisible()
    await expect(page.getByText('Values changed: 5')).toBeVisible()
    await expect(page.getByText(WHITESPACE_NOTE.replace('{count}', '2'))).toBeVisible()

    await page.getByRole('button', { name: 'Add step' }).click()
    await expect(
      page.getByText('5 values changed · 0 rows removed · Columns affected: note'),
    ).toBeVisible()
    await expect(page.getByText(WHITESPACE_NOTE.replace('{count}', '2'))).toBeVisible()

    await page.getByRole('button', { name: 'Remove step 1' }).click()
    await page.selectOption('#operation', 'trim')
    await page.getByRole('button', { name: 'Add step' }).click()
    await expect(
      page.getByText('5 values changed · 0 rows removed · Columns affected: name, email, note'),
    ).toBeVisible()

    await page.selectOption('#operation', 'handleMissingValues')
    await page.getByRole('button', { name: 'Preview effect' }).click()
    await expect(page.getByText('Values changed: 7')).toBeVisible()
    await expect(page.getByText(WHITESPACE_NOTE.replace('{count}', '2'))).toHaveCount(0)

    await page.getByRole('button', { name: 'Add step' }).click()
    await expect(
      page.getByText('7 values changed · 0 rows removed · Columns affected: note'),
    ).toBeVisible()
    await expect(page.getByText(/10 rows imported → 10 rows now; 2 steps/)).toBeVisible()

    await page.getByRole('button', { name: 'Cleaned' }).click()
    const cleaned = tableRegion(page, 'Cleaned data rows')
    await expect(cleaned.locator('td[data-changed="true"]')).toHaveCount(10)
    await expect(cleaned.getByRole('cell', { name: /none/ })).toHaveCount(7)
  })

  test('removing a duplicate step restores every imported row', async ({ page }) => {
    await openImportScreen(page)

    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('duplicates-variants.csv'))
    await expect(page.getByRole('region', { name: 'Import summary' })).toContainText('11 records')
    await continueToCleaning(page)

    await page.selectOption('#operation', 'removeDuplicates')
    await page.getByRole('button', { name: 'Add step' }).click()
    await expect(page.getByText(/11 rows imported → 9 rows now; 1 step/)).toBeVisible()

    await page.getByRole('button', { name: 'Cleaned' }).click()
    await expect(tableRegion(page, 'Cleaned data rows').locator('tbody tr')).toHaveCount(9)

    await page.getByRole('button', { name: 'Remove step 1' }).click()
    await expect(page.getByText(/11 rows imported → 11 rows now; 0 steps/)).toBeVisible()
    await expect(tableRegion(page, 'Cleaned data rows').locator('tbody tr')).toHaveCount(11)
    await expect(page.getByText('2 rows removed; removed rows are not shown.')).toHaveCount(0)
  })
})

test.describe('duplicates and missing values at 375 px', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('the new forms never scroll the page sideways and the table still scrolls inside', async ({
    page,
  }) => {
    await openImportScreen(page)

    // Input method for this upload: Playwright's setInputFiles on the labelled file input.
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles( fixture('leading-zeros-long-ids.csv'))
    await continueToCleaning(page)

    await page.selectOption('#operation', 'removeDuplicates')
    await page.getByRole('radio', { name: 'Selected columns' }).check()
    await page.getByRole('checkbox', { name: 'account', exact: true }).check()
    await expect(page.getByLabel('Last row')).toBeVisible()

    let pageScroll = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }))
    expect(pageScroll.scrollWidth).toBeLessThanOrEqual(pageScroll.clientWidth)

    await page.selectOption('#operation', 'handleMissingValues')
    await page.selectOption('#missing-action', 'fill')
    await page.getByRole('checkbox', { name: 'amount', exact: true }).check()
    await page.getByLabel('Fill value').fill('n/a')
    await expect(page.getByText('1 to 1000 characters. The value is stored as plain text.')).toBeVisible()

    pageScroll = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }))
    expect(pageScroll.scrollWidth).toBeLessThanOrEqual(pageScroll.clientWidth)

    await page.getByRole('button', { name: 'Add step' }).click()
    await expect(page.getByText(/3 rows imported → 3 rows now; 1 step/)).toBeVisible()
    await page.getByRole('button', { name: 'Cleaned' }).click()

    pageScroll = await page.evaluate(() => ({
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
