import { expect, test } from '@playwright/test'
import { at } from '../mount-path'

async function openProjects(page: import('@playwright/test').Page) {
  await page.goto(at('/'))
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Projects' }).click()
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible()
}

interface StoredDatasetVersion {
  id: string
  version: number
  parentVersionId: string | null
  sourceFileId: string | null
  storageKind: string
  engine: string
  contentHash: string
  importSettings: unknown
  rowCount: number | null
  columnCount: number | null
  operationLog: Array<{
    type: string
    parametersJson: string
    softwareVersion: string
    schemaVersion: number
  }>
  payloadText: string | null
}

/** Reads the dataset pointer, its versions and the original source bytes from IndexedDB. */
async function readStoredDataset(
  page: import('@playwright/test').Page,
  datasetId: string,
): Promise<{
  dataset: {
    id: string
    version: number
    currentVersionId?: string
    sourceFileId: string
  }
  sourceText: string | null
  sourceHash: string | null
  versions: StoredDatasetVersion[]
}> {
  return page.evaluate(async (id) => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('tabelform:projects')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const transaction = database.transaction(
      ['datasets', 'sourceFiles', 'datasetVersions'],
      'readonly',
    )
    const readAll = <T>(store: string): Promise<T[]> => new Promise((resolve, reject) => {
      const request = transaction.objectStore(store).getAll()
      request.onsuccess = () => resolve(request.result as T[])
      request.onerror = () => reject(request.error)
    })
    type DatasetRow = {
      id: string
      version: number
      currentVersionId?: string
      sourceFileId: string
    }
    type SourceRow = { id: string; bytes: Blob; contentHash?: string }
    type VersionRow = Omit<StoredDatasetVersion, 'payloadText'> & {
      datasetId: string
      payload: Blob | null
    }
    const [datasets, sources, versions] = await Promise.all([
      readAll<DatasetRow>('datasets'),
      readAll<SourceRow>('sourceFiles'),
      readAll<VersionRow>('datasetVersions'),
    ])
    database.close()
    const dataset = datasets.find((item) => item.id === id)
    if (dataset === undefined) throw new Error('The project dataset must exist.')
    const forDataset = versions.filter((item) => item.datasetId === id)
    const source = sources.find((item) => item.id === dataset.sourceFileId)
    const mapped = await Promise.all(forDataset.map(async (item) => {
      const { payload, ...rest } = item
      return {
        ...rest,
        payloadText: payload === null ? null : await payload.text(),
      }
    }))
    return {
      dataset,
      sourceText: source === undefined ? null : await source.bytes.text(),
      sourceHash: source?.contentHash ?? null,
      versions: mapped,
    }
  }, datasetId)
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
        const request = indexedDB.open('tabelform:projects')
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

    await page.getByRole('link', { name: 'Import file to project' }).click()
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles({
      name: 'customers.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('name,age\nAda,36\n'),
    })
    await expect(page.getByRole('region', { name: 'Data table' }).getByText('Ada', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Continue to cleaning' }).click()
    await expect(page).toHaveURL(/\/clean\?projectId=.*&datasetId=.*&versionId=/)

    await page.goto(at(`/clean?projectId=${projectId}`))
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles({
      name: 'orders.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('order,total\nA-001,120\n'),
    })
    await expect(page.getByText('A-001')).toBeVisible()
    await page.getByRole('button', { name: 'Continue to cleaning' }).click()
    await expect(page).toHaveURL(/\/clean\?projectId=.*&datasetId=.*&versionId=/)

    await page.goto(at(`/projects/${projectId}`))
    await expect(page.getByText('2 saved')).toBeVisible()
    await expect(page.getByText('customers.csv', { exact: true })).toBeVisible()
    await expect(page.getByText('orders.csv', { exact: true })).toBeVisible()
    await page.getByRole('link', { name: 'Dataset added to project' }).first().click()
    await expect(page).toHaveURL(/#dataset-/)

    const originals = await page.evaluate(async () => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('tabelform:projects')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const files = await new Promise<Array<{ fileName: string; bytes: Blob; detectedFormat?: string; hashAlgorithm?: string; contentHash?: string }>>((resolve, reject) => {
        const request = database.transaction('sourceFiles', 'readonly').objectStore('sourceFiles').getAll()
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const values = await Promise.all(files.map(async (file) => ({
        fileName: file.fileName,
        text: await file.bytes.text(),
        detectedFormat: file.detectedFormat,
        hashAlgorithm: file.hashAlgorithm,
        contentHash: file.contentHash,
        computedHash: `sha256:${[...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.bytes.arrayBuffer()))].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`,
      })))
      database.close()
      return values
    })
    expect(originals).toEqual(expect.arrayContaining([
      expect.objectContaining({ fileName: 'customers.csv', text: 'name,age\nAda,36\n', detectedFormat: 'csv', hashAlgorithm: 'SHA-256' }),
      expect.objectContaining({ fileName: 'orders.csv', text: 'order,total\nA-001,120\n', detectedFormat: 'csv', hashAlgorithm: 'SHA-256' }),
    ]))
    for (const file of originals) expect(file.contentHash).toBe(file.computedHash)

    const initialVersions = await page.evaluate(async () => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('tabelform:projects')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const records = await new Promise<Array<{
        version: number
        engine: string
        storageKind: string
        importSettings: { delimiter: string; encoding: string; headerRecordIndex: number } | null
        rowCount: number
        columnCount: number
        operationLog: unknown[]
      }>>((resolve, reject) => {
        const request = database.transaction('datasetVersions', 'readonly').objectStore('datasetVersions').getAll()
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      database.close()
      return records
    })
    expect(initialVersions).toHaveLength(2)
    expect(initialVersions.every((version) => (
      version.version === 1
      && version.engine === 'csv'
      && version.storageKind === 'source-reference'
      && version.importSettings?.encoding === 'utf-8'
      && version.importSettings?.headerRecordIndex === 1
      && version.rowCount === 1
      && version.columnCount === 2
      && version.operationLog.length === 0
    ))).toBe(true)

    const orderedActivity = await page.evaluate(async (id) => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('tabelform:projects')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const records = await new Promise<Array<{ sequence: number; kind: string; summary: string }>>((resolve, reject) => {
        const request = database.transaction('activity', 'readonly')
          .objectStore('activity').index('projectId').getAll(id)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      database.close()
      return records.sort((left, right) => right.sequence - left.sequence)
    }, projectId)
    expect(orderedActivity.map((item) => item.sequence)).toEqual([5, 4, 3, 2, 1])
    expect(orderedActivity.map((item) => item.kind)).toEqual([
      'dataset-created',
      'source-imported',
      'dataset-created',
      'source-imported',
      'project-created',
    ])
    expect(orderedActivity.every((item) => !/Ada|A-001/.test(item.summary))).toBe(true)

    page.once('dialog', (dialog) => dialog.accept())
    await page.getByRole('button', { name: 'Remove from project: customers.csv' }).click()
    await expect(page.getByText('1 saved')).toBeVisible()
    await expect(page.getByText('customers.csv', { exact: true })).not.toBeVisible()
    await expect(page.getByText('Dataset removed from project')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Dataset removed from project' })).toHaveCount(0)

    const retained = await page.evaluate(async () => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('tabelform:projects')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const transaction = database.transaction(['projects', 'sourceFiles', 'datasets', 'datasetVersions'], 'readonly')
      const [projects, sources, datasets, versions] = await Promise.all([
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
        new Promise<unknown[]>((resolve, reject) => {
          const request = transaction.objectStore('datasetVersions').getAll()
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        }),
      ])
      database.close()
      const project = projects[0]
      if (project === undefined) throw new Error('Expected the project record to remain stored')
      return { project, sourceCount: sources.length, datasetCount: datasets.length, versionCount: versions.length }
    })
    expect(retained.sourceCount).toBe(2)
    expect(retained.datasetCount).toBe(1)
    expect(retained.versionCount).toBe(1)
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
        const request = indexedDB.open('tabelform:projects')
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
        const request = indexedDB.open('tabelform:projects')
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
    await page.getByRole('button', { name: 'Remove from project: Parent dataset' }).click()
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
        const request = indexedDB.open('tabelform:projects')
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

  test('aborts all queued project writes when a later activity write fails', async ({ page }) => {
    await page.addInitScript(() => {
      const originalAdd = IDBObjectStore.prototype.add
      IDBObjectStore.prototype.add = function (value: unknown, key?: IDBValidKey) {
        if (
          this.name === 'activity'
          && typeof value === 'object'
          && value !== null
          && 'kind' in value
          && value.kind === 'project-created'
        ) {
          throw new DOMException('Simulated quota exhaustion', 'QuotaExceededError')
        }
        return key === undefined ? originalAdd.call(this, value) : originalAdd.call(this, value, key)
      }
    })
    await openProjects(page)
    await page.getByLabel('Project name').fill('Must not partially save')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByRole('alert')).toContainText('Browser storage is full')

    const counts = await page.evaluate(async () => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('tabelform:projects')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const transaction = database.transaction(['projects', 'activity'], 'readonly')
      const [projects, activity] = await Promise.all([
        new Promise<number>((resolve, reject) => {
          const request = transaction.objectStore('projects').count()
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        }),
        new Promise<number>((resolve, reject) => {
          const request = transaction.objectStore('activity').count()
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        }),
      ])
      database.close()
      return { projects, activity }
    })
    expect(counts).toEqual({ projects: 0, activity: 0 })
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
    await page.getByRole('link', { name: 'Renamed project' }).click()
    await expect(page.getByText('This project is archived.')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Import file to project' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Restore project' }).click()
    await expect(page.getByText('This project is archived.')).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Import file to project' })).toBeVisible()
    await expect(page.getByText('Project restored')).toBeVisible()

    await page.getByRole('link', { name: 'All projects' }).click()
    await expect(page.getByRole('link', { name: 'Renamed project' })).toBeVisible()
    await page.getByRole('button', { name: 'Archive' }).click()
    await expect(page.getByText('No projects yet.')).toBeVisible()
    await page.getByLabel('Show archived').check()
    const archivedProject = page.getByRole('listitem').filter({ hasText: 'Renamed project' })
    await expect(archivedProject.getByRole('link', { name: 'Renamed project' })).toBeVisible()

    page.once('dialog', (dialog) => dialog.accept())
    await archivedProject.getByRole('button', { name: 'Delete' }).click()
    await expect(page.getByText('No projects found.')).toBeVisible()
  })

  test('shows recent projects and keeps datasets and activity isolated by project', async ({ page }) => {
    await openProjects(page)
    await page.getByLabel('Project name').fill('Alpha workspace')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByRole('heading', { name: 'Alpha workspace' })).toBeVisible()
    const alphaId = page.url().split('/projects/')[1] ?? ''
    expect(alphaId).not.toBe('')

    await page.getByRole('link', { name: 'Import file to project' }).click()
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles({
      name: 'alpha-private.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('name,secret\nAda,ALPHA-ONLY-VALUE\n'),
    })
    // The preview table renders asynchronously after the file is parsed; wait
    // for it before asserting cell contents so the test is not flaky.
    await expect(page.getByRole('heading', { name: 'Table preview' })).toBeVisible()
    await expect(page.getByText('ALPHA-ONLY-VALUE')).toBeVisible()
    await page.getByRole('button', { name: 'Continue to cleaning' }).click()
    await expect(page).toHaveURL(/\/clean\?projectId=.*&datasetId=.*&versionId=/)

    await page.goto(at('/projects'))
    await page.getByLabel('Project name').fill('Beta workspace')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByRole('heading', { name: 'Beta workspace' })).toBeVisible()
    const betaId = page.url().split('/projects/')[1] ?? ''
    expect(betaId).not.toBe('')

    await page.goto(at(`/projects/${betaId}`))
    await expect(page.getByText('No datasets in this project yet.')).toBeVisible()
    await expect(page.getByText('alpha-private.csv', { exact: true })).not.toBeVisible()
    await expect(page.getByText('Source file added to project')).not.toBeVisible()
    await expect(page.getByText('ALPHA-ONLY-VALUE')).not.toBeVisible()

    await page.goto(at('/'))
    const recent = page.getByRole('region', { name: 'Recent projects' })
    await expect(recent.getByRole('link', { name: 'Beta workspace' })).toBeVisible()
    await expect(recent.getByRole('link', { name: 'Alpha workspace' })).toBeVisible()
    await recent.getByRole('link', { name: 'Alpha workspace' }).click()
    await expect(page).toHaveURL(new RegExp(`/projects/${alphaId}$`))
    await expect(page.getByText('alpha-private.csv', { exact: true })).toBeVisible()
    await expect(page.getByText('ALPHA-ONLY-VALUE')).not.toBeVisible()
  })

  test('permanent project deletion removes only that project’s stored records', async ({ page }) => {
    await openProjects(page)
    await page.getByLabel('Project name').fill('Project to delete')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByRole('heading', { name: 'Project to delete' })).toBeVisible()
    const deletedId = page.url().split('/projects/')[1] ?? ''

    await page.getByRole('link', { name: 'Import file to project' }).click()
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles({
      name: 'delete-with-project.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('id\nDELETE-ME\n'),
    })
    await expect(page.getByText('DELETE-ME')).toBeVisible()
    await page.getByRole('button', { name: 'Continue to cleaning' }).click()
    await expect(page).toHaveURL(/\/clean\?projectId=.*&datasetId=.*&versionId=/)

    await page.goto(at('/projects'))
    await page.getByLabel('Project name').fill('Project to preserve')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByRole('heading', { name: 'Project to preserve' })).toBeVisible()
    const retainedId = page.url().split('/projects/')[1] ?? ''
    expect(retainedId).not.toBe(deletedId)

    await page.goto(at('/projects'))
    page.once('dialog', (dialog) => dialog.accept())
    const deleteCard = page.getByRole('listitem').filter({ hasText: 'Project to delete' })
    await deleteCard.getByRole('button', { name: 'Delete' }).click()
    await expect(page.getByRole('link', { name: 'Project to delete' })).not.toBeVisible()
    await expect(page.getByRole('link', { name: 'Project to preserve' })).toBeVisible()

    const records = await page.evaluate(async () => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('tabelform:projects')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const transaction = database.transaction(['projects', 'datasets', 'sourceFiles', 'activity'], 'readonly')
      const stores = ['projects', 'datasets', 'sourceFiles', 'activity'] as const
      const values = await Promise.all(stores.map((store) => new Promise<unknown[]>((resolve, reject) => {
        const request = transaction.objectStore(store).getAll()
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })))
      database.close()
      return Object.fromEntries(stores.map((store, index) => [store, values[index]]))
    }) as {
      projects: Array<{ id: string }>
      datasets: Array<{ projectId: string }>
      sourceFiles: Array<{ projectId: string }>
      activity: Array<{ projectId: string }>
    }
    expect(records.projects.map((project) => project.id)).toEqual([retainedId])
    expect(records.datasets.every((dataset) => dataset.projectId !== deletedId)).toBe(true)
    expect(records.sourceFiles.every((source) => source.projectId !== deletedId)).toBe(true)
    expect(records.activity.every((item) => item.projectId !== deletedId)).toBe(true)
  })

  test('reopens saved datasets, restores versions without erasing history and branches independently', async ({ page }) => {
    await openProjects(page)
    await page.getByLabel('Project name').fill('Version recovery project')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByRole('heading', { name: 'Version recovery project' })).toBeVisible()
    const projectId = page.url().split('/projects/')[1] ?? ''
    expect(projectId).not.toBe('')

    await page.getByRole('link', { name: 'Import file to project' }).click()
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles({
      name: 'versioned.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('name,age\\nAda,36\\n'),
    })
    await expect(page.getByRole('region', { name: 'Data table' }).getByText('Ada', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Continue to cleaning' }).click()
    await expect(page).toHaveURL(/\/clean\?projectId=.*&datasetId=.*&versionId=/)

    await page.goto(at(`/projects/${projectId}`))
    const seeded = await page.evaluate(async () => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('tabelform:projects')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const transaction = database.transaction(['datasets', 'datasetVersions'], 'readwrite')
      const datasetStore = transaction.objectStore('datasets')
      const versionStore = transaction.objectStore('datasetVersions')
      const dataset = await new Promise<{ id: string; version: number; currentVersionId?: string }>((resolve, reject) => {
        const request = datasetStore.getAll()
        request.onsuccess = () => {
          if (request.result[0] === undefined) reject(new Error('Expected the imported dataset'))
          else resolve(request.result[0])
        }
        request.onerror = () => reject(request.error)
      })
      const original = await new Promise<Record<string, unknown>>((resolve, reject) => {
        const request = versionStore.getAll()
        request.onsuccess = () => {
          if (request.result[0] === undefined) reject(new Error('Expected the imported version'))
          else resolve(request.result[0])
        }
        request.onerror = () => reject(request.error)
      })
      const next = {
        ...original,
        id: 'seeded-version-2',
        version: 2,
        parentVersionId: original.id,
        restoredFromVersionId: null,
        createdAt: new Date().toISOString(),
      }
      versionStore.add(next)
      datasetStore.put({ ...dataset, version: 2, currentVersionId: next.id })
      await new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve()
        transaction.onerror = () => reject(transaction.error)
        transaction.onabort = () => reject(transaction.error)
      })
      database.close()
      return { datasetId: dataset.id, originalVersionId: String(original.id) }
    })
    await page.reload()
    await expect(page.getByText('2 version record(s)')).toBeVisible()

    page.on('dialog', (dialog) => dialog.accept(dialog.type() === 'prompt' ? 'Customers branch' : undefined))
    await page.getByRole('button', { name: 'Open saved dataset' }).click()
    await expect(page).toHaveURL(/\/import\?projectId=.*&reopenedDataset=/)
    await expect(page.getByRole('region', { name: 'Reopened project dataset' })).toBeVisible()
    await expect(page.getByLabel('Delimiter')).toHaveValue(',')
    await expect(page.getByText('Ada')).toBeVisible()
    await page.getByRole('button', { name: 'Continue to cleaning' }).click()
    await expect(page).toHaveURL(/\/clean\?projectId=.*&datasetId=.*&versionId=/)

    await page.goto(at(`/projects/${projectId}`))
    await page.getByText('Version history').click()
    await page.getByRole('button', { name: 'Restore as new version' }).last().click()
    await expect(page.getByText('3 version record(s)')).toBeVisible()
    await expect(page.getByText('Version 3 · Current')).toBeVisible()

    await page.getByRole('button', { name: 'Create branch' }).first().click()
    await expect(page.getByText('Customers branch', { exact: true })).toBeVisible()
    const branchLineage = await page.evaluate(async () => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('tabelform:projects')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const transaction = database.transaction(['datasets', 'datasetVersions'], 'readonly')
      const datasetsRequest = transaction.objectStore('datasets').getAll()
      const versionsRequest = transaction.objectStore('datasetVersions').getAll()
      const [datasets, versions] = await Promise.all([
        new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
          datasetsRequest.onsuccess = () => resolve(datasetsRequest.result as Array<Record<string, unknown>>)
          datasetsRequest.onerror = () => reject(datasetsRequest.error)
        }),
        new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
          versionsRequest.onsuccess = () => resolve(versionsRequest.result as Array<Record<string, unknown>>)
          versionsRequest.onerror = () => reject(versionsRequest.error)
        }),
      ])
      const branchDataset = datasets.find((dataset) => dataset.name === 'Customers branch')
      const branchVersion = versions.find((version) => version.datasetId === branchDataset?.id)
      database.close()
      return {
        parentDatasetId: branchDataset?.parentDatasetId,
        parentVersionId: branchVersion?.parentVersionId,
        restoredFromVersionId: branchVersion?.restoredFromVersionId,
      }
    })
    expect(branchLineage.parentDatasetId).toBe(seeded.datasetId)
    expect(branchLineage.parentVersionId).toBeTruthy()
    expect(branchLineage.restoredFromVersionId).toBeNull()
    expect(seeded.datasetId).not.toBe('')
    expect(seeded.originalVersionId).not.toBe('')
  })

  test('saves explicitly approved cleaning as an immutable version and reopens it', async ({ page }) => {
    await openProjects(page)
    await page.getByLabel('Project name').fill('Approved cleaning versions')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByRole('heading', { name: 'Approved cleaning versions' })).toBeVisible()
    const projectId = page.url().split('/projects/')[1] ?? ''
    expect(projectId).not.toBe('')

    await page.getByRole('link', { name: 'Import file to project' }).click()
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles({
      name: 'approved-cleaning.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('id,name\n1, Ada \n , \n2,Grace\n'),
    })
    await expect(page.getByRole('heading', { name: 'Table preview' })).toBeVisible()
    await expect(page.getByText('Ada')).toBeVisible()
    await page.getByRole('button', { name: 'Continue to cleaning' }).click()
    await expect(page).toHaveURL(/\/clean\?projectId=.*&datasetId=.*&versionId=/)

    const cleanParams = new URL(page.url()).searchParams
    const datasetId = cleanParams.get('datasetId') ?? ''
    const parentVersionId = cleanParams.get('versionId') ?? ''
    expect(datasetId).not.toBe('')
    expect(parentVersionId).not.toBe('')

    // Building steps and previewing them stays session-local.
    await page.getByRole('button', { name: 'Add step' }).click()
    await page.getByLabel('Operation').selectOption('removeEmptyRows')
    await page.getByRole('button', { name: 'Add step' }).click()
    await page.getByRole('button', { name: 'Preview effect' }).click()
    await expect(page.getByRole('heading', { name: 'Preview: Remove empty rows' })).toBeVisible()

    const before = await readStoredDataset(page, datasetId)
    expect(before.versions).toHaveLength(1)
    expect(before.dataset.currentVersionId).toBe(parentVersionId)

    await page.getByRole('button', { name: 'Save cleaned result as version' }).click()
    await expect(page.getByRole('status', { name: 'Version save status' }))
      .toHaveText('Saved version 2.')
    await expect.poll(() => new URL(page.url()).searchParams.get('versionId'))
      .not.toBe(parentVersionId)

    const after = await readStoredDataset(page, datasetId)
    expect(after.versions).toHaveLength(2)
    expect(after.dataset.version).toBe(2)
    const parent = after.versions.find((version) => version.id === parentVersionId)
    const saved = after.versions.find(
      (version) => version.id === after.dataset.currentVersionId,
    )
    expect(parent).toMatchObject({
      version: 1,
      parentVersionId: null,
      storageKind: 'source-reference',
      operationLog: [],
    })
    expect(parent?.payloadText).toBeNull()
    expect(parent?.importSettings).toEqual({
      delimiter: ',',
      encoding: 'utf-8',
      headerRecordIndex: 1,
    })
    expect(after.sourceText).toBe('id,name\n1, Ada \n , \n2,Grace\n')
    expect(after.sourceHash).toBe(parent?.contentHash)
    expect(saved).toMatchObject({
      version: 2,
      parentVersionId,
      sourceFileId: parent?.sourceFileId,
      storageKind: 'snapshot',
      engine: 'csv',
      rowCount: 2,
      columnCount: 2,
      importSettings: { delimiter: ',', encoding: 'utf-8', headerRecordIndex: 1 },
    })
    expect(saved?.operationLog.map((entry) => entry.type))
      .toEqual(['trim', 'removeEmptyRows'])
    expect(saved?.operationLog.every((entry) => (
      entry.softwareVersion === '0.0.0' && entry.schemaVersion === 1
    ))).toBe(true)
    // The snapshot is the cleaned result, not the original bytes.
    expect(saved?.payloadText).toBe('id,name\r\n1,Ada\r\n2,Grace\r\n')
    expect(saved?.contentHash).toMatch(/^sha256:[0-9a-f]{64}$/)

    await page.goto(at(`/projects/${projectId}`))
    await expect(page.getByText('2 version record(s)')).toBeVisible()
    await page.getByText('Version history').click()
    await expect(page.getByText('Version 2 · Current')).toBeVisible()
    await expect(page.getByText('Delimiter: comma, encoding: utf-8, header row: 1')).toHaveCount(2)
    await page.getByRole('button', { name: 'Open saved dataset' }).click()
    await expect(page.getByRole('region', { name: 'Reopened project dataset' })).toBeVisible()
    await expect(page.getByText('2 records', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Continue to cleaning' }).click()
    await expect(page).toHaveURL(new RegExp(`versionId=${after.dataset.currentVersionId ?? ''}`))
    await expect(page.getByRole('button', { name: 'Save cleaned result as version' })).toBeDisabled()

    // A reopened snapshot is the base for the next child; its provenance is a singular delta.
    await page.getByLabel('Operation').selectOption('removeDuplicates')
    await page.getByRole('button', { name: 'Add step' }).click()
    await page.getByRole('button', { name: 'Save cleaned result as version' }).click()
    await expect(page.getByRole('status', { name: 'Version save status' }))
      .toHaveText('Saved version 3.')
    const third = await readStoredDataset(page, datasetId)
    const versionThree = third.versions.find((version) => version.id === third.dataset.currentVersionId)
    expect(third.dataset.version).toBe(3)
    expect(versionThree?.parentVersionId).toBe(after.dataset.currentVersionId)
    expect(versionThree?.operationLog.map((entry) => entry.type)).toEqual(['removeDuplicates'])
    expect(versionThree?.payloadText).toBe(saved?.payloadText)
    expect(third.sourceText).toBe(after.sourceText)

    await page.goto(at(`/projects/${projectId}`))
    await expect(page.getByText('3 version record(s)')).toBeVisible()
    await page.getByText('Version history').click()
    await expect(page.getByText('Version 3 · Current')).toBeVisible()
    await page.getByText('Provenance (1 operation)').click()
    await expect(page.getByText('removeDuplicates', { exact: true })).toBeVisible()
  })

  test('rolls back a version whose snapshot write exceeds the storage quota', async ({ page }) => {
    await openProjects(page)
    await page.getByLabel('Project name').fill('Quota-safe cleaning versions')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByRole('heading', { name: 'Quota-safe cleaning versions' })).toBeVisible()

    await page.getByRole('link', { name: 'Import file to project' }).click()
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles({
      name: 'quota-cleaning.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('id,name\n1, Ada \n2,Grace\n'),
    })
    await expect(page.getByText('Ada')).toBeVisible()
    await page.getByRole('button', { name: 'Continue to cleaning' }).click()
    await expect(page).toHaveURL(/\/clean\?projectId=.*&datasetId=.*&versionId=/)

    const cleanParams = new URL(page.url()).searchParams
    const datasetId = cleanParams.get('datasetId') ?? ''
    const parentVersionId = cleanParams.get('versionId') ?? ''
    expect(datasetId).not.toBe('')
    expect(parentVersionId).not.toBe('')

    await page.getByRole('button', { name: 'Add step' }).click()

    await page.evaluate(() => {
      const originalAdd = IDBObjectStore.prototype.add
      Object.defineProperty(window, '__originalDatasetVersionAdd', {
        configurable: true,
        value: originalAdd,
      })
      Object.defineProperty(IDBObjectStore.prototype, 'add', {
        configurable: true,
        value: function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['add']>) {
          if (this.name === 'datasetVersions') {
            throw new DOMException('Simulated quota exhaustion', 'QuotaExceededError')
          }
          return Reflect.apply(originalAdd, this, args)
        },
      })
    })

    await page.getByRole('button', { name: 'Save cleaned result as version' }).click()
    const alert = page.getByRole('alert')
    await expect(alert).toContainText('The cleaned result was not saved.')
    await expect(alert).toContainText('Browser storage is full')
    await expect(page.getByRole('status', { name: 'Version save status' })).toHaveText('')
    expect(new URL(page.url()).searchParams.get('versionId')).toBe(parentVersionId)

    const failed = await readStoredDataset(page, datasetId)
    expect(failed.versions).toHaveLength(1)
    expect(failed.dataset.currentVersionId).toBe(parentVersionId)
    expect(failed.dataset.version).toBe(1)
    expect(failed.sourceText).toBe('id,name\n1, Ada \n2,Grace\n')

    // The failed transaction left storage usable for a later explicit save.
    await page.evaluate(() => {
      const originalAdd = (window as unknown as {
        __originalDatasetVersionAdd: IDBObjectStore['add']
      }).__originalDatasetVersionAdd
      Object.defineProperty(IDBObjectStore.prototype, 'add', {
        configurable: true,
        value: originalAdd,
      })
    })
    await page.getByRole('button', { name: 'Save cleaned result as version' }).click()
    await expect(page.getByRole('status', { name: 'Version save status' }))
      .toHaveText('Saved version 2.')
    const retried = await readStoredDataset(page, datasetId)
    expect(retried.versions).toHaveLength(2)
    expect(retried.dataset.version).toBe(2)
  })

  test('reopens a verified snapshot version instead of silently loading original bytes', async ({ page }) => {
    await openProjects(page)
    await page.getByLabel('Project name').fill('Snapshot recovery')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByRole('heading', { name: 'Snapshot recovery' })).toBeVisible()
    const projectId = page.url().split('/projects/')[1] ?? ''

    await page.getByRole('link', { name: 'Import file to project' }).click()
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles({
      name: 'snapshot.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('name,age\\nAda,36\\n'),
    })
    await page.getByRole('button', { name: 'Continue to cleaning' }).click()
    await expect(page).toHaveURL(/\/clean\?projectId=.*&datasetId=.*&versionId=/)
    await page.goto(at(`/projects/${projectId}`))

    const snapshotSeed = await page.evaluate(async () => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('tabelform:projects')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const read = database.transaction(['datasets', 'sourceFiles', 'datasetVersions'], 'readonly')
      const datasetsRequest = read.objectStore('datasets').getAll()
      const sourcesRequest = read.objectStore('sourceFiles').getAll()
      const versionsRequest = read.objectStore('datasetVersions').getAll()
      const [datasets, sources, versions] = await Promise.all([
        new Promise<Record<string, unknown>[]>((resolve, reject) => {
          datasetsRequest.onsuccess = () => resolve(datasetsRequest.result as Record<string, unknown>[])
          datasetsRequest.onerror = () => reject(datasetsRequest.error)
        }),
        new Promise<Record<string, unknown>[]>((resolve, reject) => {
          sourcesRequest.onsuccess = () => resolve(sourcesRequest.result as Record<string, unknown>[])
          sourcesRequest.onerror = () => reject(sourcesRequest.error)
        }),
        new Promise<Record<string, unknown>[]>((resolve, reject) => {
          versionsRequest.onsuccess = () => resolve(versionsRequest.result as Record<string, unknown>[])
          versionsRequest.onerror = () => reject(versionsRequest.error)
        }),
      ])
      const dataset = datasets[0]
      const original = versions[0]
      const source = sources[0]
      if (dataset === undefined || original === undefined || source === undefined) {
        throw new Error('The initial project dataset, source file and version must exist.')
      }
      const payload = new Blob(['name,age\\nAda,36\\nBea,42\\n'], { type: 'text/csv' })
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await payload.arrayBuffer()))
      const hash = `sha256:${Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
      const version = {
        ...original,
        id: 'snapshot-version-2',
        version: 2,
        parentVersionId: original.id,
        storageKind: 'snapshot',
        contentHash: hash,
        payload,
        rowCount: 2,
        columnCount: 2,
        operationLog: [
          { type: 'test-transform', parametersJson: JSON.stringify({ delimiter: ',' }), softwareVersion: 'test-fixture', schemaVersion: 1 },
          { type: 'normalize-headers', parametersJson: JSON.stringify({ case: 'lower' }), softwareVersion: 'test-fixture', schemaVersion: 1 },
        ],
        restoredFromVersionId: null,
        createdAt: new Date().toISOString(),
      }
      const write = database.transaction(['datasets', 'datasetVersions'], 'readwrite')
      write.objectStore('datasetVersions').add(version)
      write.objectStore('datasets').put({ ...dataset, version: 2, currentVersionId: version.id })
      await new Promise<void>((resolve, reject) => {
        write.oncomplete = () => resolve()
        write.onerror = () => reject(write.error)
        write.onabort = () => reject(write.error)
      })
      const originalText = await (source.bytes as Blob).text()
      const corruptSource = database.transaction(['sourceFiles'], 'readwrite')
      const sourceStore = corruptSource.objectStore('sourceFiles')
      const sourceRequest = sourceStore.getAll()
      sourceRequest.onsuccess = () => {
        const originalSource = sourceRequest.result[0] as Record<string, unknown>
        sourceStore.put({ ...originalSource, bytes: new Blob(['corrupt original source'], { type: 'text/csv' }) })
      }
      await new Promise<void>((resolve, reject) => {
        corruptSource.oncomplete = () => resolve()
        corruptSource.onerror = () => reject(corruptSource.error)
        corruptSource.onabort = () => reject(corruptSource.error)
      })
      database.close()
      return {
        originalText,
        operationTypes: (version.operationLog as Array<{ type: string }>).map((entry) => entry.type),
      }
    })
    expect(snapshotSeed.originalText).toBe('name,age\\nAda,36\\n')
    expect(snapshotSeed.operationTypes).toEqual(['test-transform', 'normalize-headers'])

    const rollback = await page.evaluate(async () => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('tabelform:projects')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const transaction = database.transaction(['datasets', 'datasetVersions'], 'readwrite')
      const datasetStore = transaction.objectStore('datasets')
      const versionStore = transaction.objectStore('datasetVersions')
      await new Promise<void>((resolve) => {
        let dataset: Record<string, unknown> | null = null
        let current: Record<string, unknown> | null = null
        let ready = 0
        transaction.onabort = () => resolve()
        const maybeAbort = () => {
          ready += 1
          if (ready !== 2 || dataset === null || current === null) return
          datasetStore.put({ ...dataset, version: 3, currentVersionId: 'aborted-version-3' })
          versionStore.add({ ...current, id: 'aborted-version-3', version: 3, parentVersionId: current.id })
          transaction.abort()
        }
        const datasetRequest = datasetStore.getAll()
        const versionRequest = versionStore.get('snapshot-version-2')
        datasetRequest.onsuccess = () => {
          dataset = datasetRequest.result[0] as Record<string, unknown>
          maybeAbort()
        }
        versionRequest.onsuccess = () => {
          current = versionRequest.result as Record<string, unknown>
          maybeAbort()
        }
      })
      const read = database.transaction(['datasets', 'datasetVersions'], 'readonly')
      const datasetRequest = read.objectStore('datasets').getAll()
      const versionsRequest = read.objectStore('datasetVersions').getAll()
      const [savedDatasets, versions] = await Promise.all([
        new Promise<Record<string, unknown>[]>((resolve, reject) => {
          datasetRequest.onsuccess = () => resolve(datasetRequest.result as Record<string, unknown>[])
          datasetRequest.onerror = () => reject(datasetRequest.error)
        }),
        new Promise<unknown[]>((resolve, reject) => {
          versionsRequest.onsuccess = () => resolve(versionsRequest.result)
          versionsRequest.onerror = () => reject(versionsRequest.error)
        }),
      ])
      database.close()
      return { currentVersion: savedDatasets[0]?.version, versionCount: versions.length }
    })
    expect(rollback).toEqual({ currentVersion: 2, versionCount: 2 })

    await page.reload()
    await expect(page.getByText('2 version record(s)')).toBeVisible()
    await page.getByText('Version history').click()
    await page.getByText('Compare metadata with current').click()
    await expect(page.getByText('Content: Different')).toBeVisible()
    await page.getByText('Provenance (2 operations)').click()
    await expect(page.getByText('Source file: snapshot.csv')).toHaveCount(2)
    await expect(page.getByText('test-transform', { exact: true })).toBeVisible()
    await expect(page.getByText('normalize-headers', { exact: true })).toBeVisible()
    await expect(page.getByText('Software test-fixture · schema 1')).toHaveCount(2)
    await page.getByRole('button', { name: 'Open saved dataset' }).click()
    await expect(page).toHaveURL(/\/import\?projectId=.*&reopenedDataset=/)
    await expect(page.getByText('Bea')).toBeVisible()
    await page.getByRole('button', { name: 'Continue to cleaning' }).click()
    await expect(page).toHaveURL(/\/clean\?projectId=.*&datasetId=.*&versionId=/)
    await page.goto(at(`/projects/${projectId}`))
    await expect(page.getByText('1 saved')).toBeVisible()
  })

  test('lazily migrates Batch 2 source records and warns when old import settings are unavailable', async ({ page }) => {
    await openProjects(page)
    await page.getByLabel('Project name').fill('Legacy source migration')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByRole('heading', { name: 'Legacy source migration' })).toBeVisible()
    const projectId = page.url().split('/projects/')[1] ?? ''

    await page.getByRole('link', { name: 'Import file to project' }).click()
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles({
      name: 'legacy.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('name,age\\nAda,36\\n'),
    })
    await page.getByRole('button', { name: 'Continue to cleaning' }).click()
    await expect(page).toHaveURL(/\/clean\?projectId=.*&datasetId=.*&versionId=/)
    await page.goto(at(`/projects/${projectId}`))

    await page.evaluate(async () => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('tabelform:projects')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const transaction = database.transaction(['datasets', 'sourceFiles', 'datasetVersions'], 'readwrite')
      const datasetStore = transaction.objectStore('datasets')
      const sourceStore = transaction.objectStore('sourceFiles')
      const versionStore = transaction.objectStore('datasetVersions')
      const dataset = await new Promise<Record<string, unknown>>((resolve, reject) => {
        const request = datasetStore.getAll()
        request.onsuccess = () => resolve(request.result[0])
        request.onerror = () => reject(request.error)
      })
      const source = await new Promise<Record<string, unknown>>((resolve, reject) => {
        const request = sourceStore.getAll()
        request.onsuccess = () => resolve(request.result[0])
        request.onerror = () => reject(request.error)
      })
      const versions = await new Promise<Array<{ id: string }>>((resolve, reject) => {
        const request = versionStore.getAll()
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      for (const version of versions) versionStore.delete(version.id)
      delete dataset.currentVersionId
      datasetStore.put(dataset)
      delete source.detectedFormat
      delete source.hashAlgorithm
      delete source.contentHash
      // Simulate a legacy record whose Blob was truncated or whose size metadata is corrupt.
      source.sizeBytes = Number(source.sizeBytes) + 1
      sourceStore.put(source)
      await new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve()
        transaction.onerror = () => reject(transaction.error)
        transaction.onabort = () => reject(transaction.error)
      })
      database.close()
    })

    await page.reload()
    await expect(page.getByRole('alert')).toContainText('legacy source file size does not match its stored metadata')

    // Restore the authentic recorded size and verify that safe migration still succeeds.
    await page.evaluate(async () => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('tabelform:projects')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const transaction = database.transaction('sourceFiles', 'readwrite')
      const store = transaction.objectStore('sourceFiles')
      const records = await new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
        const request = store.getAll()
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const source = records[0]
      if (source === undefined || !(source.bytes instanceof Blob)) throw new Error('Legacy source fixture is missing.')
      source.sizeBytes = source.bytes.size
      store.put(source)
      await new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve()
        transaction.onerror = () => reject(transaction.error)
        transaction.onabort = () => reject(transaction.error)
      })
      database.close()
    })
    await page.reload()
    await expect(page.getByText('1 version record(s)')).toBeVisible()
    await page.getByText('Version history').click()
    await expect(page.getByText('Legacy row count unknown')).toBeVisible()
    page.once('dialog', (dialog) => dialog.accept())
    await page.getByRole('button', { name: 'Open saved dataset' }).click()
    await expect(page).toHaveURL(/\/import\?projectId=.*&reopenedDataset=.*legacySettings=1/)
    await expect(page.getByText('This dataset predates saved import settings.')).toBeVisible()
    await expect(page.getByText('Ada')).toBeVisible()
  })

  test('exports and restores a project backup as a separate isolated project', async ({ page }) => {
    await openProjects(page)
    await page.getByLabel('Project name').fill('Backup recovery')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByRole('heading', { name: 'Backup recovery' })).toBeVisible()
    const originalProjectId = page.url().split('/projects/')[1] ?? ''

    await page.getByRole('link', { name: 'Import file to project' }).click()
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles({
      name: 'backup.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('name,score\\nAda,99\\n'),
    })
    await page.getByRole('button', { name: 'Continue to cleaning' }).click()
    await expect(page).toHaveURL(/\/clean\?projectId=.*&datasetId=.*&versionId=/)
    await page.goto(at(`/projects/${originalProjectId}`))

    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Export project backup' }).click()
    const download = await downloadPromise
    expect(download.suggestedFilename()).toBe('backup-recovery.tfbackup')
    const backupPath = await download.path()
    expect(backupPath).not.toBeNull()

    page.once('dialog', (dialog) => dialog.accept())
    await page.locator('input[type="file"]').setInputFiles(backupPath as string)
    await expect(page.getByRole('heading', { name: 'Copy of Backup recovery' })).toBeVisible()
    const restoredProjectId = page.url().split('/projects/')[1] ?? ''
    expect(restoredProjectId).not.toBe(originalProjectId)
    await expect(page.getByText('backup.csv', { exact: true })).toBeVisible()
    await expect(page.getByText('1 version record(s)')).toBeVisible()

    page.once('dialog', (dialog) => dialog.accept())
    await page.getByRole('button', { name: 'Open saved dataset' }).click()
    await expect(page).toHaveURL(/\/import\?projectId=.*&reopenedDataset=/)
    await expect(page.getByText('Ada')).toBeVisible()

    await page.goto(at('/projects'))
    await expect(page.getByRole('link', { name: 'Backup recovery', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Copy of Backup recovery' })).toBeVisible()
  })

  test('keeps duplicate source imports as distinct records with matching content hashes', async ({ page }) => {
    await openProjects(page)
    await page.getByLabel('Project name').fill('Duplicate source identity')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByRole('heading', { name: 'Duplicate source identity' })).toBeVisible()
    const projectId = page.url().split('/projects/')[1] ?? ''
    const file = {
      name: 'same.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('name,age\\nAda,36\\n'),
    }
    await page.getByRole('link', { name: 'Import file to project' }).click()
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles(file)
    await page.getByRole('button', { name: 'Continue to cleaning' }).click()
    await expect(page).toHaveURL(/\/clean\?projectId=.*&datasetId=.*&versionId=/)
    await page.goto(at(`/projects/${projectId}`))
    await expect(page.getByRole('link', { name: 'Import file to project' })).toBeVisible()
    await page.getByRole('link', { name: 'Import file to project' }).click()
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles({ ...file, name: 'same-copy.csv' })
    await page.getByRole('button', { name: 'Continue to cleaning' }).click()
    await expect(page).toHaveURL(/\/clean\?projectId=.*&datasetId=.*&versionId=/)

    const sources = await page.evaluate(async () => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('tabelform:projects')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const values = await new Promise<Array<{ id: string; contentHash?: string; hashAlgorithm?: string }>>((resolve, reject) => {
        const request = database.transaction('sourceFiles', 'readonly').objectStore('sourceFiles').getAll()
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      database.close()
      return values
    })
    expect(sources).toHaveLength(2)
    expect(sources[0]?.id).not.toBe(sources[1]?.id)
    expect(sources[0]?.contentHash).toBe(sources[1]?.contentHash)
    expect(sources.every((source) => source.hashAlgorithm === 'SHA-256')).toBe(true)
  })

  test('aborts a failed project backup restore without leaving partial records', async ({ page }) => {
    await openProjects(page)
    await page.getByLabel('Project name').fill('Atomic backup')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByRole('heading', { name: 'Atomic backup' })).toBeVisible()
    const originalProjectId = page.url().split('/projects/')[1] ?? ''
    await page.getByRole('link', { name: 'Import file to project' }).click()
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles({
      name: 'atomic.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('name,age\\nAda,36\\n'),
    })
    await page.getByRole('button', { name: 'Continue to cleaning' }).click()
    await expect(page).toHaveURL(/\/clean\?projectId=.*&datasetId=.*&versionId=/)
    await page.goto(at(`/projects/${originalProjectId}`))
    await expect(page.getByRole('button', { name: 'Export project backup' })).toBeVisible()
    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Export project backup' }).click()
    const download = await downloadPromise
    const backupPath = await download.path()
    expect(backupPath).not.toBeNull()

    await page.evaluate(() => {
      const originalAdd = IDBObjectStore.prototype.add
      Object.defineProperty(window, '__originalProjectStoreAdd', { configurable: true, value: originalAdd })
      Object.defineProperty(IDBObjectStore.prototype, 'add', {
        configurable: true,
        value: function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['add']>) {
          if (this.name === 'activity') throw new DOMException('Injected late restore write failure', 'QuotaExceededError')
          return Reflect.apply(originalAdd, this, args)
        },
      })
    })
    page.once('dialog', (dialog) => dialog.accept())
    await page.locator('input[type="file"]').setInputFiles(backupPath as string)
    await expect(page.getByText('Browser storage is full')).toBeVisible()
    await expect(page.getByText(/permanently delete an unused project/i)).toBeVisible()
    await page.evaluate(() => {
      const originalAdd = (window as unknown as { __originalProjectStoreAdd: IDBObjectStore['add'] }).__originalProjectStoreAdd
      Object.defineProperty(IDBObjectStore.prototype, 'add', { configurable: true, value: originalAdd })
    })
    await page.goto(at('/projects'))
    await expect(page.getByRole('link', { name: 'Atomic backup', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Copy of Atomic backup', exact: true })).toHaveCount(0)
  })

  test('stale project tabs require refresh after another tab upgrades the database', async ({ page }) => {
    await openProjects(page)
    await page.getByLabel('Project name').fill('Version change project')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByRole('heading', { name: 'Version change project' })).toBeVisible()
    await page.getByRole('link', { name: 'All projects' }).click()

    await page.evaluate(async () => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('tabelform:projects', 5)
        request.onupgradeneeded = () => { /* schema upgrade is simulated without changing stores */ }
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      database.close()
    })

    await page.getByRole('button', { name: 'Rename' }).click()
    await page.getByLabel('New project name').fill('Stale tab rename')
    await page.getByRole('button', { name: 'Save name' }).click()
    await expect(page.getByRole('alert')).toContainText(
      'Project storage was upgraded in another Tabelform tab. Refresh this page before continuing.',
    )
  })

  test('saves and replays a project recipe into a new persistent dataset', async ({ page }) => {
    await openProjects(page)
    await page.getByLabel('Project name').fill('Recipe workspace')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByRole('heading', { name: 'Recipe workspace' })).toBeVisible()
    const projectId = page.url().split('/projects/')[1] ?? ''

    await page.getByRole('link', { name: 'Import file to project' }).click()
    await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles({
      name: 'recipe-source.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('id,name\n1, Ada \n2,Grace\n'),
    })
    await page.getByRole('button', { name: 'Continue to cleaning' }).click()
    await expect(page).toHaveURL(/\/clean\?projectId=.*&datasetId=.*&versionId=/)

    await page.selectOption('#operation', 'trim')
    await page.getByRole('button', { name: 'Preview effect' }).click()
    await expect(page.getByRole('heading', { name: 'Preview: Trim whitespace (all columns)' })).toBeVisible()
    await page.getByRole('button', { name: 'Add step' }).click()
    await page.getByRole('button', { name: 'Save steps as a recipe' }).click()
    await page.getByLabel('Recipe name').fill('Project trim')
    await page.getByRole('button', { name: 'Save recipe' }).click()
    await expect(page.getByRole('status', { name: 'Recipe save status' })).toContainText('Recipe saved to this project.')
    await page.getByRole('link', { name: 'View project' }).click()

    await expect(page.getByRole('heading', { name: 'Project recipes' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Project trim' })).toBeVisible()
    const originalRecipeId = await page.evaluate(async (id) => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('tabelform:projects')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const transaction = database.transaction('projectRecipes', 'readonly')
      const records = await new Promise<Array<{ id: string; projectId: string }>>((resolve, reject) => {
        const request = transaction.objectStore('projectRecipes').getAll()
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      database.close()
      return records.find((record) => record.projectId === id)?.id ?? null
    }, projectId)
    expect(originalRecipeId).not.toBeNull()

    const backupDownload = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Export project backup' }).click()
    const backupFile = await backupDownload
    const backupPath = await backupFile.path()
    expect(backupPath).not.toBeNull()
    page.once('dialog', (dialog) => dialog.accept())
    await page.locator('input[type="file"]').setInputFiles(backupPath as string)
    await expect(page.getByRole('heading', { name: 'Copy of Recipe workspace' })).toBeVisible()
    const copiedProjectId = page.url().split('/projects/')[1] ?? ''
    await expect(page.getByRole('heading', { name: 'Project trim' })).toBeVisible()
    const copiedRecipeId = await page.evaluate(async (id) => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('tabelform:projects')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const transaction = database.transaction('projectRecipes', 'readonly')
      const records = await new Promise<Array<{ id: string; projectId: string }>>((resolve, reject) => {
        const request = transaction.objectStore('projectRecipes').getAll()
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      database.close()
      return records.find((record) => record.projectId === id)?.id ?? null
    }, copiedProjectId)
    expect(copiedRecipeId).not.toBeNull()
    expect(copiedRecipeId).not.toBe(originalRecipeId)

    await page.goto(at(`/projects/${projectId}`))
    await expect(page.getByRole('heading', { name: 'Project trim' })).toBeVisible()
    await page.getByRole('link', { name: 'Replay recipe' }).click()
    await page.getByLabel('Choose a CSV file').setInputFiles({
      name: 'recipe-target.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('id,name\n3, Grace Hopper \n4,Ada Lovelace\n'),
    })
    await expect(page.getByRole('heading', { name: 'Replay result' })).toBeVisible()
    await page.getByRole('button', { name: 'Apply to my workspace' }).click()
    await expect(page).toHaveURL(/\/clean\?projectId=.*&datasetId=.*&versionId=/)
    await expect(page.getByRole('heading', { name: 'Cleaning workspace' })).toBeVisible()
    await expect(page.getByText('recipe-target.csv', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Save cleaned result as version' })).toBeEnabled()
    await page.getByRole('button', { name: 'Save cleaned result as version' }).click()
    await expect(page.getByRole('status', { name: 'Version save status' })).toHaveText('Saved version 2.')

    const storedRecipes = await page.evaluate(async (id) => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('tabelform:projects')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const transaction = database.transaction('projectRecipes', 'readonly')
      const records = await new Promise<Array<{ projectId: string; recipe: { name: string } }>>((resolve, reject) => {
        const request = transaction.objectStore('projectRecipes').getAll()
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      database.close()
      return records.filter((record) => record.projectId === id)
    }, projectId)
    expect(storedRecipes).toEqual([
      expect.objectContaining({ projectId, recipe: expect.objectContaining({ name: 'Project trim' }) }),
    ])
  })

  test('archiving from the overview refreshes activity and disables imports', async ({ page }) => {
    await openProjects(page)
    await page.getByLabel('Project name').fill('Archive from overview')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByRole('heading', { name: 'Archive from overview' })).toBeVisible()
    await page.getByRole('button', { name: 'Archive project' }).click()

    await expect(page.getByText('This project is archived.')).toBeVisible()
    await expect(page.getByText('Project archived')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Import file to project' })).toHaveCount(0)
  })
})
