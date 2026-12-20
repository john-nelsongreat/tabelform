import { writeFile, rm } from 'node:fs/promises'
import { chromium, expect, test } from '@playwright/test'
import { at } from '../mount-path'

interface WriteState {
  sourceQueued: boolean
  committed: boolean
}

const delay = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds))

test.describe('interrupted-write recovery', () => {
  test('a browser process kill during an import leaves no partial records and the app recovers', async ({
    browserName,
  }, testInfo) => {
    test.skip(browserName !== 'chromium', 'Browser-level CDP process control is Chromium-only.')
    test.setTimeout(240_000)

    const baseURL = test.info().project.use.baseURL
    if (typeof baseURL !== 'string') throw new Error('Expected a configured baseURL.')
    const profile = testInfo.outputPath('crash-profile')
    const projectName = 'Crash recovery project'
    const viewport = { width: 1280, height: 900 }

    const observeWrites = async (context: Awaited<ReturnType<typeof chromium.launchPersistentContext>>) => {
      await context.addInitScript(() => {
        const holder = window as Window & { __tabelformWriteState?: WriteState }
        const state: WriteState = { sourceQueued: false, committed: false }
        holder.__tabelformWriteState = state

        const originalAdd = IDBObjectStore.prototype.add
        let blockerQueued = false
        IDBObjectStore.prototype.add = function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
          const record = typeof value === 'object' && value !== null ? value as { fileName?: unknown; bytes?: unknown } : null
          if (
            this.name === 'sourceFiles'
            && !blockerQueued
            && record?.fileName === 'interrupted.csv'
          ) {
            blockerQueued = true
            // Queue a large Blob write in the same real transaction before the
            // app's source record. Without it, the app's write can finish before
            // the kill signal reaches the browser, turning this into a
            // post-commit kill rather than an interrupted write.
            originalAdd.call(this, {
              id: 'interrupted-write-blocker',
              bytes: new Blob([new Uint8Array(96 * 1024 * 1024)]),
            })
          }
          if (this.name === 'sourceFiles' && record !== null && 'bytes' in record) {
            const bytes = record.bytes
            if (bytes instanceof Blob && bytes.size > 1024 * 1024) state.sourceQueued = true
          }
          return key === undefined ? originalAdd.call(this, value) : originalAdd.call(this, value, key)
        }

        const originalTransaction = IDBDatabase.prototype.transaction
        IDBDatabase.prototype.transaction = function (this: IDBDatabase, ...args: Parameters<IDBDatabase['transaction']>) {
          const transaction = originalTransaction.apply(this, args)
          const stores = Array.isArray(args[0]) ? args[0] : [args[0]]
          if (args[1] === 'readwrite' && stores.includes('sourceFiles')) {
            transaction.addEventListener('complete', () => { state.committed = true }, { once: true })
          }
          return transaction
        } as IDBDatabase['transaction']
      })
    }

    let context = await chromium.launchPersistentContext(profile, {
      headless: true,
      viewport,
      baseURL,
    })
    try {
      await observeWrites(context)
      const page = context.pages()[0] ?? await context.newPage()
      await page.goto(at('/projects'))
      await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible()

      await page.getByLabel('Project name').fill(projectName)
      await page.getByRole('button', { name: 'Create project' }).click()
      await expect(page.getByRole('heading', { name: projectName })).toBeVisible()
      const projectId = page.url().split('/projects/')[1] ?? ''
      expect(projectId).not.toBe('')

      await page.getByRole('link', { name: 'Import file to project' }).click()
      // A single quoted 2 MiB cell crosses the sourceQueued observation threshold
      // without making CSV parsing dominate this transaction-atomicity test. The
      // init script queues a 96 MiB blocker in the same transaction so the process
      // kill is still forced to occur before that transaction can commit.
      const csvPath = testInfo.outputPath('interrupted.csv')
      const cell = 'x'.repeat(2 * 1024 * 1024)
      await writeFile(csvPath, `value\n"${cell}"\n`, 'utf8')
      await page.getByLabel('Choose a CSV or Excel workbook').setInputFiles(csvPath)
      await expect(page.getByRole('heading', { name: 'Table preview' })).toBeVisible({ timeout: 60_000 })
      await expect(page.getByRole('button', { name: 'Continue to cleaning' })).toBeEnabled()
      console.log('[interrupted-write] preview-ready')

      // The click intentionally starts a navigation that cannot finish until the
      // IndexedDB transaction commits. Do not await Playwright's navigation wait:
      // observe the queued write concurrently, then kill the browser before commit.
      void page
        .getByRole('button', { name: 'Continue to cleaning' })
        .click()
        .catch(() => undefined)
      await page.waitForFunction(
        () => (window as Window & { __tabelformWriteState?: WriteState }).__tabelformWriteState?.sourceQueued === true,
        undefined,
        { polling: 'raf', timeout: 30_000 },
      )
      const state = await page.evaluate(
        () => (window as Window & { __tabelformWriteState?: WriteState }).__tabelformWriteState,
      )
      expect(state?.committed).toBe(false)
      console.log('[interrupted-write] source-write-queued-before-commit')

      // Terminate the browser process outright, mid-transaction. This is not a
      // reload or a graceful close: the process is killed with the write queued.
      const browser = context.browser()
      if (browser === null) throw new Error('Expected a browser for the persistent context.')
      const browserSession = await browser.newBrowserCDPSession()
      const processInfo = await browserSession.send('SystemInfo.getProcessInfo')
      const browserPid = processInfo.processInfo.find((entry) => entry.type === 'browser')?.id
      if (browserPid === undefined) throw new Error('Could not identify the browser process.')
      process.kill(browserPid)
      console.log('[interrupted-write] browser-process-killed')

      for (let attempt = 0; attempt < 100 && browser.isConnected(); attempt += 1) {
        await delay(100)
      }
      expect(browser.isConnected()).toBe(false)
      console.log('[interrupted-write] browser-disconnected')
      await delay(2_000)

      // Reopen the same on-disk profile in a new browser process.
      context = await chromium.launchPersistentContext(profile, {
        headless: true,
        viewport,
        baseURL,
      })
      const recovered = context.pages()[0] ?? await context.newPage()
      console.log('[interrupted-write] profile-reopened')
      await recovered.goto(at(`/projects/${projectId}`))
      await expect(recovered.getByRole('heading', { name: projectName })).toBeVisible()
      await expect(recovered.getByText('No datasets in this project yet.')).toBeVisible()
      await expect(recovered.getByText('Source file added to project')).toHaveCount(0)
      await expect(recovered.getByText('Dataset added to project')).toHaveCount(0)

      const counts = await recovered.evaluate(async (id) => {
        const database = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open('tabelform:projects')
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })
        const transaction = database.transaction(
          ['projects', 'sourceFiles', 'datasets', 'datasetVersions', 'activity'],
          'readonly',
        )
        const count = (store: string) => new Promise<number>((resolve, reject) => {
          const request = transaction.objectStore(store).count()
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })
        const project = await new Promise<Record<string, unknown>>((resolve, reject) => {
          const request = transaction.objectStore('projects').get(id)
          request.onsuccess = () => resolve(request.result as Record<string, unknown>)
          request.onerror = () => reject(request.error)
        })
        const result = {
          projects: await count('projects'),
          sourceFiles: await count('sourceFiles'),
          datasets: await count('datasets'),
          datasetVersions: await count('datasetVersions'),
          activity: await count('activity'),
          projectSourceFileIds: project.sourceFileIds,
          projectDatasetIds: project.datasetIds,
        }
        database.close()
        return result
      }, projectId)
      console.log('[interrupted-write] recovered-record-counts', counts)
      expect(counts).toEqual({
        projects: 1,
        sourceFiles: 0,
        datasets: 0,
        datasetVersions: 0,
        activity: 1,
        projectSourceFileIds: [],
        projectDatasetIds: [],
      })

      // The recovered storage must accept new writes through the same unified
      // project-import entry used before the crash.
      console.log('[interrupted-write] empty-state-verified')
      await recovered.getByRole('link', { name: 'Import file to project' }).click()
      await recovered.getByLabel('Choose a CSV or Excel workbook').setInputFiles({
        name: 'after-crash.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('name,age\nAda,36\n'),
      })
      console.log('[interrupted-write] recovery-file-selected')
      await recovered.getByRole('button', { name: 'Continue to cleaning' }).click()
      await expect(recovered).toHaveURL(/\/clean\?projectId=.*&datasetId=.*&versionId=/)
      await recovered.goto(at(`/projects/${projectId}`))
      await expect(recovered.getByText('after-crash.csv', { exact: true })).toBeVisible()
      await expect(recovered.getByText('1 saved')).toBeVisible()
      console.log('[interrupted-write] recovery-write-complete')
    } finally {
      await context.close().catch(() => undefined)
      await rm(profile, { recursive: true, force: true }).catch(() => undefined)
    }
  })
})
