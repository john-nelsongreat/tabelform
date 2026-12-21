import { expect, test } from '@playwright/test'
import { at } from '../mount-path'

test.describe('B8.4 dataset append', () => {
  test('maps reordered CSV columns and previews the derived union without changing sources', async ({ page }) => {
    await page.goto(at('/append'))
    await expect(page.getByRole('heading', { name: 'Append datasets' })).toBeVisible()
    await page.getByLabel('CSV files (choose two or more)').setInputFiles([
      { name: 'left.csv', mimeType: 'text/csv', buffer: Buffer.from('Name,Amount\nAda,12\nBob,18\n') },
      { name: 'right.csv', mimeType: 'text/csv', buffer: Buffer.from('Amount,Name\n24,Grace\n') },
    ])

    await expect(page.getByText('left.csv · 2 rows')).toBeVisible()
    await expect(page.getByText('right.csv · 1 row')).toBeVisible()
    await page.getByRole('button', { name: 'Preview appended dataset' }).click()

    await expect(page.getByRole('heading', { name: '3. Append preview' })).toBeVisible()
    await expect(page.getByText(/2 source files · 3 resulting rows · 2 resulting columns/)).toBeVisible()
    await expect(page.getByText('Ada', { exact: true })).toBeVisible()
    await expect(page.getByText('Grace', { exact: true })).toBeVisible()
    await expect(page.getByText('12', { exact: true })).toBeVisible()
    await expect(page.getByText('24', { exact: true })).toBeVisible()
    await expect(page.getByText(/Original files are never changed/)).toBeVisible()
    const csvDownload = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download appended CSV' }).click()
    expect((await csvDownload).suggestedFilename()).toBe('appended-dataset.csv')
    const lineageDownload = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download row lineage JSON' }).click()
    expect((await lineageDownload).suggestedFilename()).toBe('appended-dataset-lineage.json')
    await expect(page.getByRole('status')).toContainText('appended-dataset-lineage.json')
  })

  test('rejects a single source instead of treating it as an append', async ({ page }) => {
    await page.goto(at('/append'))
    await page.getByLabel('CSV files (choose two or more)').setInputFiles({
      name: 'only.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('Name\nAda\n'),
    })
    await expect(page.getByRole('alert')).toContainText('Choose at least two CSV files')
  })
})
