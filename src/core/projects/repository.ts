import {
  projectActivitySchema,
  projectDatasetSchema,
  projectSchema,
  projectSourceFileSchema,
  projectDatasetVersionSchema,
  projectRecipeSchema,
  projectNameSchema,
  type CreateProjectInput,
  type Project,
  type ProjectActivity,
  type ProjectActivityKind,
  type ProjectDataset,
  type ProjectDatasetVersion,
  type ProjectRecipe,
  type ProjectImportSettings,
  type ProjectSourceFile,
} from './model'
import { projectExcelWorkbookSchema } from './excel-workbook'
import { MAX_RECIPE_BYTES, MAX_RECIPES } from '../recipes/store'
import { recipeNameSchema, recipeSchema, renameRecipe, type Recipe } from '../schemas/recipe'
import { sha256Blob } from './hash'
import { createProjectBackup as buildProjectBackup, type ProjectBackupData } from './backup'

export const PROJECT_DATABASE_NAME = 'tabelform:projects'
export const PROJECT_DATABASE_VERSION = 4

const PROJECTS = 'projects'
const DATASETS = 'datasets'
const SOURCES = 'sourceFiles'
const VERSIONS = 'datasetVersions'
const ACTIVITY = 'activity'
const RECIPES = 'projectRecipes'
const EXCEL_WORKBOOKS = 'excelWorkbooks'

export type ProjectRepositoryErrorCode =
  | 'storage-unavailable'
  | 'quota-exceeded'
  | 'not-found'
  | 'invalid-record'
  | 'conflict'
  | 'transaction-failed'

export class ProjectRepositoryError extends Error {
  readonly code: ProjectRepositoryErrorCode

  constructor(code: ProjectRepositoryErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'ProjectRepositoryError'
    this.code = code
  }
}

export interface ProjectRepository {
  createProject(input: CreateProjectInput): Promise<Project>
  listProjects(options?: { includeArchived?: boolean }): Promise<Project[]>
  getProject(id: string): Promise<Project | null>
  updateProject(id: string, patch: { name?: string; description?: string }): Promise<Project>
  archiveProject(id: string): Promise<Project>
  restoreProject(id: string): Promise<Project>
  deleteProject(id: string): Promise<boolean>
  createProjectBackup(projectId: string): Promise<Blob>
  restoreProjectBackup(input: ProjectBackupData): Promise<Project>
  createSourceFile(input: Omit<ProjectSourceFile, 'createdAt' | 'contentHash' | 'hashAlgorithm' | 'detectedFormat'> & { createdAt?: string; detectedFormat: 'csv' | 'xlsx' }): Promise<ProjectSourceFile>
  getSourceFile(projectId: string, sourceFileId: string): Promise<ProjectSourceFile | null>
  addImportedDataset(input: { projectId: string; fileName: string; bytes: Blob; mediaType?: string; detectedFormat: 'csv' | 'xlsx'; importSettings: ProjectImportSettings; rowCount: number; columnCount: number }): Promise<{ sourceFile: ProjectSourceFile; dataset: ProjectDataset }>
  addBatchProcessedDatasets(input: {
    projectId: string
    items: Array<{
      name: string
      payload: Blob
      importSettings: ProjectImportSettings
      rowCount: number
      columnCount: number
      operationLog: Array<{ type: string; parametersJson: string; softwareVersion: string; schemaVersion: number }>
    }>
  }): Promise<{ datasets: ProjectDataset[]; versions: ProjectDatasetVersion[] }>
  createDataset(input: Omit<ProjectDataset, 'createdAt' | 'updatedAt'> & { createdAt?: string }): Promise<ProjectDataset>
  listDatasets(projectId: string): Promise<ProjectDataset[]>
  listDatasetVersions(projectId: string, datasetId: string): Promise<ProjectDatasetVersion[]>
  getDatasetVersion(projectId: string, datasetId: string, versionId: string): Promise<ProjectDatasetVersion | null>
  createDatasetVersion(input: {
    projectId: string
    datasetId: string
    parentVersionId: string
    payload: Blob
    engine: 'csv' | 'excel'
    importSettings?: ProjectImportSettings | null
    rowCount: number | null
    columnCount: number | null
    operationLog: Array<{
      type: string
      parametersJson: string
      softwareVersion: string
      schemaVersion: number
    }>
  }): Promise<ProjectDatasetVersion>
  restoreDatasetVersion(projectId: string, datasetId: string, versionId: string): Promise<ProjectDatasetVersion>
  branchDatasetVersion(projectId: string, datasetId: string, versionId: string, name: string): Promise<ProjectDataset>
  removeDatasetReference(projectId: string, datasetId: string): Promise<boolean>
  addActivity(input: {
    projectId: string
    kind: ProjectActivityKind
    datasetId?: string | null
  }): Promise<ProjectActivity>
  listProjectRecipes(projectId: string): Promise<ProjectRecipe[]>
  getProjectRecipe(projectId: string, recipeId: string): Promise<ProjectRecipe | null>
  saveProjectRecipe(projectId: string, recipe: Recipe): Promise<ProjectRecipe>
  renameProjectRecipe(projectId: string, recipeId: string, name: string): Promise<ProjectRecipe>
  removeProjectRecipe(projectId: string, recipeId: string): Promise<boolean>
  listActivity(projectId: string, limit?: number): Promise<ProjectActivity[]>
}

export function mapProjectStorageError(error: unknown): ProjectRepositoryError {
  if (error instanceof ProjectRepositoryError) return error
  const errorName = typeof error === 'object' && error !== null && 'name' in error
    && typeof error.name === 'string' ? error.name : ''
  if (errorName === 'ZodError') {
    return new ProjectRepositoryError('invalid-record', 'Project details are invalid. Check the fields and try again.', { cause: error })
  }
  if (errorName === 'QuotaExceededError') {
    return new ProjectRepositoryError(
      'quota-exceeded',
      'Browser storage is full. Removing a dataset reference does not delete its original file. To free space now, permanently delete an unused project from Projects; this removes all datasets in that project, original source files and activity. Export anything you need first.',
      { cause: error },
    )
  }
  if (errorName === 'VersionError') {
    return new ProjectRepositoryError(
      'storage-unavailable',
      'Project storage was upgraded by a newer Tabelform version. Refresh this page to continue.',
      { cause: error },
    )
  }
  if (['SecurityError', 'InvalidStateError'].includes(errorName)) {
    return new ProjectRepositoryError(
      'storage-unavailable',
      'Project storage is unavailable in this browser session. Check browser storage permissions and try again.',
      { cause: error },
    )
  }
  return new ProjectRepositoryError(
    'transaction-failed',
    'The project change could not be completed. No partial change was saved.',
    { cause: error },
  )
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
  // A request/validation failure may exit before the caller awaits transaction completion.
  // Keep the rejection observed while preserving it for callers that do await the transaction.
  void result.catch(() => undefined)
  return result
}

function openDatabase(
  factory: IDBFactory,
  onVersionChange: () => void,
): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest
    let settled = false
    try {
      request = factory.open(PROJECT_DATABASE_NAME, PROJECT_DATABASE_VERSION)
    } catch (error) {
      reject(mapProjectStorageError(error))
      return
    }
    request.onupgradeneeded = () => {
      const database = request.result
      if (!database.objectStoreNames.contains(PROJECTS)) {
        database.createObjectStore(PROJECTS, { keyPath: 'id' })
      }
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
      if (!database.objectStoreNames.contains(RECIPES)) {
        const store = database.createObjectStore(RECIPES, { keyPath: 'id' })
        store.createIndex('projectId', 'projectId', { unique: false })
      }
      if (!database.objectStoreNames.contains(EXCEL_WORKBOOKS)) {
        const store = database.createObjectStore(EXCEL_WORKBOOKS, { keyPath: 'id' })
        store.createIndex('projectId', 'projectId', { unique: false })
        store.createIndex('sourceFileId', 'sourceFileId', { unique: true })
      }
    }
    request.onsuccess = () => {
      const database = request.result
      database.onversionchange = () => {
        database.close()
        onVersionChange()
      }
      // A blocked open may be rejected for the UI, then complete after the old tab closes.
      // Do not leak that late connection.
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
      reject(mapProjectStorageError(request.error))
    }
    request.onblocked = () => {
      if (settled) return
      settled = true
      reject(new ProjectRepositoryError(
        'storage-unavailable',
        'Project storage is open in another tab. Close older Tabelform tabs and try again.',
      ))
    }
  })
}

function requireProject(value: unknown, id: string): Project {
  const parsed = projectSchema.safeParse(value)
  if (!parsed.success || parsed.data.id !== id) {
    throw new ProjectRepositoryError('invalid-record', 'Stored project data is invalid. No data was overwritten; preserve this browser data before attempting recovery.')
  }
  return parsed.data
}

