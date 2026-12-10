import { expect, test } from '@playwright/test'
import { at } from '../mount-path'

async function openProjects(page: import('@playwright/test').Page) {
  await page.goto(at('/'))
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Projects' }).click()
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible()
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

  test('stores multiple reviewed CSV imports and their original Blobs in one project', async ({ page }) => {
    await openProjects(page)
    await page.getByLabel('Project name').fill('Multi-dataset project')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByRole('heading', { name: 'Multi-dataset project' })).toBeVisible()
    const projectId = page.url().split('/projects/')[1]

    await page.getByRole('link', { name: 'Import CSV to project' }).click()
    await page.getByLabel('Choose a CSV file').setInputFiles({
      name: 'customers.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('name,age\nAda,36\n'),
    })
    await expect(page.getByText('Ada')).toBeVisible()
    await page.getByRole('button', { name: 'Continue to cleaning' }).click()
    await expect(page).toHaveURL(/\/clean$/)

    await page.goto(at(`/import?projectId=${projectId}`))
    await page.getByLabel('Choose a CSV file').setInputFiles({
      name: 'orders.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('order,total\nA-001,120\n'),
    })
    await expect(page.getByText('A-001')).toBeVisible()
    await page.getByRole('button', { name: 'Continue to cleaning' }).click()
    await expect(page).toHaveURL(/\/clean$/)

    await page.goto(at(`/projects/${projectId}`))
    await expect(page.getByText('2 saved')).toBeVisible()
    await expect(page.getByText('customers.csv')).toBeVisible()
    await expect(page.getByText('orders.csv')).toBeVisible()
    await page.getByRole('link', { name: 'Dataset added to project' }).first().click()
    await expect(page).toHaveURL(/#dataset-/)

    const originals = await page.evaluate(async () => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('tabelform:projects', 1)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const files = await new Promise<Array<{ fileName: string; bytes: Blob }>>((resolve, reject) => {
        const request = database.transaction('sourceFiles', 'readonly').objectStore('sourceFiles').getAll()
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const values = await Promise.all(files.map(async (file) => [file.fileName, await file.bytes.text()]))
      database.close()
      return values
    })
    expect(originals).toEqual(expect.arrayContaining([
      ['customers.csv', 'name,age\nAda,36\n'],
      ['orders.csv', 'order,total\nA-001,120\n'],
    ]))

    page.once('dialog', (dialog) => dialog.accept())
    await page.getByRole('button', { name: 'Remove customers.csv from project' }).click()
    await expect(page.getByText('1 saved')).toBeVisible()
    await expect(page.getByText('customers.csv')).not.toBeVisible()
    await expect(page.getByText('Dataset removed from project')).toBeVisible()

    const retained = await page.evaluate(async () => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('tabelform:projects', 1)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const transaction = database.transaction(['projects', 'sourceFiles', 'datasets'], 'readonly')
      const [projects, sources, datasets] = await Promise.all([
        new Promise<Array<{ datasetIds: string[]; sourceFileIds: string[] }>>((resolve, reject) => {
          const request = transaction.objectStore('projects').getAll()
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        }),
        new Promise<unknown[]>((resolve, reject) => {
          const request = transaction.objectStore('sourceFiles').getAll()
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        }),
        new Promise<unknown[]>((resolve, reject) => {
          const request = transaction.objectStore('datasets').getAll()
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        }),
      ])
      database.close()
      const project = projects[0]
      if (project === undefined) throw new Error('Expected the project record to remain stored')
      return { project, sourceCount: sources.length, datasetCount: datasets.length }
    })
    expect(retained.sourceCount).toBe(2)
    expect(retained.datasetCount).toBe(1)
    expect(retained.project.datasetIds).toHaveLength(1)
    expect(retained.project.sourceFileIds).toHaveLength(2)
  })

  test('prevents removing a parent dataset while derived child datasets still reference it', async ({ page }) => {
    await openProjects(page)
    await page.getByLabel('Project name').fill('Dataset relationship project')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByRole('heading', { name: 'Dataset relationship project' })).toBeVisible()
    const projectId = page.url().split('/projects/')[1] ?? ''
    expect(projectId).not.toBe('')

    const seeded = await page.evaluate(async (id) => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('tabelform:projects', 1)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const project = await new Promise<{
        id: string
        datasetIds: string[]
        updatedAt: string
      }>((resolve, reject) => {
        const request = database.transaction('projects', 'readonly').objectStore('projects').get(id)
        request.onsuccess = () => {
          if (request.result === undefined) reject(new Error('Expected the project to exist'))
          else resolve(request.result)
        }
        request.onerror = () => reject(request.error)
      })
      const timestamp = new Date().toISOString()
      const transaction = database.transaction(['projects', 'datasets'], 'readwrite')
      transaction.objectStore('datasets').put({
        id: 'parent-dataset',
        projectId: project.id,
        name: 'Parent dataset',
        sourceFileId: null,
        parentDatasetId: null,
        version: 1,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      transaction.objectStore('datasets').put({
        id: 'child-dataset',
        projectId: project.id,
        name: 'Derived child dataset',
        sourceFileId: null,
        parentDatasetId: 'parent-dataset',
        version: 1,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      transaction.objectStore('projects').put({
        ...project,
        datasetIds: ['parent-dataset', 'child-dataset'],
        updatedAt: timestamp,
      })
      await new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve()
        transaction.onerror = () => reject(transaction.error)
        transaction.onabort = () => reject(transaction.error)
      })
      const datasets = await new Promise<Array<{ id: string; name: string; parentDatasetId: string | null }>>((resolve, reject) => {
        const request = database.transaction('datasets', 'readonly')
          .objectStore('datasets').index('projectId').getAll(project.id)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      database.close()
      return datasets
    }, projectId)

    expect(seeded.map((dataset) => dataset.name).sort()).toEqual([
      'Derived child dataset',
      'Parent dataset',
    ])
    expect(seeded.find((dataset) => dataset.id === 'child-dataset')?.parentDatasetId).toBe('parent-dataset')

    await page.reload()
    const persistedAfterReload = await page.evaluate(async (id) => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('tabelform:projects', 1)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const records = await new Promise<Array<{ id: string; name: string; parentDatasetId: string | null }>>((resolve, reject) => {
        const request = database.transaction('datasets', 'readonly')
          .objectStore('datasets').index('projectId').getAll(id)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      database.close()
      return records
    }, projectId)
    expect(persistedAfterReload.map((dataset) => dataset.name).sort()).toEqual([
      'Derived child dataset',
      'Parent dataset',
    ])
    await expect(page.getByText('2 saved')).toBeVisible()
    await expect(page.getByText('Parent dataset', { exact: true })).toBeVisible()
    await expect(page.getByText('Derived child dataset', { exact: true })).toBeVisible()
    page.once('dialog', (dialog) => dialog.accept())
    await page.getByRole('button', { name: 'Remove Parent dataset from project' }).click()
    await expect(page.getByRole('alert')).toContainText(
      'Remove derived datasets before removing their parent dataset.',
    )
    await expect(page.getByText('Parent dataset', { exact: true })).toBeVisible()
    await expect(page.getByText('Derived child dataset', { exact: true })).toBeVisible()
  })

  test('reports malformed stored project records without silently overwriting them', async ({ page }) => {
    await openProjects(page)
    await page.evaluate(async () => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('tabelform:projects', 1)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const transaction = database.transaction('projects', 'readwrite')
      transaction.objectStore('projects').put({ id: 'corrupt-record', schemaVersion: 99, name: 'Corrupt' })
      await new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve()
        transaction.onerror = () => reject(transaction.error)
        transaction.onabort = () => reject(transaction.error)
      })
      database.close()
    })
    await page.reload()
    await expect(page.getByRole('alert')).toContainText('Stored project data is invalid')
  })

  test('shows an actionable message when browser storage is unavailable', async ({ page }) => {
    await page.addInitScript(() => {
      IDBFactory.prototype.open = function () {
        throw new DOMException('Blocked by browser policy', 'SecurityError')
      }
    })
    await page.goto(at('/projects'))
    await expect(page.getByRole('alert')).toContainText('Project storage is unavailable')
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
