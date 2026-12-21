import { expect, test } from '@playwright/test'
import { at } from '../mount-path'

test.describe('B8.6 merge preview and conflict resolution', () => {
  test('previews conflicts and unmatched rows, supports cancel, then confirms a derived dataset', async ({ page }) => {
    await page.goto(at('/merge'))
    await expect(page.getByRole('heading', { name: 'Merge datasets' })).toBeVisible()
    await page.getByLabel('Left CSV dataset').setInputFiles({
      name: 'left.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('id,name,status,left_note\n1,Ada,old,L1\n2,Bob,steady,L2\n'),
    })
    await expect(page.getByText('left.csv · 2 rows')).toBeVisible()
    await page.getByLabel('Right CSV dataset').setInputFiles({
      name: 'right.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('id,name,status,right_note\n1,Ada,new,R1\n3,Cat,new,R3\n'),
    })
    await expect(page.getByText('right.csv · 2 rows')).toBeVisible()
    await page.getByLabel('Conflicting value policy').selectOption('prefer-right')
    await page.getByRole('button', { name: 'Preview merge' }).click()
    await expect(page.getByRole('heading', { name: 'Conflicting values' })).toBeVisible()
    await expect(page.getByText('Unmatched row samples')).toBeVisible()
    await expect(page.getByText('Projected output schema')).toBeVisible()

    await page.getByRole('button', { name: 'Review merge', exact: true }).click()
    await expect(page.getByRole('dialog', { name: 'Confirm merge creation' })).toBeVisible()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: '4. Merged dataset preview' })).toHaveCount(0)

    await page.getByRole('button', { name: 'Review merge', exact: true }).click()
    await page.getByRole('button', { name: 'Confirm and create merged dataset' }).click()
    await expect(page.getByRole('heading', { name: '4. Merged dataset preview' })).toBeVisible()
    await expect(page.getByText(/3 rows · 5 columns/)).toBeVisible()
    await expect(page.getByText('left.csv · 2 rows')).toBeVisible()
    await expect(page.getByText('right.csv · 2 rows')).toBeVisible()

    const csvDownload = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download merged CSV' }).click()
    expect((await csvDownload).suggestedFilename()).toBe('merged-dataset.csv')
    const lineageDownload = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download merge lineage JSON' }).click()
    expect((await lineageDownload).suggestedFilename()).toBe('merged-dataset-lineage.json')
  })

  test('blocks duplicate keys and unresolved value conflicts before confirmation', async ({ page }) => {
    await page.goto(at('/merge'))
    await page.getByLabel('Left CSV dataset').setInputFiles({
      name: 'left.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('id,value\n1,A\n1,B\n'),
    })
    await expect(page.getByText('left.csv · 2 rows')).toBeVisible()
    await page.getByLabel('Right CSV dataset').setInputFiles({
      name: 'right.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('id,value\n1,C\n'),
    })
    await expect(page.getByText('right.csv · 1 row')).toBeVisible()
    await expect(page.getByLabel('Conflicting value policy')).toBeVisible()
    await page.getByLabel('Conflicting value policy').selectOption('prefer-left')
    await page.getByRole('button', { name: 'Preview merge' }).click()
    await expect(page.getByText('Duplicate-key conflicts')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Review merge', exact: true })).toBeDisabled()
  })
})
