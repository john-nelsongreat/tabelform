import { expect, test } from '@playwright/test'

async function openProjects(page: import('@playwright/test').Page) {
  await page.goto('/')
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Projects' }).click()
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible()
}

test.describe('persistent projects', () => {
  test('creates a project and reopens it after a browser reload', async ({ page }) => {
    await openProjects(page)
    await page.getByLabel('Project name').fill('Quarterly customer review')
    await page.getByLabel(/Description/).fill('A persistent project workspace')
    await page.getByRole('button', { name: 'Create project' }).click()

    await expect(page.getByRole('heading', { name: 'Quarterly customer review' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Recent activity' })).toBeVisible()
    await expect(page.getByText('Project created')).toBeVisible()

    const stored = await page.evaluate(async () => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('tabelform:projects', 1)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const project = await new Promise<unknown>((resolve, reject) => {
        const request = database.transaction('projects', 'readonly').objectStore('projects').getAll()
        request.onsuccess = () => resolve(request.result[0])
        request.onerror = () => reject(request.error)
      })
      database.close()
      return project
    })
    expect(stored).toMatchObject({
      name: 'Quarterly customer review',
      description: 'A persistent project workspace',
      schemaVersion: 1,
      datasetIds: [],
      sourceFileIds: [],
    })

    await page.reload()
    await expect(page.getByRole('heading', { name: 'Quarterly customer review' })).toBeVisible()
    await page.getByRole('link', { name: 'All projects' }).click()
    await expect(page.getByRole('link', { name: 'Quarterly customer review' })).toBeVisible()
  })

  test('renames, archives and permanently deletes only after confirmation', async ({ page }) => {
    await openProjects(page)
    await page.getByLabel('Project name').fill('Project lifecycle')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByRole('heading', { name: 'Project lifecycle' })).toBeVisible()
    await page.getByRole('link', { name: 'All projects' }).click()

    await page.getByRole('button', { name: 'Rename' }).click()
    await page.getByLabel('New project name').fill('Renamed project')
    await page.getByRole('button', { name: 'Save name' }).click()
    await expect(page.getByRole('link', { name: 'Renamed project' })).toBeVisible()

    await page.getByRole('button', { name: 'Archive' }).click()
    await expect(page.getByText('No projects yet.')).toBeVisible()
    await page.getByLabel('Show archived').check()
    await expect(page.getByRole('link', { name: 'Renamed project' })).toBeVisible()

    page.once('dialog', (dialog) => dialog.accept())
    await page.getByRole('button', { name: 'Delete' }).click()
    await expect(page.getByText('No projects found.')).toBeVisible()
  })
})
