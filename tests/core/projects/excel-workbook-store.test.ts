import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'

import {
  createProjectExcelPersistence,
  PROJECT_EXCEL_WORKBOOKS_STORE,
} from '../../../src/core/projects/excel-workbook-store'
import {
  createProjectRepository,
  PROJECT_DATABASE_NAME,
} from '../../../src/core/projects/repository'
import { parseProjectBackup } from '../../../src/core/projects/backup'

const TIMESTAMP = '2026-12-14T09:00:00.000Z'

function workbookFixture() {
  const workbookId = 'workbook-1'
  const worksheets = [
    {
      id: 'sheet-1',
      workbookId,
      name: 'Sales',
      index: 0,
      visibility: 'visible' as const,
      partPath: 'xl/worksheets/sheet1.xml',
      dimension: null,
      mergedRanges: [],
      tableNames: [],
      drawingPartPaths: [],
      rowCount: 12,
      columnCount: 3,
    },
    {
      id: 'sheet-2',
      workbookId,
      name: 'Hidden',
      index: 1,
      visibility: 'hidden' as const,
      partPath: 'xl/worksheets/sheet2.xml',
      dimension: null,
      mergedRanges: [],
      tableNames: [],
      drawingPartPaths: [],
      rowCount: 4,
      columnCount: 2,
    },
  ]
  return {
    workbook: {
      schemaVersion: 1 as const,
      id: workbookId,
      fileName: 'sales.xlsx',
      format: 'xlsx' as const,
      dateSystem: null,
      calculationMode: null,
      sheetIds: ['sheet-1', 'sheet-2'],
      definedNames: [],
      packageParts: [],
      fidelity: [],
    },
    worksheets,
  }
}

async function readStore(factory: IDBFactory, storeName: string): Promise<unknown[]> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(PROJECT_DATABASE_NAME)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  try {
    return await new Promise<unknown[]>((resolve, reject) => {
      const transaction = database.transaction(storeName, 'readonly')
      const request = transaction.objectStore(storeName).getAll()
      request.onsuccess = () => resolve(request.result as unknown[])
      request.onerror = () => reject(request.error)
    })
  } finally {
    database.close()
  }
}

