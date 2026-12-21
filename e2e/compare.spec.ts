import { expect, test } from '@playwright/test'
import { at } from '../mount-path'

test.describe('B8.3 dataset comparison', () => {
  test('compares changed, added and removed records using an explicit key', async ({ page }) => {
    await page.goto(at('/compare'))
    await expect(page.getByRole('heading', { name: 'Compare datasets' })).toBeVisible()

    await page.getByLabel('Left dataset (baseline)').setInputFiles({
      name: 'baseline.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('id,name,amount\n1,Ada,10\n2,Bob,20\n3,Cy,30\n'),
    })
    await page.getByLabel('Right dataset (new version)').setInputFiles({
      name: 'new-version.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('id,name,amount\n1,Ada,11\n2,Bob,20\n4,Dee,40\n'),
    })

    await expect(page.getByLabel('Left key column')).toHaveValue(/.+/)
    await expect(page.getByLabel('Right key column')).toHaveValue(/.+/)
    await page.getByRole('button', { name: 'Compare datasets' }).click()

    await expect(page.getByRole('status', { name: 'Comparison summary' })).toContainText('changed Records')
    await expect(page.getByRole('heading', { name: 'Changed cell samples (1 total)' })).toBeVisible()
    await expect(page.getByText('10', { exact: true })).toBeVisible()
    await expect(page.getByText('11', { exact: true })).toBeVisible()
    await expect(page.getByText('Right row 3 · 4')).toBeVisible()
    await expect(page.getByText('Left row 3 · 3')).toBeVisible()
  })

  test('reports duplicate keys as ambiguous instead of pairing rows', async ({ page }) => {
    await page.goto(at('/compare'))
    await page.getByLabel('Left dataset (baseline)').setInputFiles({
      name: 'duplicate-baseline.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('id,value\nA,1\nA,2\nB,3\n'),
    })
    await page.getByLabel('Right dataset (new version)').setInputFiles({
      name: 'duplicate-new.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('id,value\nA,4\nB,3\n'),
    })
    await page.getByRole('button', { name: 'Compare datasets' }).click()
    await expect(page.getByRole('heading', { name: 'Ambiguous identity (3 rows)' })).toBeVisible()
    await expect(page.getByText('A · left 2 · right 1')).toBeVisible()
  })
})
