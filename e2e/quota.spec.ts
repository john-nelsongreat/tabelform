import { expect, test, type Page } from '@playwright/test'
import { at } from '../mount-path'

const QUOTA_BYTES = 4 * 1024 * 1024

async function openProjects(page: Page) {
  await page.goto(at('/projects'))
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible()
}

test.describe('quota exhaustion', () => {
  test('blocks writes with a real browser quota error, rolls back, and recovers', async ({
    page,
    browserName,
  }) => {
    test.skip(
      browserName !== 'chromium',
      'CDP Storage.overrideQuotaForOrigin is a Chromium-only test control.',
    )

    const baseURL = test.info().project.use.baseURL
    if (typeof baseURL !== 'string') throw new Error('Expected a configured baseURL.')
    const origin = new URL(baseURL).origin

    // Install the quota before the app first uses storage. Chromium applies an
    // override to storage keys created afterwards; lowering it on an already-used
    // origin reports overrideActive but is not enforced by IndexedDB.
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: QUOTA_BYTES })
    const readUsage = () => cdp.send('Storage.getUsageAndQuota', { origin })

    await openProjects(page)
    expect((await readUsage()).overrideActive).toBe(true)

    await page.getByLabel('Project name').fill('Quota project')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByRole('heading', { name: 'Quota project' })).toBeVisible()

    // Return to the project list, where the create form lives.
    await page.getByRole('link', { name: '← All projects' }).click()
    await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible()

    // Exhaust the remaining origin quota with real IndexedDB writes in a
    // separate database. Chunk sizes shrink so the final successful write leaves
    // less free space than the project transaction needs.
    const fill = await page.evaluate(async () => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('quota-fill', 1)
        request.onupgradeneeded = () => request.result.createObjectStore('blobs', { keyPath: 'id' })
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const chunks = [256, 64, 16, 4, 1, 0.25].map((kb) => Math.floor(kb * 1024))
      let bytesWritten = 0
      let records = 0
      let outcome: { induced: boolean; errorName: string; errorMessage: string; chunk: number } | null = null
      try {
        for (const chunk of chunks) {
          for (let attempt = 0; attempt < 256; attempt += 1) {
            try {
              const transaction = database.transaction('blobs', 'readwrite')
              transaction.objectStore('blobs').add({
                id: `fill-${records}`,
                bytes: new Blob([new ArrayBuffer(chunk)]),
              })
              await new Promise<void>((resolve, reject) => {
                transaction.oncomplete = () => resolve()
                transaction.onabort = () => reject(transaction.error ?? new Error('aborted'))
                transaction.onerror = () => reject(transaction.error ?? new Error('failed'))
              })
              bytesWritten += chunk
              records += 1
            } catch (cause) {
              const error = cause as DOMException
              outcome = {
                induced: error.name === 'QuotaExceededError',
                errorName: error.name,
                errorMessage: error.message,
                chunk,
              }
              break
            }
          }
        }
      } finally {
        database.close()
      }
      return { bytesWritten, records, outcome }
    })

    console.log(
      `QUOTA OUTCOME: ${JSON.stringify({ quotaBytes: QUOTA_BYTES, ...fill })}`,
    )
    expect(fill.outcome?.induced).toBe(true)
    expect((await readUsage()).usage).toBeGreaterThanOrEqual(QUOTA_BYTES - 256)

    // Attempt to create a second project; the write must exceed the enforced quota.
    await page.getByLabel('Project name').fill('Quota blocked project')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(
      page.getByRole('alert').filter({ hasText: /Browser storage is full/ }),
    ).toBeVisible()

    // The failed transaction must not leave a partial project or activity record.
    const persisted = await page.evaluate(async () => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('tabelform:projects')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const transaction = database.transaction(['projects', 'activity'], 'readonly')
      const projects = await new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
        const request = transaction.objectStore('projects').getAll()
        request.onsuccess = () => resolve(request.result as Array<Record<string, unknown>>)
        request.onerror = () => reject(request.error)
      })
      const activity = await new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
        const request = transaction.objectStore('activity').getAll()
        request.onsuccess = () => resolve(request.result as Array<Record<string, unknown>>)
        request.onerror = () => reject(request.error)
      })
      await new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve()
        transaction.onabort = () => reject(transaction.error ?? new Error('read aborted'))
        transaction.onerror = () => reject(transaction.error ?? new Error('read failed'))
      })
      database.close()
      return {
        projectNames: projects.map((project) => project.name),
        createdActivityCount: activity.filter((entry) => entry.kind === 'project-created').length,
      }
    })
    expect(persisted.projectNames).toEqual(['Quota project'])
    expect(persisted.createdActivityCount).toBe(1)

    // The pre-existing project is still readable and intact.
    await page.getByRole('link', { name: 'Quota project' }).click()
    await expect(page.getByRole('heading', { name: 'Quota project' })).toBeVisible()

    // Recovery: free the project storage through the UI, restore the browser's
    // normal quota (as freeing disk space would), then create again successfully.
    await page.getByRole('link', { name: '← All projects' }).click()
    page.once('dialog', (dialog) => dialog.accept())
    await page.getByRole('button', { name: 'Delete' }).click()
    await expect(page.getByText('No projects yet.')).toBeVisible()

    await cdp.send('Storage.overrideQuotaForOrigin', { origin })
    expect((await readUsage()).overrideActive).toBe(false)
    await page.getByLabel('Project name').fill('Recovery project')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByRole('heading', { name: 'Recovery project' })).toBeVisible()

    await cdp.detach()
  })
})