function requireDataset(value: unknown, id: string): ProjectDataset {
  const parsed = projectDatasetSchema.safeParse(value)
  if (!parsed.success || parsed.data.id !== id) {
    throw new ProjectRepositoryError('invalid-record', 'A stored dataset reference is invalid.')
  }
  return parsed.data
}

function requireSourceFile(value: unknown, id: string): ProjectSourceFile {
  const parsed = projectSourceFileSchema.safeParse(value)
  if (!parsed.success || parsed.data.id !== id) {
    throw new ProjectRepositoryError('invalid-record', 'A stored source-file record is invalid.')
  }
  return parsed.data
}

function requireActivity(value: unknown): ProjectActivity {
  const parsed = projectActivitySchema.safeParse(value)
  if (!parsed.success) {
    throw new ProjectRepositoryError('invalid-record', 'A stored activity record is invalid.')
  }
  return parsed.data
}

async function nextActivitySequence(store: IDBObjectStore, projectId: string): Promise<number> {
  const records: unknown[] = await requestResult(store.index('projectId').getAll(projectId))
  return records.reduce<number>((maximum, record) => Math.max(maximum, requireActivity(record).sequence), 0) + 1
}

const ACTIVITY_SUMMARIES: Record<ProjectActivityKind, string> = {
  'project-created': 'Project created',
  'project-renamed': 'Project details updated',
  'project-archived': 'Project archived',
  'project-restored': 'Project restored',
  'project-restored-from-backup': 'Project restored from backup',
  'source-imported': 'Source file added to project',
  'dataset-created': 'Dataset added to project',
  'dataset-version-created': 'Dataset version saved',
  'dataset-removed': 'Dataset removed from project',
  'dataset-version-restored': 'Dataset version restored',
  'operation-applied': 'Cleaning operation applied',
  'analysis-saved': 'Analysis saved',
  'dashboard-updated': 'Dashboard updated',
  'report-created': 'Report created',
  'workflow-run': 'Workflow run recorded',
}

function makeId(): string {
  return globalThis.crypto.randomUUID()
}

function redactOperationParameters(value: unknown, depth = 0): unknown {
  if (depth > 20) {
    throw new ProjectRepositoryError('invalid-record', 'Operation provenance is nested too deeply to store safely.')
  }
  if (Array.isArray(value)) return value.map((item) => redactOperationParameters(item, depth + 1))
  if (typeof value === 'object' && value !== null) {
    const output = Object.create(null) as Record<string, unknown>
    for (const [key, item] of Object.entries(value)) {
      output[key] = /password|secret|token|api[-_]?key|authorization|credential|private[-_]?key/i.test(key)
        ? '[REDACTED]'
        : redactOperationParameters(item, depth + 1)
    }
    return output
  }
  return value
}

export function normalizeOperationLog(entries: Array<{
  type: string
  parametersJson: string
  softwareVersion: string
  schemaVersion: number
}>): Array<{
  type: string
  parametersJson: string
  softwareVersion: string
  schemaVersion: number
}> {
  if (!Array.isArray(entries) || entries.length > 100) {
    throw new ProjectRepositoryError('invalid-record', 'A dataset version cannot contain more than 100 recorded operations.')
  }
  return entries.map((entry) => {
    if (typeof entry !== 'object' || entry === null) {
      throw new ProjectRepositoryError('invalid-record', 'Operation provenance entries must be objects.')
    }
    if (typeof entry.parametersJson !== 'string' || entry.parametersJson.length > 65536) {
      throw new ProjectRepositoryError('invalid-record', 'Operation provenance parameters exceed the 64 KiB limit.')
    }
    let parameters: unknown
    try {
      parameters = JSON.parse(entry.parametersJson) as unknown
    } catch {
      throw new ProjectRepositoryError('invalid-record', 'Operation provenance must contain valid JSON parameters.')
    }
    const safeJson = JSON.stringify(redactOperationParameters(parameters))
    if (safeJson === undefined || safeJson.length > 65536) {
      throw new ProjectRepositoryError('invalid-record', 'Operation provenance parameters exceed the 64 KiB limit.')
    }
    return {
      type: entry.type,
      parametersJson: safeJson,
      softwareVersion: entry.softwareVersion,
      schemaVersion: entry.schemaVersion,
    }
  })
}

async function calculateSourceHash(bytes: Blob): Promise<string> {
  try {
    return await sha256Blob(bytes)
  } catch (error) {
    throw new ProjectRepositoryError(
      'storage-unavailable',
      error instanceof Error ? error.message : 'The source file could not be verified and was not saved.',
      { cause: error },
    )
  }
}

