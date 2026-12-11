import { expect, test, type Page } from '@playwright/test'
import { at } from '../mount-path'

async function openProjects(page: Page) {
  await page.goto(at('/projects'))
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible()
}

test.describe('interrupted-write recovery', () => {
  test('project creation works normally through the UI', async ({ page }) => {
    await openProjects(page)
    await page.getByLabel('Project name').fill('Normal project creation')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByRole('heading', { name: 'Normal project creation' })).toBeVisible()
  })
})