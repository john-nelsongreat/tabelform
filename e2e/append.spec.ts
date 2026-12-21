import { expect, test } from '@playwright/test'
import { at } from '../mount-path'

test.describe('B8.4 dataset append/union', () => {
  test('maps reordered and missing columns, previews source lineage, and exports the combined CSV', async ({ page }) => {
    await page.goto(at('/append'))
    await expect(page.getByRole('heading', { name: 'Append datasets' })).toBeVisible()

    await page.getByLabel('Left dataset (first rows)').setInputFiles({
      name: 'baseline.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('id,name,amount\n1,Ada,10\n2,Bob,20\n'),
    })
    await page.getByLabel('Right dataset (rows appended after left)').setInputFiles({
      name: 'new.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('amount,region,id\n30,North,3\n'),
    })

    await expect(page.getByRole('heading', { name: 'Review the column mapping' })).toBeVisible()
    await page.getByRole('button', { name: 'Preview append' }).click()

    await expect(page.getByRole('heading', { name: 'Append preview' })).toBeVisible()
    await expect(page.getByRole('cell', { name: 'baseline.csv' })).toBeVisible()
    await expect(page.getByRole('cell', { name: 'new.csv' })).toBeVisible()
    await expect(page.getByText('North', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Download combined CSV' })).toBeEnabled()
    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download combined CSV' }).click()
    const download = await downloadPromise
    expect(download.suggestedFilename()).toBe('combined-dataset.csv')
  })

  test('blocks incompatible inferred types and allows separate output columns', async ({ page }) => {
    await page.goto(at('/append'))
    await page.getByLabel('Left dataset (first rows)').setInputFiles({
      name: 'numbers.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('amount\n10\n20\n'),
    })
    await page.getByLabel('Right dataset (rows appended after left)').setInputFiles({
      name: 'labels.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('amount\nhigh\n'),
    })
    await page.getByRole('button', { name: 'Preview append' }).click()
    await expect(page.getByRole('alert')).toContainText('Cannot map amount (number) to amount (text)')

    const leftSelect = page.locator('fieldset').getByLabel('Left input')
    const rightSelect = page.locator('fieldset').getByLabel('Right input')
    await leftSelect.selectOption('left-amount')
    await rightSelect.selectOption('')
    await page.getByRole('button', { name: 'Add output column' }).click()
    const second = page.locator('fieldset').nth(1)
    await second.getByLabel('Left input').selectOption('')
    await second.getByLabel('Right input').selectOption('right-amount')
    await second.getByLabel('Output name').fill('amount (text)')
    await page.getByRole('button', { name: 'Preview append' }).click()
    await expect(page.getByRole('heading', { name: 'Append preview' })).toBeVisible()
  })
})
