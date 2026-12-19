import { expect, test } from '@playwright/test'
import { at } from '../mount-path'

test('home loads and shows the Tabelform heading', async ({ page }) => {
  await page.goto(at('/'))

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tabelform')
  await expect(
    page.getByText(
      'CSV and Excel import, cleaning, recipes and export all work. Everything runs in your browser — your files are never uploaded.',
      { exact: true },
    ),
  ).toBeVisible()
  await expect(page).toHaveTitle('Tabelform')
})

test('unknown route shows not found', async ({ page }) => {
  await page.goto(at('/no-such-page'))

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found')
})
