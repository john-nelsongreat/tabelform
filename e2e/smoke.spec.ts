import { expect, test } from '@playwright/test'

test('home loads and shows the Tabelform heading', async ({ page }) => {
  await page.goto('/')

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tabelform')
  await expect(
    page.getByText(
      'In development — CSV import, cleaning, recipes and export work; polish and deployment are still in progress.',
    ),
  ).toBeVisible()
  await expect(page).toHaveTitle('Tabelform')
})

test('unknown route shows not found', async ({ page }) => {
  await page.goto('/no-such-page')

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found')
})
