import { expect, test } from '@playwright/test'

test('home loads and shows the CleanSheet heading', async ({ page }) => {
  await page.goto('/')

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('CleanSheet')
  await expect(
    page.getByText(
      'In development — CSV import and cleaning (trim, empty rows, duplicates, missing values) work; recipes and export are not built yet.',
    ),
  ).toBeVisible()
  await expect(page).toHaveTitle('CleanSheet')
})

test('unknown route shows not found', async ({ page }) => {
  await page.goto('/no-such-page')

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found')
})
