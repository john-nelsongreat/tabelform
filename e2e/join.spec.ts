import { expect, test } from '@playwright/test'
import { at } from '../mount-path'

test.describe('B8.5 relational joins', () => {
  test('analyzes many-to-many multiplication and unmatched blank-key rows before building a full join', async ({ page }) => {
    await page.goto(at('/join'))
    await expect(page.getByRole('heading', { name: 'Join datasets' })).toBeVisible()

    await page.getByLabel('Left dataset').setInputFiles({
      name: 'customers.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('id,region,value\nA,North,10\nA,South,20\n,West,30\nB,East,40\n'),
    })
    await page.getByLabel('Right dataset').setInputFiles({
      name: 'owners.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('code,region,owner\nA,North,Ada\nA,South,Bob\nC,West,Cy\n,Unknown,Blank\n'),
    })

    await page.getByRole('button', { name: 'Add key pair' }).click()
    await page.getByLabel('Join type').selectOption('full')
    await page.getByRole('button', { name: 'Analyze join' }).click()

    await expect(page.getByRole('heading', { name: 'Join analysis' })).toBeVisible()
    await expect(page.getByText('Many-to-many relationship')).toBeVisible()
    await expect(page.getByText('4', { exact: true })).toBeVisible()
    await expect(page.getByText('8', { exact: true })).toBeVisible()
    await expect(page.getByText(/Rows with blank key components never match/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Build join preview' })).toBeEnabled()

    await page.getByRole('button', { name: 'Build join preview' }).click()
    await expect(page.getByRole('heading', { name: 'Joined dataset preview' })).toBeVisible()
    await expect(page.getByText('8 output rows')).toBeVisible()
    await expect(page.getByRole('columnheader', { name: 'region_left' })).toBeVisible()
    await expect(page.getByRole('columnheader', { name: 'region_right' })).toBeVisible()

    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download joined CSV' }).click()
    const download = await downloadPromise
    expect(download.suggestedFilename()).toBe('joined-dataset.csv')
    const lineagePromise = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download row lineage JSON' }).click()
    expect((await lineagePromise).suggestedFilename()).toBe('joined-dataset-lineage.json')
    await expect(page.getByText(/Downloaded joined-dataset-lineage\\.json/)).toBeVisible()
  })

  test('allows a user to choose key normalization and rename conflicting headers', async ({ page }) => {
    await page.goto(at('/join'))
    await page.getByLabel('Left dataset').setInputFiles({
      name: 'left.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('id,value\n A ,left\n'),
    })
    await page.getByLabel('Right dataset').setInputFiles({
      name: 'right.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('id,value\na,right\n'),
    })

    await expect(page.getByLabel('Left key')).toHaveValue(/.+/)
    await page.getByLabel('Key normalization').selectOption('trim-case-insensitive')
    await page.getByLabel('Left conflict suffix').fill('_source')
    await page.getByLabel('Left · id output name').fill('Customer ID')
    await page.getByRole('button', { name: 'Analyze join' }).click()
    await expect(page.getByRole('heading', { name: 'Join analysis' })).toBeVisible()
    await page.getByRole('button', { name: 'Build join preview' }).click()
    await expect(page.getByRole('columnheader', { name: 'Customer ID' })).toBeVisible()
  })
})
