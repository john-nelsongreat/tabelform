import { expect, test } from '@playwright/test'
import { at } from '../mount-path'

const recipe = {
  schemaVersion: 1,
  id: 'batch-recipe-001',
  name: 'Trim names',
  importSettings: { delimiter: 'auto', encoding: 'utf-8', headerRecordIndex: 1 },
  operations: [{ type: 'trim', scope: { kind: 'columns', columns: [{ name: 'name', occurrence: 1 }] } }],
  sourceColumns: [{ name: 'id', occurrence: 1 }, { name: 'name', occurrence: 1 }],
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
}

test.describe('B8.7 multi-file recipe replay', () => {
  test('preflights all files, isolates incompatible and malformed inputs, and downloads successful outputs as a ZIP', async ({ page }) => {
    await page.goto(at('/recipes'))
    await page.evaluate(value => {
      localStorage.setItem('tabelform:recipes:v1:index', JSON.stringify([value.id]))
      localStorage.setItem('tabelform:recipes:v1:item:' + value.id, JSON.stringify(value))
    }, recipe)
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Recipes' })).toBeVisible()
    await page.getByRole('link', { name: 'Batch replay' }).click()
    await expect(page.getByRole('heading', { name: 'Batch replay: Trim names' })).toBeVisible()

    await page.getByLabel('CSV files to process').setInputFiles([
      { name: 'good.csv', mimeType: 'text/csv', buffer: Buffer.from('id,name\n1, Ada \n') },
      { name: 'missing.csv', mimeType: 'text/csv', buffer: Buffer.from('id,other\n2,value\n') },
      { name: 'broken.csv', mimeType: 'text/csv', buffer: Buffer.from('id,note\\n1,"unterminated\\n2,ok\\n') },
    ])
    await page.getByRole('button', { name: 'Preflight remaining files' }).click()
    await expect(page.getByText('Compatible').first()).toBeVisible()
    await expect(page.getByText('Blocked').first()).toBeVisible()
    await expect(page.getByText('Import failed').first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Run compatible files' })).toBeEnabled()

    await page.getByRole('button', { name: 'Run compatible files' }).click()
    await expect(page.getByText('Complete')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Download successful outputs and manifest (ZIP)' })).toBeVisible()

    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download successful outputs and manifest (ZIP)' }).click()
    expect((await downloadPromise).suggestedFilename()).toBe('Trim names-batch-results.zip')
  })
})
