import {
  excelWorkbookSchema,
  excelWorksheetSchema,
  type ExcelWorkbook,
  type ExcelWorksheet,
} from '../excel/model'
import {
  projectExcelWorkbookSchema,
  type ProjectExcelWorkbook,
} from './excel-workbook'
import {
  projectActivitySchema,
  projectDatasetSchema,
  projectSchema,
  projectSourceFileSchema,
  projectDatasetVersionSchema,
  type Project,
  type ProjectDataset,
  type ProjectDatasetVersion,
  type ProjectSourceFile,
} from './model'
import { sha256Blob } from './hash'
import { PROJECT_DATABASE_NAME, PROJECT_DATABASE_VERSION } from './repository'

export const PROJECT_EXCEL_DATABASE_VERSION = PROJECT_DATABASE_VERSION
export const PROJECT_EXCEL_WORKBOOKS_STORE = 'excelWorkbooks'
const PROJECTS = 'projects'
const DATASETS = 'datasets'
const SOURCES = 'sourceFiles'
const VERSIONS = 'datasetVersions'
const ACTIVITY = 'activity'

export class ProjectExcelPersistenceError extends Error {
  constructor(
    readonly code: 'not-found' | 'conflict' | 'invalid-record' | 'integrity' | 'storage',
    message: string,
  ) {
    super(message)
    this.name = 'ProjectExcelPersistenceError'
  }
}

export interface SaveProjectExcelWorkbookInput {
  projectId: string
  bytes: Blob
  fileName: string
  mediaType?: string
  workbook: Omit<ExcelWorkbook, 'sourceFileId'>
  worksheets: ExcelWorksheet[]
  selectedWorksheetIds: string[]
  worksheetHeaderRows: Array<{ worksheetId: string; headerRowIndex: number }>
}

export interface SavedProjectExcelWorkbook {
  sourceFile: ProjectSourceFile
  workbook: ProjectExcelWorkbook
  datasets: ProjectDataset[]
  versions: ProjectDatasetVersion[]
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed.'))
  })
}

function transactionResult(transaction: IDBTransaction): Promise<void> {
  const result = new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted.'))
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed.'))
  })
  void result.catch(() => undefined)
  return result
}

function openProjectDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let settled = false
    let request: IDBOpenDBRequest
    try {
      request = factory.open(PROJECT_DATABASE_NAME, PROJECT_EXCEL_DATABASE_VERSION)
    } catch (error) {
      reject(error)
      return
    }
    request.onupgradeneeded = () => {
      const database = request.result
      if (!database.objectStoreNames.contains(PROJECTS)) database.createObjectStore(PROJECTS, { keyPath: 'id' })
      if (!database.objectStoreNames.contains(DATASETS)) {
        const store = database.createObjectStore(DATASETS, { keyPath: 'id' })
        store.createIndex('projectId', 'projectId', { unique: false })
      }
      if (!database.objectStoreNames.contains(SOURCES)) {
        const store = database.createObjectStore(SOURCES, { keyPath: 'id' })
        store.createIndex('projectId', 'projectId', { unique: false })
      }
      if (!database.objectStoreNames.contains(VERSIONS)) {
        const store = database.createObjectStore(VERSIONS, { keyPath: 'id' })
        store.createIndex('projectId', 'projectId', { unique: false })
        store.createIndex('datasetId', 'datasetId', { unique: false })
        store.createIndex('projectDataset', ['projectId', 'datasetId'], { unique: false })
      }
      if (!database.objectStoreNames.contains(ACTIVITY)) {
        const store = database.createObjectStore(ACTIVITY, { keyPath: 'id' })
        store.createIndex('projectId', 'projectId', { unique: false })
        store.createIndex('createdAt', 'createdAt', { unique: false })
      }
      if (!database.objectStoreNames.contains('projectRecipes')) {
        const store = database.createObjectStore('projectRecipes', { keyPath: 'id' })
        store.createIndex('projectId', 'projectId', { unique: false })
      }
      if (!database.objectStoreNames.contains(PROJECT_EXCEL_WORKBOOKS_STORE)) {
        const store = database.createObjectStore(PROJECT_EXCEL_WORKBOOKS_STORE, { keyPath: 'id' })
        store.createIndex('projectId', 'projectId', { unique: false })
        store.createIndex('sourceFileId', 'sourceFileId', { unique: true })
      }
    }
    request.onsuccess = () => {
      const database = request.result
      database.onversionchange = () => database.close()
      if (settled) {
        database.close()
        return
      }
      settled = true
      resolve(database)
    }
    request.onerror = () => {
      if (settled) return
      settled = true
      reject(request.error ?? new Error('Project storage could not be opened.'))
    }
    request.onblocked = () => {
      if (settled) return
      settled = true
      reject(new ProjectExcelPersistenceError(
        'storage',
        'Project storage is open in another Tabelform tab. Close older tabs and refresh.',
      ))
    }
  })
}