describe('project Excel workbook persistence', () => {
  it('stores one immutable source Blob and one independent dataset/version per selected worksheet', async () => {
    const factory = new IDBFactory()
    const repository = createProjectRepository(factory, { now: () => new Date(TIMESTAMP) })
    const project = await repository.createProject({ name: 'Excel project' })
    const persistence = createProjectExcelPersistence(factory, {
      now: () => new Date(TIMESTAMP),
      id: (() => { let index = 0; return () => `generated-${++index}` })(),
    })
    const { workbook, worksheets } = workbookFixture()
    const bytes = new Blob(['original xlsx bytes'], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })

    const saved = await persistence.save({
      projectId: project.id,
      bytes,
      fileName: 'sales.xlsx',
      workbook,
      worksheets,
      selectedWorksheetIds: ['sheet-1', 'sheet-2'],
      worksheetHeaderRows: [
        { worksheetId: 'sheet-1', headerRowIndex: 1 },
        { worksheetId: 'sheet-2', headerRowIndex: 3 },
      ],
    })

    expect(saved.sourceFile.bytes).toBe(bytes)
    expect(saved.workbook.id).not.toBe(workbook.id)
    expect(saved.workbook.worksheets.every((sheet) => sheet.workbookId === saved.workbook.id)).toBe(true)
    expect(saved.datasets).toHaveLength(2)
    expect(saved.versions).toHaveLength(2)
    expect(saved.datasets.map((dataset) => dataset.sourceFileId)).toEqual([
      saved.sourceFile.id,
      saved.sourceFile.id,
    ])
    expect(saved.versions.every((version) => version.storageKind === 'source-reference')).toBe(true)
    expect(saved.versions.every((version) => version.payload === null)).toBe(true)
    expect(saved.workbook.worksheetHeaderRows).toEqual([
      { worksheetId: 'sheet-1', headerRowIndex: 1 },
      { worksheetId: 'sheet-2', headerRowIndex: 3 },
    ])

    expect(await readStore(factory, 'sourceFiles')).toHaveLength(1)
    expect(await readStore(factory, PROJECT_EXCEL_WORKBOOKS_STORE)).toHaveLength(1)
    const storedDatasets = await repository.listDatasets(project.id)
    expect(storedDatasets).toHaveLength(2)
    expect(storedDatasets.map((dataset) => dataset.sourceFileId)).toEqual([
      saved.sourceFile.id,
      saved.sourceFile.id,
    ])
  })

  it('updates an existing workbook selection without duplicating the original source Blob', async () => {
    const factory = new IDBFactory()
    const repository = createProjectRepository(factory, { now: () => new Date(TIMESTAMP) })
    const project = await repository.createProject({ name: 'Duplicate workbook guard' })
    const persistence = createProjectExcelPersistence(factory, { now: () => new Date(TIMESTAMP) })
    const { workbook, worksheets } = workbookFixture()
    const bytes = new Blob(['same workbook bytes'])
    const first = await persistence.save({
      projectId: project.id,
      bytes,
      fileName: 'sales.xlsx',
      workbook,
      worksheets,
      selectedWorksheetIds: ['sheet-1'],
      worksheetHeaderRows: [{ worksheetId: 'sheet-1', headerRowIndex: 1 }],
    })
    const updated = await persistence.save({
      projectId: project.id,
      bytes: new Blob(['same workbook bytes']),
      fileName: 'sales.xlsx',
      workbook: { ...workbook, id: 'workbook-second-import' },
      worksheets: worksheets.map((sheet) => ({ ...sheet, workbookId: 'workbook-second-import' })),
      selectedWorksheetIds: ['sheet-1', 'sheet-2'],
      worksheetHeaderRows: [
        { worksheetId: 'sheet-1', headerRowIndex: 2 },
        { worksheetId: 'sheet-2', headerRowIndex: 3 },
      ],
    })

    expect(updated.sourceFile.id).toBe(first.sourceFile.id)
    expect(updated.workbook.id).toBe(first.workbook.id)
    expect(updated.datasets).toHaveLength(2)
    expect(updated.datasets[0]?.id).toBe(first.datasets[0]?.id)
    expect(updated.workbook.selectedWorksheetIds).toEqual(['sheet-1', 'sheet-2'])
    expect(updated.workbook.worksheetHeaderRows).toEqual([
      { worksheetId: 'sheet-1', headerRowIndex: 2 },
      { worksheetId: 'sheet-2', headerRowIndex: 3 },
    ])
    expect(await readStore(factory, 'sourceFiles')).toHaveLength(1)
    expect(await readStore(factory, PROJECT_EXCEL_WORKBOOKS_STORE)).toHaveLength(1)
    expect(await readStore(factory, 'datasets')).toHaveLength(2)
  })

  it('reopens exact selected sheets only after verifying the original source hash', async () => {
    const factory = new IDBFactory()
    const repository = createProjectRepository(factory, { now: () => new Date(TIMESTAMP) })
    const project = await repository.createProject({ name: 'Reopen workbook' })
    const persistence = createProjectExcelPersistence(factory, { now: () => new Date(TIMESTAMP) })
    const { workbook, worksheets } = workbookFixture()
    const bytes = new Blob(['unchanged workbook bytes'])
    const saved = await persistence.save({
      projectId: project.id,
      bytes,
      fileName: 'sales.xlsx',
      workbook,
      worksheets,
      selectedWorksheetIds: ['sheet-2'],
      worksheetHeaderRows: [{ worksheetId: 'sheet-2', headerRowIndex: 4 }],
    })

    const reopened = await persistence.get(project.id, saved.workbook.id)
    expect(reopened?.sourceFile.bytes).toBeInstanceOf(Blob)
    expect(await reopened?.sourceFile.bytes.text()).toBe('unchanged workbook bytes')
    expect(reopened?.workbook.selectedWorksheetIds).toEqual(['sheet-2'])
    expect(reopened?.workbook.worksheetHeaderRows).toEqual([
      { worksheetId: 'sheet-2', headerRowIndex: 4 },
    ])
    expect(reopened?.datasets).toHaveLength(1)
    expect(reopened?.datasets[0]?.id).toBe(saved.datasets[0]?.id)
  })

  it('does not write anything when the project is archived or the selection is invalid', async () => {
    const factory = new IDBFactory()
    const repository = createProjectRepository(factory, { now: () => new Date(TIMESTAMP) })
    const project = await repository.createProject({ name: 'Archived workbook' })
    await repository.archiveProject(project.id)
    const persistence = createProjectExcelPersistence(factory, { now: () => new Date(TIMESTAMP) })
    const { workbook, worksheets } = workbookFixture()
    const input = {
      projectId: project.id,
      bytes: new Blob(['workbook']),
      fileName: 'sales.xlsx',
      workbook,
      worksheets,
      selectedWorksheetIds: ['sheet-1'],
      worksheetHeaderRows: [{ worksheetId: 'sheet-1', headerRowIndex: 1 }],
    }

    await expect(persistence.save(input)).rejects.toMatchObject({ code: 'conflict' })
    await expect(persistence.save({
      ...input,
      projectId: (await repository.createProject({ name: 'Active workbook' })).id,
      selectedWorksheetIds: ['foreign-sheet'],
    })).rejects.toMatchObject({ code: 'invalid-record' })
    expect(await readStore(factory, 'sourceFiles')).toHaveLength(0)
    expect(await readStore(factory, 'datasets')).toHaveLength(0)
    expect(await readStore(factory, PROJECT_EXCEL_WORKBOOKS_STORE)).toHaveLength(0)
  })

  it('backs up and restores workbook metadata with remapped project, source and dataset identities', async () => {
    const factory = new IDBFactory()
    const repository = createProjectRepository(factory, { now: () => new Date(TIMESTAMP) })
    const project = await repository.createProject({ name: 'Excel backup source' })
    const persistence = createProjectExcelPersistence(factory, { now: () => new Date(TIMESTAMP) })
    const { workbook, worksheets } = workbookFixture()
    const saved = await persistence.save({
      projectId: project.id,
      bytes: new Blob(['backup workbook bytes']),
      fileName: 'sales.xlsx',
      workbook,
      worksheets,
      selectedWorksheetIds: ['sheet-1', 'sheet-2'],
      worksheetHeaderRows: [
        { worksheetId: 'sheet-1', headerRowIndex: 1 },
        { worksheetId: 'sheet-2', headerRowIndex: 3 },
      ],
    })

    const backupBlob = await repository.createProjectBackup(project.id)
    const parsed = await parseProjectBackup(backupBlob)
    expect(parsed.excelWorkbooks).toHaveLength(1)
    expect(parsed.sources).toHaveLength(1)
    expect(parsed.datasets).toHaveLength(2)

    const restoredProject = await repository.restoreProjectBackup(parsed)
    const restoredWorkbooks = await persistence.list(restoredProject.id)
    expect(restoredWorkbooks).toHaveLength(1)
    expect(restoredWorkbooks[0]?.id).not.toBe(saved.workbook.id)
    expect(restoredWorkbooks[0]?.sourceFileId).not.toBe(saved.sourceFile.id)
    expect(restoredWorkbooks[0]?.worksheetDatasetLinks.map((link) => link.datasetId))
      .not.toContain(saved.datasets[0]?.id)
    expect(restoredWorkbooks[0]?.worksheetHeaderRows).toEqual([
      { worksheetId: 'sheet-1', headerRowIndex: 1 },
      { worksheetId: 'sheet-2', headerRowIndex: 3 },
    ])
    const reopened = await persistence.get(restoredProject.id, restoredWorkbooks[0]!.id)
    expect(await reopened?.sourceFile.bytes.text()).toBe('backup workbook bytes')
  })

  it('updates workbook selection when a worksheet dataset is removed', async () => {
    const factory = new IDBFactory()
    const repository = createProjectRepository(factory, { now: () => new Date(TIMESTAMP) })
    const project = await repository.createProject({ name: 'Remove worksheet dataset' })
    const persistence = createProjectExcelPersistence(factory, { now: () => new Date(TIMESTAMP) })
    const { workbook, worksheets } = workbookFixture()
    const saved = await persistence.save({
      projectId: project.id,
      bytes: new Blob(['original workbook']),
      fileName: 'sales.xlsx',
      workbook,
      worksheets,
      selectedWorksheetIds: ['sheet-1', 'sheet-2'],
      worksheetHeaderRows: [
        { worksheetId: 'sheet-1', headerRowIndex: 1 },
        { worksheetId: 'sheet-2', headerRowIndex: 3 },
      ],
    })

    expect(await repository.removeDatasetReference(project.id, saved.datasets[0]!.id)).toBe(true)
    const reopened = await persistence.get(project.id, saved.workbook.id)
    expect(reopened?.workbook.selectedWorksheetIds).toEqual(['sheet-2'])
    expect(reopened?.workbook.worksheetHeaderRows).toEqual([
      { worksheetId: 'sheet-2', headerRowIndex: 3 },
    ])
    expect(reopened?.datasets).toHaveLength(1)
    expect(await readStore(factory, 'sourceFiles')).toHaveLength(1)
  })

  it('rolls back all workbook, source and dataset writes when an IndexedDB key conflict occurs', async () => {
    const factory = new IDBFactory()
    const repository = createProjectRepository(factory, { now: () => new Date(TIMESTAMP) })
    const project = await repository.createProject({ name: 'Atomic workbook rollback' })
    const persistence = createProjectExcelPersistence(factory, {
      now: () => new Date(TIMESTAMP),
      id: () => 'duplicate-generated-id',
    })
    const { workbook, worksheets } = workbookFixture()

    await expect(persistence.save({
      projectId: project.id,
      bytes: new Blob(['atomic workbook']),
      fileName: 'sales.xlsx',
      workbook,
      worksheets,
      selectedWorksheetIds: ['sheet-1', 'sheet-2'],
      worksheetHeaderRows: [
        { worksheetId: 'sheet-1', headerRowIndex: 1 },
        { worksheetId: 'sheet-2', headerRowIndex: 3 },
      ],
    })).rejects.toMatchObject({ code: 'storage' })

    expect(await readStore(factory, 'sourceFiles')).toHaveLength(0)
    expect(await readStore(factory, 'datasets')).toHaveLength(0)
    expect(await readStore(factory, 'datasetVersions')).toHaveLength(0)
    expect(await readStore(factory, PROJECT_EXCEL_WORKBOOKS_STORE)).toHaveLength(0)
  })

  it('reopens the immutable workbook after a worksheet receives a later Excel snapshot version', async () => {
    const factory = new IDBFactory()
    const repository = createProjectRepository(factory, { now: () => new Date(TIMESTAMP) })
    const project = await repository.createProject({ name: 'Excel snapshot history' })
    const persistence = createProjectExcelPersistence(factory, { now: () => new Date(TIMESTAMP) })
    const { workbook, worksheets } = workbookFixture()
    const saved = await persistence.save({
      projectId: project.id,
      bytes: new Blob(['original workbook bytes']),
      fileName: 'sales.xlsx',
      workbook,
      worksheets,
      selectedWorksheetIds: ['sheet-1'],
      worksheetHeaderRows: [{ worksheetId: 'sheet-1', headerRowIndex: 1 }],
    })
    const parent = saved.versions[0]!
    await repository.createDatasetVersion({
      projectId: project.id,
      datasetId: saved.datasets[0]!.id,
      parentVersionId: parent.id,
      payload: new Blob(['transformed worksheet snapshot']),
      engine: 'excel',
      importSettings: null,
      rowCount: 10,
      columnCount: 3,
      operationLog: [],
    })

    const reopened = await persistence.get(project.id, saved.workbook.id)
    expect(reopened?.sourceFile.contentHash).toBe(saved.sourceFile.contentHash)
    expect(reopened?.versions).toHaveLength(2)
    expect(reopened?.versions.find((version) => version.id === reopened.datasets[0]?.currentVersionId)?.storageKind)
      .toBe('snapshot')
  })

  it('refuses to reopen a workbook if its stored source bytes no longer match the saved hash', async () => {
    const factory = new IDBFactory()
    const repository = createProjectRepository(factory, { now: () => new Date(TIMESTAMP) })
    const project = await repository.createProject({ name: 'Tampered source' })
    const persistence = createProjectExcelPersistence(factory, { now: () => new Date(TIMESTAMP) })
    const { workbook, worksheets } = workbookFixture()
    const saved = await persistence.save({
      projectId: project.id,
      bytes: new Blob(['original workbook']),
      fileName: 'sales.xlsx',
      workbook,
      worksheets,
      selectedWorksheetIds: ['sheet-1'],
      worksheetHeaderRows: [{ worksheetId: 'sheet-1', headerRowIndex: 1 }],
    })
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(PROJECT_DATABASE_NAME)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction('sourceFiles', 'readwrite')
        const store = transaction.objectStore('sourceFiles')
        const request = store.get(saved.sourceFile.id)
        request.onsuccess = () => {
          store.put({ ...request.result, bytes: new Blob(['tampered workbook']) })
        }
        request.onerror = () => reject(request.error)
        transaction.oncomplete = () => resolve()
        transaction.onerror = () => reject(transaction.error)
        transaction.onabort = () => reject(transaction.error)
      })
    } finally {
      database.close()
    }

    await expect(persistence.get(project.id, saved.workbook.id)).rejects.toMatchObject({ code: 'integrity' })
  })

  it('deletes workbook relationship records when their owning project is permanently deleted', async () => {
    const factory = new IDBFactory()
    const repository = createProjectRepository(factory, { now: () => new Date(TIMESTAMP) })
    const project = await repository.createProject({ name: 'Delete Excel project' })
    const persistence = createProjectExcelPersistence(factory, { now: () => new Date(TIMESTAMP) })
    const { workbook, worksheets } = workbookFixture()
    await persistence.save({
      projectId: project.id,
      bytes: new Blob(['delete workbook bytes']),
      fileName: 'sales.xlsx',
      workbook,
      worksheets,
      selectedWorksheetIds: ['sheet-1'],
      worksheetHeaderRows: [{ worksheetId: 'sheet-1', headerRowIndex: 1 }],
    })

    expect(await repository.deleteProject(project.id)).toBe(true)
    expect(await readStore(factory, PROJECT_EXCEL_WORKBOOKS_STORE)).toHaveLength(0)
    expect(await readStore(factory, 'sourceFiles')).toHaveLength(0)
    expect(await readStore(factory, 'datasets')).toHaveLength(0)
  })

  it('keeps workbook metadata isolated between projects', async () => {
    const factory = new IDBFactory()
    const repository = createProjectRepository(factory, { now: () => new Date(TIMESTAMP) })
    const first = await repository.createProject({ name: 'First project' })
    const second = await repository.createProject({ name: 'Second project' })
    const persistence = createProjectExcelPersistence(factory, { now: () => new Date(TIMESTAMP) })
    const { workbook, worksheets } = workbookFixture()
    const saved = await persistence.save({
      projectId: first.id,
      bytes: new Blob(['project one workbook']),
      fileName: 'sales.xlsx',
      workbook,
      worksheets,
      selectedWorksheetIds: ['sheet-1'],
      worksheetHeaderRows: [{ worksheetId: 'sheet-1', headerRowIndex: 1 }],
    })

    expect(await persistence.get(second.id, saved.workbook.id)).toBeNull()
    expect(await persistence.list(first.id)).toHaveLength(1)
    expect(await persistence.list(second.id)).toHaveLength(0)
  })
})
