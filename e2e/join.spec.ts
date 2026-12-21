import { expect, test } from '@playwright/test'
import { at } from '../mount-path'

test.describe('B8.5 relational joins', () => {
  test('reviews duplicate-key cardinality before creating and downloading the joined dataset', async ({ page }) => {
    await page.goto(at('/join'))
    await expect(page.getByRole('heading', { name: 'Relational joins' })).toBeVisible()
    await page.getByLabel('Left CSV dataset').setInputFiles({
      name: 'left.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('id,value\n1,L1\n1,L2\n2,L3\n'),
    })
    await expect(page.getByText('left.csv · 3 rows')).toBeVisible()
    await page.getByLabel('Right CSV dataset').setInputFiles({
      name: 'right.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('id,value\n1,R1\n3,R3\n'),
    })

    await expect(page.getByText('right.csv · 2 rows')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Create joined dataset' })).toHaveCount(0)

    await page.getByRole('button', { name: 'Analyze join cardinality' }).click()
    await expect(page.getByText(/Duplicate keys will multiply rows/)).toBeVisible()
    await expect(page.getByText('Duplicate-key samples')).toBeVisible()
    await expect(page.getByText('Projected output schema')).toBeVisible()
    await page.getByRole('button', { name: 'Create joined dataset' }).click()

    await expect(page.getByRole('heading', { name: '4. Joined dataset preview' })).toBeVisible()
    await expect(page.getByText(/3 rows · 3 columns/)).toBeVisible()
    await expect(page.getByText('L1', { exact: true })).toBeVisible()
    await expect(page.getByText('L3', { exact: true })).toBeVisible()
    await expect(page.getByText('R1', { exact: true })).toHaveCount(2)

    const csvDownload = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download joined CSV' }).click()
    expect((await csvDownload).suggestedFilename()).toBe('joined-dataset.csv')
    const lineageDownload = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download join lineage JSON' }).click()
    expect((await lineageDownload).suggestedFilename()).toBe('joined-dataset-lineage.json')
  })

  test('decodes a Windows-1252 source without corrupting joined values', async ({ page }) => {
    await page.goto(at('/join'))
    await page.getByLabel('Left CSV encoding').selectOption('windows-1252')
    await page.getByLabel('Left CSV dataset').setInputFiles({
      name: 'latin.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from([0x69, 0x64, 0x2c, 0x6e, 0x61, 0x6d, 0x65, 0x0a, 0x31, 0x2c, 0x63, 0x61, 0x66, 0xe9, 0x0a]),
    })
    await expect(page.getByText('latin.csv · 1 row')).toBeVisible()
    await page.getByLabel('Right CSV dataset').setInputFiles({
      name: 'right.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('id,other\n1,R\n'),
    })
    await expect(page.getByText('right.csv · 1 row')).toBeVisible()
    await page.getByRole('button', { name: 'Analyze join cardinality' }).click()
    await page.getByRole('button', { name: 'Create joined dataset' }).click()
    await expect(page.getByText('café', { exact: true })).toBeVisible()
  })
})