function createId(): string {
  return globalThis.crypto.randomUUID()
}

function parseProject(value: unknown, id: string): Project {
  const result = projectSchema.safeParse(value)
  if (!result.success || result.data.id !== id) {
    throw new ProjectExcelPersistenceError('invalid-record', 'Stored project metadata is invalid.')
  }
  return result.data
}

function parseSource(value: unknown, id: string): ProjectSourceFile {
  const result = projectSourceFileSchema.safeParse(value)
  if (!result.success || result.data.id !== id) {
    const details = result.success ? 'source id does not match the workbook record' : result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')
    throw new ProjectExcelPersistenceError('invalid-record', `Stored workbook source metadata is invalid: ${details}`)
  }
  return result.data
}

function parseWorkbook(value: unknown, id: string): ProjectExcelWorkbook {
  const result = projectExcelWorkbookSchema.safeParse(value)
  if (!result.success || result.data.id !== id) {
    throw new ProjectExcelPersistenceError('invalid-record', 'Stored workbook relationships are invalid.')
  }
  return result.data
}

async function digest(bytes: Blob): Promise<string> {
  try {
    return await sha256Blob(bytes)
  } catch {
    throw new ProjectExcelPersistenceError('storage', 'The original workbook could not be hashed safely.')
  }
}

/**
 * Project persistence for immutable XLSX sources and independent worksheet datasets.
 * One transaction writes the source Blob once, all selected sheet datasets/versions,
 * workbook metadata and project/activity references.
 */