export function createProjectRepository(
  factory: IDBFactory = globalThis.indexedDB,
  options: { now?: () => Date; id?: () => string } = {},
): ProjectRepository {
  if (factory === undefined) {
    throw new ProjectRepositoryError('storage-unavailable', 'IndexedDB is not available in this browser.')
  }
  const now = options.now ?? (() => new Date())
  const id = options.id ?? makeId
  let databasePromise: Promise<IDBDatabase> | null = null
  let databaseRequiresReload = false

  function getDatabase(): Promise<IDBDatabase> {
    if (databaseRequiresReload) {
      throw new ProjectRepositoryError(
        'storage-unavailable',
        'Project storage was upgraded in another Tabelform tab. Refresh this page before continuing.',
      )
    }
    if (databasePromise === null) {
      const opening = openDatabase(factory, () => {
        databaseRequiresReload = true
        if (databasePromise === opening) databasePromise = null
      }).catch((error: unknown) => {
        if (databasePromise === opening) databasePromise = null
        throw error
      })
      databasePromise = opening
    }
    return databasePromise
  }

  async function withDatabase<T>(work: (database: IDBDatabase) => Promise<T>): Promise<T> {
    const activeTransaction: { current: IDBTransaction | null } = { current: null }
    try {
      const database = await getDatabase()
      // Track the operation's transaction so application-level validation failures also abort
      // queued writes. IndexedDB aborts on request errors, but not on exceptions thrown by our
      // async repository code after an earlier write request has already been queued.
      const trackedDatabase = new Proxy(database, {
        get(target, property) {
          if (property === 'transaction') {
            return (
              storeNames: string | string[],
              mode?: IDBTransactionMode,
              options?: IDBTransactionOptions,
            ) => {
              const transaction = target.transaction(storeNames, mode, options)
              activeTransaction.current = transaction
              return transaction
            }
          }
          const value: unknown = Reflect.get(target, property, target)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
      return await work(trackedDatabase)
    } catch (error) {
      try {
        activeTransaction.current?.abort()
      } catch {
        // A transaction that already completed or aborted cannot be aborted again.
      }
      throw mapProjectStorageError(error)
    }
  }

  async function getProjectInTransaction(
    store: IDBObjectStore,
    projectId: string,
  ): Promise<Project> {
    const value: unknown = await requestResult(store.get(projectId))
    if (value === undefined) {
      throw new ProjectRepositoryError('not-found', 'This project no longer exists.')
    }
    return requireProject(value, projectId)
  }

  return {
    async createProject(input) {
      return withDatabase(async (database) => {
        const timestamp = now().toISOString()
        const project = projectSchema.parse({
          schemaVersion: 1,
          id: id(),
          name: projectNameSchema.parse(input.name),
          description: input.description ?? '',
          createdAt: timestamp,
          updatedAt: timestamp,
          archivedAt: null,
          datasetIds: [],
          sourceFileIds: [],
        })
        const transaction = database.transaction([PROJECTS, ACTIVITY], 'readwrite')
        const done = transactionResult(transaction)
        transaction.objectStore(PROJECTS).add(project)
        transaction.objectStore(ACTIVITY).add({
          id: id(),
          projectId: project.id,
          kind: 'project-created',
          summary: 'Project created',
          createdAt: timestamp,
          sequence: await nextActivitySequence(transaction.objectStore(ACTIVITY), project.id),
          datasetId: null,
        })
        await done
        return project
      })
    },

    async listProjects(options = {}) {
      return withDatabase(async (database) => {
        const transaction = database.transaction(PROJECTS, 'readonly')
        const done = transactionResult(transaction)
        const values: unknown[] = await requestResult(transaction.objectStore(PROJECTS).getAll())
        await done
        const projects = values.map((value) => {
          const parsed = projectSchema.safeParse(value)
          if (!parsed.success) {
            throw new ProjectRepositoryError('invalid-record', 'Stored project data is invalid.')
          }
          return parsed.data
        })
        return projects
          .filter((project) => options.includeArchived === true || project.archivedAt === null)
          .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
      })
    },

    async getProject(projectId) {
      return withDatabase(async (database) => {
        const transaction = database.transaction(PROJECTS, 'readonly')
        const done = transactionResult(transaction)
        const value: unknown = await requestResult(transaction.objectStore(PROJECTS).get(projectId))
        await done
        if (value === undefined) return null
        return requireProject(value, projectId)
      })
    },

    async updateProject(projectId, patch) {
      return withDatabase(async (database) => {
        const transaction = database.transaction([PROJECTS, ACTIVITY], 'readwrite')
        const done = transactionResult(transaction)
        const projects = transaction.objectStore(PROJECTS)
        const current = await getProjectInTransaction(projects, projectId)
        const timestamp = now().toISOString()
        const next = projectSchema.parse({
          ...current,
          name: patch.name === undefined ? current.name : projectNameSchema.parse(patch.name),
          description: patch.description === undefined ? current.description : patch.description,
          updatedAt: timestamp,
        })
        projects.put(next)
        if (patch.name !== undefined || patch.description !== undefined) {
          transaction.objectStore(ACTIVITY).add({
            id: id(),
            projectId,
            kind: 'project-renamed',
            summary: 'Project details updated',
            createdAt: timestamp,
            sequence: await nextActivitySequence(transaction.objectStore(ACTIVITY), projectId),
            datasetId: null,
          })
        }
        await done
        return next
      })
    },

    async archiveProject(projectId) {
      return withDatabase(async (database) => {
        const transaction = database.transaction([PROJECTS, ACTIVITY], 'readwrite')
        const done = transactionResult(transaction)
        const projects = transaction.objectStore(PROJECTS)
        const current = await getProjectInTransaction(projects, projectId)
        const timestamp = now().toISOString()
        const next = projectSchema.parse({ ...current, archivedAt: timestamp, updatedAt: timestamp })
        projects.put(next)
        transaction.objectStore(ACTIVITY).add({
          id: id(),
          projectId,
          kind: 'project-archived',
          summary: 'Project archived',
          createdAt: timestamp,
          sequence: await nextActivitySequence(transaction.objectStore(ACTIVITY), projectId),
          datasetId: null,
        })
        await done
        return next
      })
    },

    async restoreProject(projectId) {
      return withDatabase(async (database) => {
        const transaction = database.transaction([PROJECTS, ACTIVITY], 'readwrite')
        const done = transactionResult(transaction)
        const projects = transaction.objectStore(PROJECTS)
        const current = await getProjectInTransaction(projects, projectId)
        if (current.archivedAt === null) {
          await done
          return current
        }
        const timestamp = now().toISOString()
        const next = projectSchema.parse({ ...current, archivedAt: null, updatedAt: timestamp })
        projects.put(next)
        transaction.objectStore(ACTIVITY).add({
          id: id(),
          projectId,
          kind: 'project-restored',
          summary: ACTIVITY_SUMMARIES['project-restored'],
          createdAt: timestamp,
          sequence: await nextActivitySequence(transaction.objectStore(ACTIVITY), projectId),
          datasetId: null,
        })
        await done
        return next
      })
    },

    async deleteProject(projectId) {
      return withDatabase(async (database) => {
        const transaction = database.transaction([PROJECTS, DATASETS, SOURCES, VERSIONS, ACTIVITY, RECIPES, EXCEL_WORKBOOKS], 'readwrite')
        const done = transactionResult(transaction)
        const projects = transaction.objectStore(PROJECTS)
        const current: unknown = await requestResult(projects.get(projectId))
        if (current === undefined) {
          await done
          return false
        }
        requireProject(current, projectId)
        const datasets = transaction.objectStore(DATASETS)
        const sources = transaction.objectStore(SOURCES)
        const activity = transaction.objectStore(ACTIVITY)
        const versions = transaction.objectStore(VERSIONS)
        const recipes = transaction.objectStore(RECIPES)
        const excelWorkbooks = transaction.objectStore(EXCEL_WORKBOOKS)
        const [datasetRows, sourceRows, versionRows, activityRows, recipeRows, excelWorkbookRows] = await Promise.all([
          requestResult(datasets.index('projectId').getAllKeys(projectId)),
          requestResult(sources.index('projectId').getAllKeys(projectId)),
          requestResult(versions.index('projectId').getAllKeys(projectId)),
          requestResult(activity.index('projectId').getAllKeys(projectId)),
          requestResult(recipes.index('projectId').getAllKeys(projectId)),
          requestResult(excelWorkbooks.index('projectId').getAllKeys(projectId)),
        ])
        for (const key of datasetRows) datasets.delete(key)
        for (const key of sourceRows) sources.delete(key)
        for (const key of versionRows) versions.delete(key)
        for (const key of activityRows) activity.delete(key)
        for (const key of recipeRows) recipes.delete(key)
        for (const key of excelWorkbookRows) excelWorkbooks.delete(key)
        projects.delete(projectId)
        await done
        return true
      })
    },

    async createProjectBackup(projectId) {
      const data = await withDatabase(async (database) => {
        const transaction = database.transaction([PROJECTS, DATASETS, SOURCES, VERSIONS, ACTIVITY, RECIPES, EXCEL_WORKBOOKS], 'readonly')
        const done = transactionResult(transaction)
        const projectValue: unknown = await requestResult(transaction.objectStore(PROJECTS).get(projectId))
        if (projectValue === undefined) {
          await done
          throw new ProjectRepositoryError('not-found', 'The project to back up no longer exists.')
        }
        const project = requireProject(projectValue, projectId)
        const [datasetRows, sourceRows, versionRows, activityRows, recipeRows, excelWorkbookRows] = await Promise.all([
          requestResult(transaction.objectStore(DATASETS).index('projectId').getAll(projectId)),
          requestResult(transaction.objectStore(SOURCES).index('projectId').getAll(projectId)),
          requestResult(transaction.objectStore(VERSIONS).index('projectId').getAll(projectId)),
          requestResult(transaction.objectStore(ACTIVITY).index('projectId').getAll(projectId)),
          requestResult(transaction.objectStore(RECIPES).index('projectId').getAll(projectId)),
          requestResult(transaction.objectStore(EXCEL_WORKBOOKS).index('projectId').getAll(projectId)),
        ])
        await done
        return {
          project,
          datasets: datasetRows.map((value) => requireDataset(value, (value as { id: string }).id)),
          sources: sourceRows.map((value) => requireSourceFile(value, (value as { id: string }).id)),
          versions: versionRows.map((value) => projectDatasetVersionSchema.parse(value)),
          activity: activityRows.map((value) => requireActivity(value)),
          recipes: recipeRows.map((value) => projectRecipeSchema.parse(value)),
          excelWorkbooks: excelWorkbookRows.map((value) => projectExcelWorkbookSchema.parse(value)),
        }
      })
      return buildProjectBackup(data)
    },

    async restoreProjectBackup(input) {
      const sourceProject = projectSchema.parse(input.project)
      const datasets = input.datasets.map((value) => projectDatasetSchema.parse(value))
      const sources = input.sources.map((value) => projectSourceFileSchema.parse(value))
      const versions = input.versions.map((value) => projectDatasetVersionSchema.parse(value))
      const activity = input.activity.map((value) => projectActivitySchema.parse(value))
      const recipes = (input.recipes ?? []).map((value) => projectRecipeSchema.parse(value))
      const excelWorkbooks = (input.excelWorkbooks ?? []).map((value) => projectExcelWorkbookSchema.parse(value))
      const sourceProjectId = sourceProject.id
      const datasetIds = new Set(datasets.map((value) => value.id))
      const sourceIds = new Set(sources.map((value) => value.id))
      const versionIds = new Set(versions.map((value) => value.id))
      if (
        datasets.some((value) => value.projectId !== sourceProjectId)
        || sources.some((value) => value.projectId !== sourceProjectId)
        || versions.some((value) => value.projectId !== sourceProjectId)
        || activity.some((value) => value.projectId !== sourceProjectId)
        || recipes.some((value) => value.projectId !== sourceProjectId)
        || excelWorkbooks.some((value) => (
          value.projectId !== sourceProjectId
          || !sourceIds.has(value.sourceFileId)
          || sources.find((source) => source.id === value.sourceFileId)?.detectedFormat !== 'xlsx'
          || sources.find((source) => source.id === value.sourceFileId)?.fileName !== value.workbook.fileName
          || value.worksheetDatasetLinks.some((link) => {
            const dataset = datasets.find((candidate) => candidate.id === link.datasetId)
            const currentVersion = dataset?.currentVersionId === undefined
              ? undefined
              : versions.find((candidate) => candidate.id === dataset.currentVersionId)
            return dataset === undefined
              || dataset.sourceFileId !== value.sourceFileId
              || currentVersion?.datasetId !== dataset.id
              || currentVersion.engine !== 'excel'
              || currentVersion.sourceFileId !== value.sourceFileId
          })
        ))
        || new Set(excelWorkbooks.map((value) => value.id)).size !== excelWorkbooks.length
        || new Set(excelWorkbooks.map((value) => value.sourceFileId)).size !== excelWorkbooks.length
        || new Set(recipes.map((value) => value.id)).size !== recipes.length
        || recipes.length > MAX_RECIPES
        || new Set(recipes.map((value) => value.recipe.name.toLowerCase())).size !== recipes.length
        || recipes.some((value) => new TextEncoder().encode(JSON.stringify(value.recipe)).byteLength > MAX_RECIPE_BYTES)
        || sourceProject.datasetIds.some((value) => !datasetIds.has(value))
        || sourceProject.sourceFileIds.some((value) => !sourceIds.has(value))
        || datasets.some((value) => (
          (value.sourceFileId !== null && !sourceIds.has(value.sourceFileId))
          || (value.parentDatasetId !== null && !datasetIds.has(value.parentDatasetId))
          || (value.currentVersionId !== undefined && !versionIds.has(value.currentVersionId))
        ))
        || versions.some((value) => (
          !datasetIds.has(value.datasetId)
          || (value.sourceFileId !== null && !sourceIds.has(value.sourceFileId))
          || (value.parentVersionId !== null && !versionIds.has(value.parentVersionId))
          || (value.restoredFromVersionId !== null && !versionIds.has(value.restoredFromVersionId))
        ))
      ) {
        throw new ProjectRepositoryError('invalid-record', 'The backup contains inconsistent project, dataset or version references.')
      }
      const sourcesById = new Map(sources.map((source) => [source.id, source]))
      for (const source of sources) {
        if (
          source.hashAlgorithm !== 'SHA-256'
          || source.contentHash === undefined
          || source.bytes.size !== source.sizeBytes
          || await calculateSourceHash(source.bytes) !== source.contentHash
        ) {
          throw new ProjectRepositoryError('invalid-record', 'A source file in the backup failed its integrity check.')
        }
      }
      for (const version of versions) {
        if (version.storageKind === 'source-reference') {
          const source = version.sourceFileId === null ? undefined : sourcesById.get(version.sourceFileId)
          if (source === undefined || source.contentHash !== version.contentHash) {
            throw new ProjectRepositoryError('invalid-record', 'A dataset version references a missing or mismatched original source file.')
          }
        }
        if (version.payload !== null && await calculateSourceHash(version.payload) !== version.contentHash) {
          throw new ProjectRepositoryError('invalid-record', 'A dataset snapshot in the backup failed its integrity check.')
        }
      }

      const timestamp = now().toISOString()
      const newProjectId = id()
      const datasetIdMap = new Map(datasets.map((value) => [value.id, id()]))
      const sourceIdMap = new Map(sources.map((value) => [value.id, id()]))
      const versionIdMap = new Map(versions.map((value) => [value.id, id()]))
      const activityIdMap = new Map(activity.map((value) => [value.id, id()]))
      const recipeIdMap = new Map(recipes.map((value) => [value.id, id()]))
      const excelWorkbookIdMap = new Map(excelWorkbooks.map((value) => [value.id, id()]))
      const restoredSources = sources.map((source) => projectSourceFileSchema.parse({
        ...source,
        id: sourceIdMap.get(source.id),
        projectId: newProjectId,
      }))
      const restoredDatasets = datasets.map((dataset) => projectDatasetSchema.parse({
        ...dataset,
        id: datasetIdMap.get(dataset.id),
        projectId: newProjectId,
        sourceFileId: dataset.sourceFileId === null ? null : sourceIdMap.get(dataset.sourceFileId),
        parentDatasetId: dataset.parentDatasetId === null ? null : datasetIdMap.get(dataset.parentDatasetId),
        ...(dataset.currentVersionId === undefined ? {} : { currentVersionId: versionIdMap.get(dataset.currentVersionId) }),
        updatedAt: timestamp,
      }))
      const restoredVersions = versions.map((version) => projectDatasetVersionSchema.parse({
        ...version,
        id: versionIdMap.get(version.id),
        projectId: newProjectId,
        datasetId: datasetIdMap.get(version.datasetId),
        sourceFileId: version.sourceFileId === null ? null : sourceIdMap.get(version.sourceFileId),
        parentVersionId: version.parentVersionId === null ? null : versionIdMap.get(version.parentVersionId),
        restoredFromVersionId: version.restoredFromVersionId === null ? null : versionIdMap.get(version.restoredFromVersionId),
      }))
      const restoredActivity = activity.map((item) => projectActivitySchema.parse({
        ...item,
        id: activityIdMap.get(item.id),
        projectId: newProjectId,
        datasetId: item.datasetId === null ? null : datasetIdMap.get(item.datasetId) ?? null,
      }))
      const restoredRecipes = recipes.map((record) => projectRecipeSchema.parse({
        ...record,
        id: recipeIdMap.get(record.id),
        projectId: newProjectId,
        recipe: { ...record.recipe, id: recipeIdMap.get(record.id) },
      }))
      const restoredExcelWorkbooks = excelWorkbooks.map((record) => {
        const nextWorkbookId = excelWorkbookIdMap.get(record.id)!
        const nextSourceFileId = sourceIdMap.get(record.sourceFileId)!
        return projectExcelWorkbookSchema.parse({
          ...record,
          id: nextWorkbookId,
          projectId: newProjectId,
          sourceFileId: nextSourceFileId,
          workbook: {
            ...record.workbook,
            id: nextWorkbookId,
            sourceFileId: nextSourceFileId,
          },
          worksheets: record.worksheets.map((sheet) => ({ ...sheet, workbookId: nextWorkbookId })),
          worksheetDatasetLinks: record.worksheetDatasetLinks.map((link) => ({
            ...link,
            datasetId: datasetIdMap.get(link.datasetId)!,
          })),
          createdAt: timestamp,
          updatedAt: timestamp,
        })
      })
      const restoredProject = projectSchema.parse({
        ...sourceProject,
        id: newProjectId,
        name: `Copy of ${sourceProject.name}`.slice(0, 80),
        createdAt: timestamp,
        updatedAt: timestamp,
        archivedAt: null,
        datasetIds: sourceProject.datasetIds.map((value) => datasetIdMap.get(value)),
        sourceFileIds: sourceProject.sourceFileIds.map((value) => sourceIdMap.get(value)),
      })

      return withDatabase(async (database) => {
        const transaction = database.transaction([PROJECTS, DATASETS, SOURCES, VERSIONS, ACTIVITY, RECIPES, EXCEL_WORKBOOKS], 'readwrite')
        const done = transactionResult(transaction)
        const projects = transaction.objectStore(PROJECTS)
        const datasetStore = transaction.objectStore(DATASETS)
        const sourceStore = transaction.objectStore(SOURCES)
        const versionStore = transaction.objectStore(VERSIONS)
        const activityStore = transaction.objectStore(ACTIVITY)
        const recipeStore = transaction.objectStore(RECIPES)
        const excelWorkbookStore = transaction.objectStore(EXCEL_WORKBOOKS)
        projects.add(restoredProject)
        for (const source of restoredSources) sourceStore.add(source)
        for (const dataset of restoredDatasets) datasetStore.add(dataset)
        for (const version of restoredVersions) versionStore.add(version)
        for (const item of restoredActivity) activityStore.add(item)
        for (const recipe of restoredRecipes) recipeStore.add(recipe)
        for (const workbook of restoredExcelWorkbooks) excelWorkbookStore.add(workbook)
        activityStore.add({
          id: id(),
          projectId: newProjectId,
          kind: 'project-restored-from-backup',
          summary: ACTIVITY_SUMMARIES['project-restored-from-backup'],
          createdAt: timestamp,
          sequence: await nextActivitySequence(activityStore, newProjectId),
          datasetId: null,
        })
        await done
        return restoredProject
      })
    },

    async createSourceFile(input) {
      if (!(input.bytes instanceof Blob) || input.bytes.size !== input.sizeBytes) {
        throw new ProjectRepositoryError('invalid-record', 'The original file bytes do not match the recorded size.')
      }
      const contentHash = await calculateSourceHash(input.bytes)
      return withDatabase(async (database) => {
        const transaction = database.transaction([PROJECTS, SOURCES, ACTIVITY], 'readwrite')
        const done = transactionResult(transaction)
        const projects = transaction.objectStore(PROJECTS)
        const project = await getProjectInTransaction(projects, input.projectId)
        if (project.archivedAt !== null) {
          throw new ProjectRepositoryError('conflict', 'Archived projects cannot receive new files.')
        }
        if (!(input.bytes instanceof Blob) || input.bytes.size !== input.sizeBytes) {
          throw new ProjectRepositoryError('invalid-record', 'The original file bytes do not match the recorded size.')
        }
        const timestamp = input.createdAt ?? now().toISOString()
        const source = projectSourceFileSchema.parse({ ...input, createdAt: timestamp, hashAlgorithm: 'SHA-256', contentHash })
        transaction.objectStore(SOURCES).add(source)
        projects.put(projectSchema.parse({
          ...project,
          sourceFileIds: [...new Set([...project.sourceFileIds, source.id])],
          updatedAt: timestamp,
        }))
        transaction.objectStore(ACTIVITY).add({
          id: id(),
          projectId: project.id,
          kind: 'source-imported',
          summary: 'Source file added to project',
          createdAt: timestamp,
          sequence: await nextActivitySequence(transaction.objectStore(ACTIVITY), project.id),
          datasetId: null,
        })
        await done
        return source
      })
    },


    async addImportedDataset(input) {
      if (!(input.bytes instanceof Blob)) {
        throw new ProjectRepositoryError('invalid-record', 'The original file bytes are not a valid Blob.')
      }
      const contentHash = await calculateSourceHash(input.bytes)
      return withDatabase(async (database) => {
        const transaction = database.transaction([PROJECTS, SOURCES, DATASETS, VERSIONS, ACTIVITY], 'readwrite')
        const done = transactionResult(transaction)
        const projects = transaction.objectStore(PROJECTS)
        const project = await getProjectInTransaction(projects, input.projectId)
        if (project.archivedAt !== null) {
          throw new ProjectRepositoryError('conflict', 'Archived projects cannot receive new files.')
        }
        if (!(input.bytes instanceof Blob)) {
          throw new ProjectRepositoryError('invalid-record', 'The original file bytes are not a valid Blob.')
        }
        const timestamp = now().toISOString()
        const sourceFileId = id()
        const versionId = id()
        const sourceFile = projectSourceFileSchema.parse({
          id: sourceFileId,
          projectId: project.id,
          fileName: input.fileName,
          mediaType: input.mediaType ?? 'text/csv',
          sizeBytes: input.bytes.size,
          createdAt: timestamp,
          detectedFormat: input.detectedFormat,
          hashAlgorithm: 'SHA-256',
          contentHash,
          bytes: input.bytes,
        })
        const dataset = projectDatasetSchema.parse({
          id: id(),
          projectId: project.id,
          name: input.fileName,
          sourceFileId: sourceFile.id,
          parentDatasetId: null,
          version: 1,
          currentVersionId: versionId,
          createdAt: timestamp,
          updatedAt: timestamp,
        })
        transaction.objectStore(SOURCES).add(sourceFile)
        transaction.objectStore(DATASETS).add(dataset)
        projects.put(projectSchema.parse({
          ...project,
          sourceFileIds: [...new Set([...project.sourceFileIds, sourceFile.id])],
          datasetIds: [...new Set([...project.datasetIds, dataset.id])],
          updatedAt: timestamp,
        }))
        const version = projectDatasetVersionSchema.parse({
          id: versionId,
          projectId: project.id,
          datasetId: dataset.id,
          version: 1,
          parentVersionId: null,
          sourceFileId: sourceFile.id,
          engine: input.detectedFormat === 'xlsx' ? 'excel' : 'csv',
          storageKind: 'source-reference',
          contentHash,
          payload: null,
          importSettings: input.importSettings,
          rowCount: input.rowCount,
          columnCount: input.columnCount,
          operationLog: [],
          restoredFromVersionId: null,
          createdAt: timestamp,
        })
        transaction.objectStore(VERSIONS).add(version)
        const activity = transaction.objectStore(ACTIVITY)
        const firstSequence = await nextActivitySequence(activity, project.id)
        activity.add({
          id: id(),
          projectId: project.id,
          kind: 'source-imported',
          summary: ACTIVITY_SUMMARIES['source-imported'],
          createdAt: timestamp,
          sequence: firstSequence,
          datasetId: dataset.id,
        })
        activity.add({
          id: id(),
          projectId: project.id,
          kind: 'dataset-created',
          summary: ACTIVITY_SUMMARIES['dataset-created'],
          createdAt: timestamp,
          sequence: firstSequence + 1,
          datasetId: dataset.id,
        })
        await done
        return { sourceFile, dataset }
      })
    },

    async addBatchProcessedDatasets(input) {
      if (!Array.isArray(input.items) || input.items.length === 0 || input.items.length > 20) {
        throw new ProjectRepositoryError('invalid-record', 'A batch project save must contain between 1 and 20 successful outputs.')
      }
      const prepared = input.items.map((item) => {
        if (!(item.payload instanceof Blob)) {
          throw new ProjectRepositoryError('invalid-record', 'Every batch output must be an immutable Blob snapshot.')
        }
        if (typeof item.name !== 'string' || item.name.trim().length === 0 || item.name.length > 255) {
          throw new ProjectRepositoryError('invalid-record', 'Every batch output must have a valid dataset name of at most 255 characters.')
        }
        if (!Number.isInteger(item.rowCount) || item.rowCount < 0 || !Number.isInteger(item.columnCount) || item.columnCount < 0) {
          throw new ProjectRepositoryError('invalid-record', 'Batch output row and column counts must be non-negative integers.')
        }
        return {
          ...item,
          name: item.name.trim(),
          operationLog: normalizeOperationLog(item.operationLog),
        }
      })
      const hashes: string[] = []
      for (const item of prepared) {
        hashes.push(await calculateSourceHash(item.payload))
      }
      return withDatabase(async (database) => {
        const transaction = database.transaction([PROJECTS, DATASETS, VERSIONS, ACTIVITY], 'readwrite')
        const done = transactionResult(transaction)
        const projects = transaction.objectStore(PROJECTS)
        const project = await getProjectInTransaction(projects, input.projectId)
        if (project.archivedAt !== null) {
          throw new ProjectRepositoryError('conflict', 'Archived projects cannot receive batch outputs.')
        }
        const datasets: ProjectDataset[] = []
        const versions: ProjectDatasetVersion[] = []
        const datasetStore = transaction.objectStore(DATASETS)
        const versionStore = transaction.objectStore(VERSIONS)
        const activityStore = transaction.objectStore(ACTIVITY)
        const timestamp = now().toISOString()
        const firstSequence = await nextActivitySequence(activityStore, project.id)

        for (const [index, item] of prepared.entries()) {
          const contentHash = hashes[index]
          if (contentHash === undefined) {
            throw new ProjectRepositoryError('invalid-record', 'A batch output hash could not be generated.')
          }
          const datasetId = id()
          const versionId = id()
          const dataset = projectDatasetSchema.parse({
            id: datasetId,
            projectId: project.id,
            name: item.name,
            sourceFileId: null,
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
            sourceFileId: null,
            engine: 'csv',
            storageKind: 'snapshot',
            contentHash,
            payload: item.payload,
            importSettings: item.importSettings,
            rowCount: item.rowCount,
            columnCount: item.columnCount,
            operationLog: item.operationLog,
            restoredFromVersionId: null,
            createdAt: timestamp,
          })
          datasetStore.add(dataset)
          versionStore.add(version)
          activityStore.add(projectActivitySchema.parse({
            id: id(),
            projectId: project.id,
            kind: 'dataset-created',
            summary: ACTIVITY_SUMMARIES['dataset-created'],
            createdAt: timestamp,
            sequence: firstSequence + index,
            datasetId,
          }))
          datasets.push(dataset)
          versions.push(version)
        }

        projects.put(projectSchema.parse({
          ...project,
          datasetIds: [...new Set([...project.datasetIds, ...datasets.map((dataset) => dataset.id)])],
          updatedAt: timestamp,
        }))
        activityStore.add(projectActivitySchema.parse({
          id: id(),
          projectId: project.id,
          kind: 'workflow-run',
          summary: 'Batch recipe saved ' + datasets.length + ' datasets',
          createdAt: timestamp,
          sequence: firstSequence + datasets.length,
          datasetId: null,
        }))
        await done
        return { datasets, versions }
      })
    },

    async getSourceFile(projectId, sourceFileId) {
      const source = await withDatabase(async (database) => {
        const transaction = database.transaction(SOURCES, 'readonly')
        const done = transactionResult(transaction)
        const value: unknown = await requestResult(transaction.objectStore(SOURCES).get(sourceFileId))
        await done
        if (value === undefined) return null
        const record = requireSourceFile(value, sourceFileId)
        return record.projectId === projectId ? record : null
      })
      if (source === null) return null
      if (source.contentHash !== undefined) {
        const actualHash = await calculateSourceHash(source.bytes)
        if (actualHash !== source.contentHash) {
          throw new ProjectRepositoryError(
            'invalid-record',
            'The stored original file failed its integrity check. It was not opened or changed.',
          )
        }
      }
      return source
    },

    async createDataset(input) {
      return withDatabase(async (database) => {
        const transaction = database.transaction([PROJECTS, DATASETS, SOURCES, ACTIVITY], 'readwrite')
        const done = transactionResult(transaction)
        const projects = transaction.objectStore(PROJECTS)
        const project = await getProjectInTransaction(projects, input.projectId)
        if (project.archivedAt !== null) {
          throw new ProjectRepositoryError('conflict', 'Archived projects cannot receive new datasets.')
        }
        if (input.sourceFileId !== null) {
          const source: unknown = await requestResult(transaction.objectStore(SOURCES).get(input.sourceFileId))
          if (source === undefined) {
            throw new ProjectRepositoryError('conflict', 'The source file does not belong to this project.')
          }
          const sourceFile = requireSourceFile(source, input.sourceFileId)
          if (sourceFile.projectId !== project.id) {
            throw new ProjectRepositoryError('conflict', 'The source file does not belong to this project.')
          }
        }
        if (input.parentDatasetId !== null) {
          const parent: unknown = await requestResult(transaction.objectStore(DATASETS).get(input.parentDatasetId))
          if (parent === undefined) {
            throw new ProjectRepositoryError('conflict', 'The parent dataset does not belong to this project.')
          }
          const parentDataset = requireDataset(parent, input.parentDatasetId)
          if (parentDataset.projectId !== project.id) {
            throw new ProjectRepositoryError('conflict', 'The parent dataset does not belong to this project.')
          }
        }
        const timestamp = input.createdAt ?? now().toISOString()
        const dataset = projectDatasetSchema.parse({ ...input, createdAt: timestamp, updatedAt: timestamp })
        transaction.objectStore(DATASETS).add(dataset)
        projects.put(projectSchema.parse({
          ...project,
          datasetIds: [...new Set([...project.datasetIds, dataset.id])],
          updatedAt: timestamp,
        }))
        transaction.objectStore(ACTIVITY).add({
          id: id(),
          projectId: project.id,
          kind: 'dataset-created',
          summary: 'Dataset added to project',
          createdAt: timestamp,
          sequence: await nextActivitySequence(transaction.objectStore(ACTIVITY), project.id),
          datasetId: dataset.id,
        })
        await done
        return dataset
      })
    },

    async listDatasets(projectId) {
      return withDatabase(async (database) => {
        const transaction = database.transaction(DATASETS, 'readonly')
        const done = transactionResult(transaction)
        const values: unknown[] = await requestResult(
          transaction.objectStore(DATASETS).index('projectId').getAll(projectId),
        )
        await done
        return values.map((value) => {
          const raw = value as { id?: unknown }
          return requireDataset(value, typeof raw.id === 'string' ? raw.id : '')
        }).sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      })
    },

    async listDatasetVersions(projectId, datasetId) {
      const initial = await withDatabase(async (database) => {
        const transaction = database.transaction([DATASETS, SOURCES, VERSIONS], 'readonly')
        const done = transactionResult(transaction)
        const datasetValue: unknown = await requestResult(transaction.objectStore(DATASETS).get(datasetId))
        if (datasetValue === undefined) { await done; return null }
        const dataset = requireDataset(datasetValue, datasetId)
        if (dataset.projectId !== projectId) { await done; return null }
        const values: unknown[] = await requestResult(transaction.objectStore(VERSIONS).index('projectDataset').getAll([projectId, datasetId]))
        const sourceValue: unknown = dataset.sourceFileId === null
          ? undefined
          : await requestResult(transaction.objectStore(SOURCES).get(dataset.sourceFileId))
        await done
        return {
          dataset,
          versions: values.map((value) => projectDatasetVersionSchema.parse(value)),
          source: sourceValue === undefined || dataset.sourceFileId === null
            ? null
            : requireSourceFile(sourceValue, dataset.sourceFileId),
        }
      })
      if (initial === null) return []
      if (initial.versions.length > 0) {
        return initial.versions.sort((left, right) => right.version - left.version)
      }
      if (initial.source === null) return []

      // Batch 2 records predate dataset version rows. Create a source-reference v1 lazily;
      // import settings and dimensions remain null because they were never persisted.
      if (initial.source.bytes.size !== initial.source.sizeBytes) {
        throw new ProjectRepositoryError(
          'invalid-record',
          'The legacy source file size does not match its stored metadata. It cannot be safely migrated or reopened.',
        )
      }
      const contentHash = initial.source.contentHash ?? await calculateSourceHash(initial.source.bytes)
      return withDatabase(async (database) => {
        const transaction = database.transaction([DATASETS, SOURCES, VERSIONS], 'readwrite')
        const done = transactionResult(transaction)
        const datasets = transaction.objectStore(DATASETS)
        const sources = transaction.objectStore(SOURCES)
        const versions = transaction.objectStore(VERSIONS)
        const currentValue: unknown = await requestResult(datasets.get(datasetId))
        if (currentValue === undefined) { await done; return [] }
        const current = requireDataset(currentValue, datasetId)
        if (current.projectId !== projectId) { await done; return [] }
        const existing: unknown[] = await requestResult(versions.index('projectDataset').getAll([projectId, datasetId]))
        if (existing.length > 0) {
          await done
          return existing.map((value) => projectDatasetVersionSchema.parse(value))
            .sort((left, right) => right.version - left.version)
        }
        if (current.sourceFileId === null) { await done; return [] }
        const sourceValue: unknown = await requestResult(sources.get(current.sourceFileId))
        if (sourceValue === undefined) { await done; return [] }
        const source = requireSourceFile(sourceValue, current.sourceFileId)
        if (source.bytes.size !== source.sizeBytes) {
          throw new ProjectRepositoryError(
            'invalid-record',
            'The legacy source file size changed during migration. No version record was created.',
          )
        }
        if (source.contentHash !== undefined && source.contentHash !== contentHash) {
          throw new ProjectRepositoryError('invalid-record', 'The original source file changed while its version record was being created.')
        }
        const detectedFormat = source.detectedFormat ?? 'csv'
        const migratedSource = {
          ...source,
          detectedFormat,
          hashAlgorithm: 'SHA-256' as const,
          contentHash,
        }
        sources.put(migratedSource)
        const version = projectDatasetVersionSchema.parse({
          id: id(),
          projectId,
          datasetId,
          version: current.version,
          parentVersionId: null,
          sourceFileId: source.id,
          engine: detectedFormat === 'xlsx' ? 'excel' : 'csv',
          storageKind: 'source-reference',
          contentHash,
          payload: null,
          importSettings: null,
          rowCount: null,
          columnCount: null,
          operationLog: [],
          restoredFromVersionId: null,
          createdAt: current.createdAt,
        })
        versions.add(version)
        datasets.put({ ...current, currentVersionId: version.id })
        await done
        return [version]
      })
    },

    async getDatasetVersion(projectId, datasetId, versionId) {
      return withDatabase(async (database) => {
        const transaction = database.transaction(VERSIONS, 'readonly')
        const done = transactionResult(transaction)
        const value: unknown = await requestResult(transaction.objectStore(VERSIONS).get(versionId))
        await done
        if (value === undefined) return null
        const version = projectDatasetVersionSchema.parse(value)
        return version.projectId === projectId && version.datasetId === datasetId ? version : null
      })
    },

    async createDatasetVersion(input) {
      if (!(input.payload instanceof Blob)) {
        throw new ProjectRepositoryError('invalid-record', 'A dataset version requires an immutable Blob snapshot.')
      }
      const contentHash = await calculateSourceHash(input.payload)
      const operationLog = normalizeOperationLog(input.operationLog)
      return withDatabase(async (database) => {
        const transaction = database.transaction([PROJECTS, DATASETS, VERSIONS, ACTIVITY], 'readwrite')
        const done = transactionResult(transaction)
        const project = await getProjectInTransaction(transaction.objectStore(PROJECTS), input.projectId)
        if (project.archivedAt !== null) {
          throw new ProjectRepositoryError('conflict', 'Archived projects cannot receive new dataset versions.')
        }
        const datasets = transaction.objectStore(DATASETS)
        const versions = transaction.objectStore(VERSIONS)
        const datasetValue: unknown = await requestResult(datasets.get(input.datasetId))
        const parentValue: unknown = await requestResult(versions.get(input.parentVersionId))
        if (datasetValue === undefined || parentValue === undefined) {
          throw new ProjectRepositoryError('not-found', 'The dataset or parent version could not be found.')
        }
        const dataset = requireDataset(datasetValue, input.datasetId)
        const parent = projectDatasetVersionSchema.parse(parentValue)
        if (
          dataset.projectId !== input.projectId
          || parent.projectId !== input.projectId
          || parent.datasetId !== input.datasetId
        ) {
          throw new ProjectRepositoryError('conflict', 'The parent version does not belong to this project and dataset.')
        }
        if (dataset.currentVersionId !== parent.id) {
          throw new ProjectRepositoryError('conflict', 'The dataset changed since this operation began. Reopen the latest version before saving.')
        }
        if (parent.engine !== input.engine) {
          throw new ProjectRepositoryError('conflict', 'A dataset version cannot change its engine type.')
        }
        const timestamp = now().toISOString()
        const nextVersion = dataset.version + 1
        const version = projectDatasetVersionSchema.parse({
          id: id(),
          projectId: input.projectId,
          datasetId: input.datasetId,
          version: nextVersion,
          parentVersionId: parent.id,
          sourceFileId: parent.sourceFileId,
          engine: input.engine,
          storageKind: 'snapshot',
          contentHash,
          payload: input.payload,
          importSettings: input.importSettings === undefined ? parent.importSettings : input.importSettings,
          rowCount: input.rowCount,
          columnCount: input.columnCount,
          operationLog,
          restoredFromVersionId: null,
          createdAt: timestamp,
        })
        versions.add(version)
        datasets.put(projectDatasetSchema.parse({
          ...dataset,
          version: nextVersion,
          currentVersionId: version.id,
          updatedAt: timestamp,
        }))
        const activity = transaction.objectStore(ACTIVITY)
        activity.add({
          id: id(),
          projectId: input.projectId,
          kind: 'dataset-version-created',
          summary: ACTIVITY_SUMMARIES['dataset-version-created'],
          createdAt: timestamp,
          sequence: await nextActivitySequence(activity, input.projectId),
          datasetId: input.datasetId,
        })
        await done
        return version
      })
    },

    async restoreDatasetVersion(projectId, datasetId, versionId) {
      return withDatabase(async (database) => {
        const transaction = database.transaction([PROJECTS, DATASETS, VERSIONS, ACTIVITY], 'readwrite')
        const done = transactionResult(transaction)
        const project = await getProjectInTransaction(transaction.objectStore(PROJECTS), projectId)
        if (project.archivedAt !== null) {
          throw new ProjectRepositoryError('conflict', 'Archived projects cannot restore dataset versions.')
        }
        const datasets = transaction.objectStore(DATASETS)
        const versions = transaction.objectStore(VERSIONS)
        const datasetValue: unknown = await requestResult(datasets.get(datasetId))
        const targetValue: unknown = await requestResult(versions.get(versionId))
        if (datasetValue === undefined || targetValue === undefined) {
          throw new ProjectRepositoryError('not-found', 'The dataset version could not be found.')
        }
        const dataset = requireDataset(datasetValue, datasetId)
        const target = projectDatasetVersionSchema.parse(targetValue)
        if (dataset.projectId !== projectId || target.projectId !== projectId || target.datasetId !== datasetId) {
          throw new ProjectRepositoryError('conflict', 'The dataset version does not belong to this project.')
        }
        const timestamp = now().toISOString()
        const nextVersion = dataset.version + 1
        const restored = projectDatasetVersionSchema.parse({
          ...target,
          id: id(),
          version: nextVersion,
          parentVersionId: dataset.currentVersionId ?? target.id,
          restoredFromVersionId: target.id,
          createdAt: timestamp,
        })
        versions.add(restored)
        datasets.put(projectDatasetSchema.parse({
          ...dataset,
          version: nextVersion,
          currentVersionId: restored.id,
          updatedAt: timestamp,
        }))
        transaction.objectStore(ACTIVITY).add({
          id: id(),
          projectId,
          kind: 'dataset-version-restored',
          summary: ACTIVITY_SUMMARIES['dataset-version-restored'],
          createdAt: timestamp,
          sequence: await nextActivitySequence(transaction.objectStore(ACTIVITY), projectId),
          datasetId,
        })
        await done
        return restored
      })
    },

    async branchDatasetVersion(projectId, datasetId, versionId, name) {
      return withDatabase(async (database) => {
        const transaction = database.transaction([PROJECTS, DATASETS, VERSIONS, ACTIVITY], 'readwrite')
        const done = transactionResult(transaction)
        const projects = transaction.objectStore(PROJECTS)
        const project = await getProjectInTransaction(projects, projectId)
        if (project.archivedAt !== null) {
          throw new ProjectRepositoryError('conflict', 'Archived projects cannot create dataset branches.')
        }
        const datasets = transaction.objectStore(DATASETS)
        const versions = transaction.objectStore(VERSIONS)
        const sourceDatasetValue: unknown = await requestResult(datasets.get(datasetId))
        const sourceVersionValue: unknown = await requestResult(versions.get(versionId))
        if (sourceDatasetValue === undefined || sourceVersionValue === undefined) {
          throw new ProjectRepositoryError('not-found', 'The dataset version could not be found.')
        }
        const sourceDataset = requireDataset(sourceDatasetValue, datasetId)
        const sourceVersion = projectDatasetVersionSchema.parse(sourceVersionValue)
        if (sourceDataset.projectId !== projectId || sourceVersion.projectId !== projectId || sourceVersion.datasetId !== datasetId) {
          throw new ProjectRepositoryError('conflict', 'The selected version does not belong to this project.')
        }
        const timestamp = now().toISOString()
        const branchId = id()
        const branchVersionId = id()
        const branch = projectDatasetSchema.parse({
          id: branchId,
          projectId,
          name,
          sourceFileId: sourceVersion.sourceFileId,
          parentDatasetId: datasetId,
          version: 1,
          currentVersionId: branchVersionId,
          createdAt: timestamp,
          updatedAt: timestamp,
        })
        const branchVersion = projectDatasetVersionSchema.parse({
          ...sourceVersion,
          id: branchVersionId,
          datasetId: branchId,
          version: 1,
          parentVersionId: sourceVersion.id,
          restoredFromVersionId: null,
          createdAt: timestamp,
        })
        datasets.add(branch)
        versions.add(branchVersion)
        projects.put(projectSchema.parse({
          ...project,
          datasetIds: [...new Set([...project.datasetIds, branch.id])],
          updatedAt: timestamp,
        }))
        transaction.objectStore(ACTIVITY).add({
          id: id(),
          projectId,
          kind: 'dataset-created',
          summary: ACTIVITY_SUMMARIES['dataset-created'],
          createdAt: timestamp,
          sequence: await nextActivitySequence(transaction.objectStore(ACTIVITY), projectId),
          datasetId: branch.id,
        })
        await done
        return branch
      })
    },

    async listProjectRecipes(projectId) {
      return withDatabase(async (database) => {
        const transaction = database.transaction(RECIPES, 'readonly')
        const done = transactionResult(transaction)
        const values: unknown[] = await requestResult(
          transaction.objectStore(RECIPES).index('projectId').getAll(projectId),
        )
        await done
        return values.map((value) => projectRecipeSchema.parse(value))
          .sort((left, right) => left.recipe.name.localeCompare(right.recipe.name))
      })
    },

    async getProjectRecipe(projectId, recipeId) {
      return withDatabase(async (database) => {
        const transaction = database.transaction(RECIPES, 'readonly')
        const done = transactionResult(transaction)
        const value: unknown = await requestResult(transaction.objectStore(RECIPES).get(recipeId))
        await done
        if (value === undefined) return null
        const record = projectRecipeSchema.parse(value)
        return record.projectId === projectId ? record : null
      })
    },

    async saveProjectRecipe(projectId, recipeInput) {
      return withDatabase(async (database) => {
        const parsed = recipeSchema.safeParse(recipeInput)
        if (!parsed.success) {
          throw new ProjectRepositoryError('invalid-record', 'The recipe is invalid and was not saved.')
        }
        const recipe = parsed.data
        if (new TextEncoder().encode(JSON.stringify(recipe)).byteLength > MAX_RECIPE_BYTES) {
          throw new ProjectRepositoryError('invalid-record', 'This recipe is larger than 100 KiB and was not saved.')
        }
        const transaction = database.transaction([PROJECTS, RECIPES], 'readwrite')
        const done = transactionResult(transaction)
        const project = await getProjectInTransaction(transaction.objectStore(PROJECTS), projectId)
        if (project.archivedAt !== null) {
          throw new ProjectRepositoryError('conflict', 'Archived projects cannot receive new recipes.')
        }
        const recipes = transaction.objectStore(RECIPES)
        const [existingValue, values] = await Promise.all([
          requestResult(recipes.get(recipe.id)),
          requestResult(recipes.index('projectId').getAll(projectId)),
        ])
        const existing = existingValue === undefined ? null : projectRecipeSchema.parse(existingValue)
        if (existing !== null && existing.projectId !== projectId) {
          throw new ProjectRepositoryError('conflict', 'A recipe with this identifier already belongs to another project.')
        }
        if (existing === null && values.length >= MAX_RECIPES) {
          throw new ProjectRepositoryError('conflict', `A project can store up to ${MAX_RECIPES} recipes.`)
        }
        for (const value of values) {
          const candidate = projectRecipeSchema.parse(value)
          if (candidate.id !== recipe.id && candidate.recipe.name.toLowerCase() === recipe.name.toLowerCase()) {
            throw new ProjectRepositoryError('conflict', `A recipe named "${recipe.name}" already exists in this project.`)
          }
        }
        const record = projectRecipeSchema.parse({ id: recipe.id, projectId, recipe })
        recipes.put(record)
        await done
        return record
      })
    },

    async renameProjectRecipe(projectId, recipeId, name) {
      return withDatabase(async (database) => {
        const parsedName = recipeNameSchema.safeParse(name)
        if (!parsedName.success) {
          throw new ProjectRepositoryError('invalid-record', 'Recipe names must be between 1 and 80 characters after trimming.')
        }
        const transaction = database.transaction([PROJECTS, RECIPES], 'readwrite')
        const done = transactionResult(transaction)
        const project = await getProjectInTransaction(transaction.objectStore(PROJECTS), projectId)
        if (project.archivedAt !== null) {
          throw new ProjectRepositoryError('conflict', 'Archived projects cannot rename recipes.')
        }
        const recipes = transaction.objectStore(RECIPES)
        const value: unknown = await requestResult(recipes.get(recipeId))
        if (value === undefined) throw new ProjectRepositoryError('not-found', 'The project recipe could not be found.')
        const current = projectRecipeSchema.parse(value)
        if (current.projectId !== projectId) throw new ProjectRepositoryError('not-found', 'The project recipe could not be found.')
        const others: unknown[] = await requestResult(recipes.index('projectId').getAll(projectId))
        if (others.some((item) => {
          const candidate = projectRecipeSchema.parse(item)
          return candidate.id !== recipeId && candidate.recipe.name.toLowerCase() === parsedName.data.toLowerCase()
        })) {
          throw new ProjectRepositoryError('conflict', `A recipe named "${parsedName.data}" already exists in this project.`)
        }
        const updated = projectRecipeSchema.parse({
          ...current,
          recipe: renameRecipe(current.recipe, parsedName.data, { now }),
        })
        recipes.put(updated)
        await done
        return updated
      })
    },

    async removeProjectRecipe(projectId, recipeId) {
      return withDatabase(async (database) => {
        const transaction = database.transaction([PROJECTS, RECIPES], 'readwrite')
        const done = transactionResult(transaction)
        const project = await getProjectInTransaction(transaction.objectStore(PROJECTS), projectId)
        if (project.archivedAt !== null) {
          throw new ProjectRepositoryError('conflict', 'Archived projects cannot remove recipes.')
        }
        const recipes = transaction.objectStore(RECIPES)
        const value: unknown = await requestResult(recipes.get(recipeId))
        if (value === undefined) { await done; return false }
        const record = projectRecipeSchema.parse(value)
        if (record.projectId !== projectId) { await done; return false }
        recipes.delete(recipeId)
        await done
        return true
      })
    },

    async removeDatasetReference(projectId, datasetId) {
      return withDatabase(async (database) => {
        const transaction = database.transaction([PROJECTS, DATASETS, VERSIONS, ACTIVITY, EXCEL_WORKBOOKS], 'readwrite')
        const done = transactionResult(transaction)
        const projects = transaction.objectStore(PROJECTS)
        const project = await getProjectInTransaction(projects, projectId)
        const datasets = transaction.objectStore(DATASETS)
        const value: unknown = await requestResult(datasets.get(datasetId))
        if (value === undefined) {
          await done
          return false
        }
        const targetDataset = requireDataset(value, datasetId)
        if (targetDataset.projectId !== projectId) {
          await done
          return false
        }
        const projectDatasets: unknown[] = await requestResult(datasets.index('projectId').getAll(projectId))
        const hasChildren = projectDatasets.some((candidate) => {
          const raw = candidate as { id?: unknown }
          const child = requireDataset(candidate, typeof raw.id === 'string' ? raw.id : '')
          return child.id !== datasetId && child.parentDatasetId === datasetId
        })
        if (hasChildren) {
          throw new ProjectRepositoryError(
            'conflict',
            'Remove derived datasets before removing their parent dataset.',
          )
        }
        datasets.delete(datasetId)
        const excelWorkbooks = transaction.objectStore(EXCEL_WORKBOOKS)
        const workbookRows: unknown[] = await requestResult(excelWorkbooks.index('projectId').getAll(projectId))
        for (const rawWorkbook of workbookRows) {
          const workbook = projectExcelWorkbookSchema.parse(rawWorkbook)
          const links = workbook.worksheetDatasetLinks.filter((link) => link.datasetId !== datasetId)
          if (links.length === workbook.worksheetDatasetLinks.length) continue
          if (links.length === 0) {
            excelWorkbooks.delete(workbook.id)
            continue
          }
          const selectedWorksheetIds = links.map((link) => link.worksheetId)
          excelWorkbooks.put(projectExcelWorkbookSchema.parse({
            ...workbook,
            selectedWorksheetIds,
            worksheetHeaderRows: workbook.worksheetHeaderRows.filter((item) => selectedWorksheetIds.includes(item.worksheetId)),
            worksheetDatasetLinks: links,
            updatedAt: now().toISOString(),
          }))
        }
        const versions = transaction.objectStore(VERSIONS)
        const versionKeys = await requestResult(versions.index('projectDataset').getAllKeys([projectId, datasetId]))
        for (const key of versionKeys) versions.delete(key)
        const timestamp = now().toISOString()
        projects.put(projectSchema.parse({
          ...project,
          datasetIds: project.datasetIds.filter((existing) => existing !== datasetId),
          updatedAt: timestamp,
        }))
        transaction.objectStore(ACTIVITY).add({
          id: id(),
          projectId,
          kind: 'dataset-removed',
          summary: 'Dataset removed from project',
          createdAt: timestamp,
          sequence: await nextActivitySequence(transaction.objectStore(ACTIVITY), projectId),
          datasetId,
        })
        await done
        return true
      })
    },

    async addActivity(input) {
      return withDatabase(async (database) => {
        const transaction = database.transaction([PROJECTS, DATASETS, ACTIVITY], 'readwrite')
        const done = transactionResult(transaction)
        const project = await getProjectInTransaction(transaction.objectStore(PROJECTS), input.projectId)
        if (input.datasetId != null) {
          const dataset: unknown = await requestResult(transaction.objectStore(DATASETS).get(input.datasetId))
          if (dataset === undefined) {
            throw new ProjectRepositoryError('conflict', 'The dataset does not belong to this project.')
          }
          const projectDataset = requireDataset(dataset, input.datasetId)
          if (projectDataset.projectId !== project.id) {
            throw new ProjectRepositoryError('conflict', 'The dataset does not belong to this project.')
          }
        }
        const activity = projectActivitySchema.parse({
          id: id(),
          projectId: project.id,
          kind: input.kind,
          summary: ACTIVITY_SUMMARIES[input.kind],
          createdAt: now().toISOString(),
          sequence: await nextActivitySequence(transaction.objectStore(ACTIVITY), project.id),
          datasetId: input.datasetId ?? null,
        })
        transaction.objectStore(ACTIVITY).add(activity)
        await done
        return activity
      })
    },

    async listActivity(projectId, limit = 20) {
      return withDatabase(async (database) => {
        const transaction = database.transaction(ACTIVITY, 'readonly')
        const done = transactionResult(transaction)
        const values: unknown[] = await requestResult(
          transaction.objectStore(ACTIVITY).index('projectId').getAll(projectId),
        )
        await done
        return values
          .map((value) => requireActivity(value))
          .sort((left, right) =>
            right.sequence - left.sequence
            || right.createdAt.localeCompare(left.createdAt)
            || right.id.localeCompare(left.id),
          )
          .slice(0, Math.max(0, Math.min(100, Math.floor(limit))))
      })
    },
  }
}
