import { preflightImport, type CompatibilityResult } from './compatibility.ts'
import type { Recipe } from '../schemas/recipe.ts'
import type { ApplyOperationsResult } from '../operations/types.ts'
import type { Delimiter, ImportResult } from '../types.ts'

export interface BatchFileSource<T> {
  id: string
  fileName: string
  source: T
}

export type BatchPreflightStatus = 'compatible' | 'blocked' | 'import-failed'
export type BatchOutputStatus = 'success' | 'blocked' | 'import-failed' | 'failed'

export interface BatchPreflightEntry<T> extends BatchFileSource<T> {
  status: BatchPreflightStatus
  compatibility: CompatibilityResult | null
  warnings: string[]
  errors: string[]
}

export interface BatchOutputEntry<T> extends BatchFileSource<T> {
  status: BatchOutputStatus
  compatibility: CompatibilityResult | null
  warnings: string[]
  errors: string[]
  outputBytes?: Uint8Array
  rowCount?: number
  columnCount?: number
  outputDelimiter?: Delimiter
}

export interface BatchProgress {
  completed: number
  total: number
  fileId: string
  fileName: string
  status: string
}

export interface BatchPreflightSummary<T> {
  entries: BatchPreflightEntry<T>[]
  completed: number
  total: number
  cancelled: boolean
}

export interface BatchRunSummary<T> {
  entries: BatchOutputEntry<T>[]
  completed: number
  total: number
  cancelled: boolean
}

type ImportedSuccess = Extract<ImportResult, { ok: true }>
type AppliedSuccess = Extract<ApplyOperationsResult, { ok: true }>

export type BatchImportFile<T> = (
  file: BatchFileSource<T>,
  recipe: Recipe,
) => Promise<ImportResult>

export type BatchApplyFile<T> = (
  file: BatchFileSource<T>,
  recipe: Recipe,
  imported: ImportedSuccess,
) => Promise<ApplyOperationsResult>

export type BatchExportFile<T> = (
  file: BatchFileSource<T>,
  recipe: Recipe,
  imported: ImportedSuccess,
  applied: AppliedSuccess,
) => { bytes: Uint8Array; rowCount: number; columnCount: number; warnings?: string[] }

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'The file could not be processed.'
}

function compatibilityWarnings(result: CompatibilityResult): string[] {
  return result.warnings.map(warning => warning.message)
}

function compatibilityErrors(result: CompatibilityResult): string[] {
  return result.blocking.map(blocking => blocking.message)
}

function operationErrors(result: Extract<ApplyOperationsResult, { ok: false }>): string[] {
  return result.errors.map(error => 'Step ' + (error.stepIndex + 1) + ': ' + error.message)
}

/**
 * Import and validate every file without applying any recipe operations.
 * The caller controls cancellation between files and receives independent outcomes.
 */
export async function preflightRecipeBatch<T>(
  recipe: Recipe,
  files: readonly BatchFileSource<T>[],
  importFile: BatchImportFile<T>,
  options: {
    shouldCancel?: () => boolean
    onProgress?: (progress: BatchProgress) => void
  } = {},
): Promise<BatchPreflightSummary<T>> {
  const entries: BatchPreflightEntry<T>[] = []
  let completed = 0
  for (const file of files) {
    if (options.shouldCancel?.() === true) break
    let entry: BatchPreflightEntry<T>
    try {
      const imported = await importFile(file, recipe)
      const compatibility = preflightImport(recipe, imported)
      entry = {
        ...file,
        status: !imported.ok ? 'import-failed' : compatibility.status,
        compatibility,
        warnings: compatibilityWarnings(compatibility),
        errors: imported.ok ? compatibilityErrors(compatibility) : imported.errors.map(error => error.message),
      }
    } catch (error) {
      entry = {
        ...file,
        status: 'import-failed',
        compatibility: null,
        warnings: [],
        errors: [errorMessage(error)],
      }
    }
    entries.push(entry)
    completed += 1
    options.onProgress?.({ completed, total: files.length, fileId: file.id, fileName: file.fileName, status: entry.status })
  }
  return { entries, completed, total: files.length, cancelled: options.shouldCancel?.() === true }
}

/**
 * Re-imports and revalidates compatible files before applying the recipe.
 * Each file is isolated; a failure never discards earlier successful outputs.
 */
export async function runRecipeBatch<T>(
  recipe: Recipe,
  preflightEntries: readonly BatchPreflightEntry<T>[],
  importFile: BatchImportFile<T>,
  applyFile: BatchApplyFile<T>,
  exportFile: BatchExportFile<T>,
  options: {
    shouldCancel?: () => boolean
    onProgress?: (progress: BatchProgress) => void
  } = {},
): Promise<BatchRunSummary<T>> {
  const candidates = preflightEntries.filter(entry => entry.status === 'compatible')
  const entries: BatchOutputEntry<T>[] = []
  let completed = 0
  for (const file of candidates) {
    if (options.shouldCancel?.() === true) break
    let entry: BatchOutputEntry<T>
    try {
      const imported = await importFile(file, recipe)
      const compatibility = preflightImport(recipe, imported)
      if (!imported.ok) {
        entry = {
          ...file,
          status: 'import-failed',
          compatibility,
          warnings: compatibilityWarnings(compatibility),
          errors: imported.errors.map(error => error.message),
        }
      } else if (compatibility.status === 'blocked') {
        entry = {
          ...file,
          status: 'blocked',
          compatibility,
          warnings: compatibilityWarnings(compatibility),
          errors: compatibilityErrors(compatibility),
        }
      } else {
        const applied = await applyFile(file, recipe, imported)
        if (!applied.ok) {
          entry = {
            ...file,
            status: 'failed',
            compatibility,
            warnings: compatibilityWarnings(compatibility),
            errors: operationErrors(applied),
          }
        } else {
          const exported = exportFile(file, recipe, imported, applied)
          entry = {
            ...file,
            status: 'success',
            compatibility,
            warnings: [...compatibilityWarnings(compatibility), ...(exported.warnings ?? [])],
            errors: [],
            outputBytes: exported.bytes,
            outputDelimiter: imported.settingsUsed.delimiter,
            rowCount: exported.rowCount,
            columnCount: exported.columnCount,
          }
        }
      }
    } catch (error) {
      entry = {
        ...file,
        status: 'failed',
        compatibility: null,
        warnings: [],
        errors: [errorMessage(error)],
      }
    }
    entries.push(entry)
    completed += 1
    options.onProgress?.({ completed, total: candidates.length, fileId: file.id, fileName: file.fileName, status: entry.status })
  }
  return { entries, completed, total: candidates.length, cancelled: options.shouldCancel?.() === true }
}