export function createProjectExcelPersistence(
  factory: IDBFactory = globalThis.indexedDB,
  options: { now?: () => Date; id?: () => string } = {},
) {
  const now = options.now ?? (() => new Date())
  const makeId = options.id ?? createId

  async function withDatabase<T>(work: (database: IDBDatabase) => Promise<T>): Promise<T> {
    let database: IDBDatabase | null = null
    try {
      database = await openProjectDatabase(factory)
      return await work(database)
    } catch (error) {
      if (error instanceof ProjectExcelPersistenceError) throw error
      const name = typeof error === 'object' && error !== null && 'name' in error ? String(error.name) : ''
      if (name === 'QuotaExceededError') {
        throw new ProjectExcelPersistenceError('storage', 'Browser storage is full. The workbook was not saved.')
      }
      const detail = error instanceof Error ? error.message : 'unknown storage failure'
      throw new ProjectExcelPersistenceError('storage', `The workbook could not be saved or opened. No partial transaction was committed. (${detail})`)
    } finally {
      database?.close()
    }
  }

  return {
    async save(input: SaveProjectExcelWorkbookInput): Promise<SavedProjectExcelWorkbook> {
      if (!(input.bytes instanceof Blob) || input.bytes.size === 0 || input.bytes.size > 50 * 1024 * 1024) {
        throw new ProjectExcelPersistenceError('invalid-record', 'The original XLSX must be a non-empty Blob no larger than 50 MiB.')
      }
      const parsedWorkbook = excelWorkbookSchema.parse({
        ...input.workbook,
        sourceFileId: 'pending-source',
      })
      if (parsedWorkbook.format !== 'xlsx' || parsedWorkbook.fileName !== input.fileName) {
        throw new ProjectExcelPersistenceError('invalid-record', 'Only the inspected XLSX workbook with its original file name can be saved.')
      }
      const worksheets = input.worksheets.map((sheet) => excelWorksheetSchema.parse({
        ...sheet,
        formulaCellAddresses: [],
        emptyStringCellAddresses: [],
        cellSemanticsComplete: false,
      }))
      const sheetIds = worksheets.map((sheet) => sheet.id)
      if (
        worksheets.length !== parsedWorkbook.sheetIds.length
        || sheetIds.some((sheetId, index) => sheetId !== parsedWorkbook.sheetIds[index])
        || worksheets.some((sheet) => sheet.workbookId !== parsedWorkbook.id)
      ) {
        throw new ProjectExcelPersistenceError('invalid-record', 'Worksheet metadata must match the inspected workbook identities and order.')
      }
      const selected = [...input.selectedWorksheetIds]
      if (
        selected.length === 0
        || selected.length > 10_000
        || new Set(selected).size !== selected.length
        || selected.some((sheetId) => !sheetIds.includes(sheetId))
      ) {
        throw new ProjectExcelPersistenceError('invalid-record', 'Select at least one unique worksheet from this workbook.')
      }
      const contentHash = await digest(input.bytes)
      return withDatabase(async (database) => {
        const transaction = database.transaction(
          [PROJECTS, DATASETS, SOURCES, VERSIONS, ACTIVITY, PROJECT_EXCEL_WORKBOOKS_STORE],
          'readwrite',
        )
        const done = transactionResult(transaction)
        try {
          const projectStore = transaction.objectStore(PROJECTS)
          const datasetStore = transaction.objectStore(DATASETS)
          const sourceStore = transaction.objectStore(SOURCES)
          const versionStore = transaction.objectStore(VERSIONS)
          const workbookStore = transaction.objectStore(PROJECT_EXCEL_WORKBOOKS_STORE)
          const activityStore = transaction.objectStore(ACTIVITY)

          // Queue all reads before awaiting. IndexedDB transactions can become inactive
          // after sequential awaits; the one-shot read set keeps the write transaction live.
          const [
            projectValue,
            sourceValues,
            workbookValues,
            datasetValues,
            versionValues,
            activityValues,
          ] = await Promise.all([
            requestResult(projectStore.get(input.projectId)),
            requestResult(sourceStore.index('projectId').getAll(input.projectId)),
            requestResult(workbookStore.index('projectId').getAll(input.projectId)),
            requestResult(datasetStore.index('projectId').getAll(input.projectId)),
            requestResult(versionStore.index('projectId').getAll(input.projectId)),
            requestResult(activityStore.index('projectId').getAll(input.projectId)),
          ]) as [unknown, unknown[], unknown[], unknown[], unknown[], unknown[]]

          if (projectValue === undefined) {
            throw new ProjectExcelPersistenceError('not-found', 'The target project no longer exists.')
          }
          const project = parseProject(projectValue, input.projectId)
          if (project.archivedAt !== null) {
            throw new ProjectExcelPersistenceError('conflict', 'Archived projects cannot receive new workbooks.')
          }

          const existingSources = sourceValues.map((value) => projectSourceFileSchema.parse(value))
          const existingSource = existingSources.find(
            (source) => source.detectedFormat === 'xlsx' && source.contentHash === contentHash,
          )
          let sourceFile: ProjectSourceFile
          let isNewSource = false
          let existingWorkbook: ProjectExcelWorkbook | null = null
          if (existingSource !== undefined) {
            if (existingSource.fileName !== input.fileName || !project.sourceFileIds.includes(existingSource.id)) {
              throw new ProjectExcelPersistenceError(
                'conflict',
                'This workbook content is already stored in the project under a different source identity or filename.',
              )
            }
            sourceFile = existingSource
            const rawWorkbook = workbookValues.find((value) => (
              (value as { sourceFileId?: unknown }).sourceFileId === existingSource.id
            ))
            if (rawWorkbook !== undefined) {
              const raw = rawWorkbook as { id?: unknown }
              existingWorkbook = parseWorkbook(rawWorkbook, typeof raw.id === 'string' ? raw.id : '')
              if (existingWorkbook.projectId !== project.id) {
                throw new ProjectExcelPersistenceError('integrity', 'The existing workbook relationship belongs to a different project.')
              }
            }
          } else {
            const timestamp = now().toISOString()
            sourceFile = projectSourceFileSchema.parse({
              id: makeId(),
              projectId: project.id,
              fileName: input.fileName,
              mediaType: input.mediaType ?? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              sizeBytes: input.bytes.size,
              createdAt: timestamp,
              detectedFormat: 'xlsx',
              hashAlgorithm: 'SHA-256',
              contentHash,
              bytes: input.bytes,
            })
            isNewSource = true
          }

          const timestamp = now().toISOString()
          const persistedWorkbookId = existingWorkbook?.id ?? makeId()
          const previousLinks = new Map(
            (existingWorkbook?.worksheetDatasetLinks ?? []).map((link) => [link.worksheetId, link]),
          )
          const datasetsById = new Map(
            datasetValues.map((value) => {
              const dataset = projectDatasetSchema.parse(value)
              return [dataset.id, dataset] as const
            }),
          )
          const versionsByDataset = new Map<string, ProjectDatasetVersion[]>()
          for (const value of versionValues) {
            const version = projectDatasetVersionSchema.parse(value)
            const group = versionsByDataset.get(version.datasetId) ?? []
            group.push(version)
            versionsByDataset.set(version.datasetId, group)
          }

          const datasets: ProjectDataset[] = []
          const versions: ProjectDatasetVersion[] = []
          const newDatasets: ProjectDataset[] = []
          const newVersions: ProjectDatasetVersion[] = []
          const worksheetDatasetLinks: ProjectExcelWorkbook['worksheetDatasetLinks'] = []

          for (const worksheetId of selected) {
            const sheet = worksheets.find((candidate) => candidate.id === worksheetId)!
            const previousLink = previousLinks.get(worksheetId)
            if (previousLink !== undefined) {
              const dataset = datasetsById.get(previousLink.datasetId)
              if (
                dataset === undefined
                || dataset.projectId !== project.id
                || dataset.sourceFileId !== sourceFile.id
                || !project.datasetIds.includes(dataset.id)
              ) {
                throw new ProjectExcelPersistenceError('integrity', 'A previously saved worksheet dataset has an inconsistent project or source reference.')
              }
              const datasetVersions = versionsByDataset.get(dataset.id) ?? []
              const currentVersion = datasetVersions.find((version) => version.id === dataset.currentVersionId)
              if (
                currentVersion === undefined
                || currentVersion.datasetId !== dataset.id
                || currentVersion.projectId !== project.id
                || currentVersion.sourceFileId !== sourceFile.id
                || currentVersion.engine !== 'excel'
                || currentVersion.version !== dataset.version
                || (currentVersion.storageKind === 'source-reference'
                  && (currentVersion.contentHash !== sourceFile.contentHash || currentVersion.payload !== null))
                || (currentVersion.storageKind === 'snapshot' && currentVersion.payload === null)
              ) {
                throw new ProjectExcelPersistenceError('integrity', 'A previously saved worksheet version no longer references the original workbook.')
              }
              datasets.push(dataset)
              versions.push(...datasetVersions)
              worksheetDatasetLinks.push(previousLink)
              continue
            }

            const datasetId = makeId()
            const versionId = makeId()
            const dataset = projectDatasetSchema.parse({
              id: datasetId,
              projectId: project.id,
              name: `${input.fileName} — ${sheet.name}`.slice(0, 255),
              sourceFileId: sourceFile.id,
              parentDatasetId: null,
              version: 1,
              currentVersionId: versionId,
              createdAt: timestamp,
              updatedAt: timestamp,
            })
            const version = projectDatasetVersionSchema.parse({
              id: versionId,
              projectId: project.id,
              datasetId,
              version: 1,
              parentVersionId: null,
              sourceFileId: sourceFile.id,
              engine: 'excel',
              storageKind: 'source-reference',
              contentHash,
              payload: null,
              importSettings: null,
              rowCount: sheet.rowCount,
              columnCount: sheet.columnCount,
              operationLog: [],
              restoredFromVersionId: null,
              createdAt: timestamp,
            })
            newDatasets.push(dataset)
            newVersions.push(version)
            datasets.push(dataset)
            versions.push(version)
            worksheetDatasetLinks.push({ worksheetId, datasetId })
          }

          const workbook = projectExcelWorkbookSchema.parse({
            schemaVersion: 1,
            id: persistedWorkbookId,
            projectId: project.id,
            sourceFileId: sourceFile.id,
            workbook: { ...parsedWorkbook, id: persistedWorkbookId, sourceFileId: sourceFile.id },
            worksheets: worksheets.map((sheet) => ({ ...sheet, workbookId: persistedWorkbookId })),
            selectedWorksheetIds: selected,
            worksheetHeaderRows: input.worksheetHeaderRows,
            worksheetDatasetLinks,
            createdAt: existingWorkbook?.createdAt ?? timestamp,
            updatedAt: timestamp,
          })

          if (isNewSource) sourceStore.add(sourceFile)
          for (const dataset of newDatasets) datasetStore.add(dataset)
          for (const version of newVersions) versionStore.add(version)
          if (existingWorkbook === null) workbookStore.add(workbook)
          else workbookStore.put(workbook)
          projectStore.put(projectSchema.parse({
            ...project,
            sourceFileIds: isNewSource
              ? [...project.sourceFileIds, sourceFile.id]
              : project.sourceFileIds,
            datasetIds: [...new Set([...project.datasetIds, ...newDatasets.map((dataset) => dataset.id)])],
            updatedAt: timestamp,
          }))

          let sequence = activityValues.reduce<number>((max, value) => {
            const item = value as { sequence?: unknown }
            return Math.max(max, typeof item.sequence === 'number' ? item.sequence : 0)
          }, 0)
          if (isNewSource) {
            activityStore.add(projectActivitySchema.parse({
              id: makeId(),
              projectId: project.id,
              kind: 'source-imported',
              summary: 'Excel workbook added to project',
              createdAt: timestamp,
              sequence: ++sequence,
              datasetId: null,
            }))
          }
          for (const dataset of newDatasets) {
            activityStore.add(projectActivitySchema.parse({
              id: makeId(),
              projectId: project.id,
              kind: 'dataset-created',
              summary: `Worksheet dataset created: ${dataset.name}`.slice(0, 160),
              createdAt: timestamp,
              sequence: ++sequence,
              datasetId: dataset.id,
            }))
          }
          await done
          return { sourceFile, workbook, datasets, versions }
        } catch (error) {
          try { transaction.abort() } catch { /* already completed */ }
          await done.catch(() => undefined)
          throw error
        }
      })
    },

    async get(projectId: string, workbookId: string): Promise<SavedProjectExcelWorkbook | null> {
      return withDatabase(async (database) => {
        const transaction = database.transaction(
          [PROJECTS, SOURCES, DATASETS, VERSIONS, PROJECT_EXCEL_WORKBOOKS_STORE],
          'readonly',
        )
        const done = transactionResult(transaction)
        const workbookValue: unknown = await requestResult(transaction.objectStore(PROJECT_EXCEL_WORKBOOKS_STORE).get(workbookId))
        if (workbookValue === undefined) { await done; return null }
        const workbook = parseWorkbook(workbookValue, workbookId)
        if (workbook.projectId !== projectId) { await done; return null }
        const [projectValue, sourceValue, datasetValues, versionValues] = await Promise.all([
          requestResult(transaction.objectStore(PROJECTS).get(projectId)),
          requestResult(transaction.objectStore(SOURCES).get(workbook.sourceFileId)),
          Promise.all(workbook.worksheetDatasetLinks.map((link) =>
            requestResult(transaction.objectStore(DATASETS).get(link.datasetId)),
          )),
          Promise.all(workbook.worksheetDatasetLinks.map((link) =>
            requestResult(transaction.objectStore(VERSIONS).index('projectDataset').getAll([projectId, link.datasetId])),
          )),
        ])
        await done
        if (projectValue === undefined) throw new ProjectExcelPersistenceError('not-found', 'The owning project no longer exists.')
        const project = parseProject(projectValue, projectId)
        if (sourceValue === undefined) throw new ProjectExcelPersistenceError('integrity', 'The original workbook source is missing.')
        const sourceFile = parseSource(sourceValue, workbook.sourceFileId)
        if (
          sourceFile.projectId !== projectId
          || sourceFile.detectedFormat !== 'xlsx'
          || sourceFile.fileName !== workbook.workbook.fileName
          || !project.sourceFileIds.includes(sourceFile.id)
        ) {
          throw new ProjectExcelPersistenceError('integrity', 'The original workbook source reference is inconsistent.')
        }
        if (sourceFile.bytes.size !== sourceFile.sizeBytes || await digest(sourceFile.bytes) !== sourceFile.contentHash) {
          throw new ProjectExcelPersistenceError('integrity', 'The original workbook failed its SHA-256 integrity check and was not opened.')
        }
        const datasets = datasetValues.map((value) => {
          if (value === undefined) throw new ProjectExcelPersistenceError('integrity', 'A selected worksheet dataset is missing.')
          const dataset = projectDatasetSchema.parse(value)
          if (
            dataset.projectId !== projectId
            || dataset.sourceFileId !== sourceFile.id
            || !project.datasetIds.includes(dataset.id)
          ) {
            throw new ProjectExcelPersistenceError('integrity', 'A worksheet dataset points to a different project or source file.')
          }
          return dataset
        })
        const versionGroups = await Promise.all(versionValues.map(async (values, index) => {
          const link = workbook.worksheetDatasetLinks[index]!
          const parsed = (values as unknown[]).map((value) => projectDatasetVersionSchema.parse(value))
          const dataset = datasets[index]!
          const current = parsed.find((version) => version.id === dataset.currentVersionId)
          if (
            current === undefined
            || current.version !== dataset.version
            || current.datasetId !== link.datasetId
            || current.projectId !== projectId
            || current.sourceFileId !== sourceFile.id
            || current.engine !== 'excel'
          ) {
            throw new ProjectExcelPersistenceError('integrity', 'A worksheet dataset current version does not reference this workbook source.')
          }
          if (current.storageKind === 'source-reference') {
            if (current.contentHash !== sourceFile.contentHash || current.payload !== null) {
              throw new ProjectExcelPersistenceError('integrity', 'A worksheet source-reference version does not match the original workbook bytes.')
            }
          } else if (current.payload === null || await digest(current.payload) !== current.contentHash) {
            throw new ProjectExcelPersistenceError('integrity', 'A worksheet snapshot failed its integrity check.')
          }
          return parsed
        }))
        const versions = versionGroups.flat()
        return { sourceFile, workbook, datasets, versions }
      })
    },

    async list(projectId: string): Promise<ProjectExcelWorkbook[]> {
      return withDatabase(async (database) => {
        const transaction = database.transaction([PROJECTS, PROJECT_EXCEL_WORKBOOKS_STORE], 'readonly')
        const done = transactionResult(transaction)
        const projectValue: unknown = await requestResult(transaction.objectStore(PROJECTS).get(projectId))
        if (projectValue === undefined) { await done; return [] }
        parseProject(projectValue, projectId)
        const values: unknown[] = await requestResult(transaction.objectStore(PROJECT_EXCEL_WORKBOOKS_STORE).index('projectId').getAll(projectId))
        await done
        return values.map((value) => {
          const raw = value as { id?: unknown }
          const workbook = parseWorkbook(value, typeof raw.id === 'string' ? raw.id : '')
          if (workbook.projectId !== projectId) {
            throw new ProjectExcelPersistenceError('integrity', 'A workbook relationship is indexed under the wrong project.')
          }
          return workbook
        })
      })
    },
  }
}
