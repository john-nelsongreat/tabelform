import { createExportFile, createExportSummary } from '../core/export/result'
import type { ExportAnalysisResult, ExportFileResult } from '../core/export/result'
import type { XlsxWriterResult } from '../core/export/xlsx-result'
import { importCsv } from '../core/import/import-csv'
import { applyOperations, previewStep } from '../core/operations/applyOperations'
import type { ApplyOperationsResult, PreviewStepResult } from '../core/operations/types'
import type { Dataset, ImportResult } from '../core/types'
import type {
  AnalyzeExportInput,
  ApplyInput,
  CommitStagedInput,
  ComputeEngine,
  ExportCsvInput,
  ExportXlsxInput,
  ImportInput,
  PreviewInput,
  ProjectReplayInput,
} from './compute-engine'

interface DatasetSlot {
  revision: number
  dataset: Dataset
}

const MISSING_STAGED = 'The staged import is not available for this revision.'

/** The same pure core functions the app always used, behind the engine interface. */
export class MainThreadEngine implements ComputeEngine {
  private staged: DatasetSlot | null = null

  import(input: ImportInput): Promise<ImportResult> {
    return Promise.resolve(importCsv(input.bytes, input.settings))
  }

  apply(input: ApplyInput): Promise<ApplyOperationsResult> {
    return Promise.resolve(applyOperations(input.dataset, input.operations))
  }

  preview(input: PreviewInput): Promise<PreviewStepResult> {
    return Promise.resolve(this.previewNow(input))
  }

  previewNow(input: PreviewInput): PreviewStepResult {
    return previewStep(input.dataset, input.operations, input.candidate)
  }

  analyzeExport(input: AnalyzeExportInput): Promise<ExportAnalysisResult> {
    const applied = applyOperations(input.dataset, input.operations)
    return Promise.resolve(
      applied.ok
        ? { ok: true, summary: createExportSummary(applied.dataset, applied.rowSources) }
        : { ok: false, errors: applied.errors },
    )
  }

  exportCsv(input: ExportCsvInput): Promise<ExportFileResult> {
    const applied = applyOperations(input.dataset, input.operations)
    return Promise.resolve(
      applied.ok
        ? createExportFile(applied.dataset, applied.rowSources, input.options)
        : { ok: false, errors: applied.errors },
    )
  }

  exportXlsx(input: ExportXlsxInput): Promise<XlsxWriterResult> {
    return Promise.resolve(
      input.signal?.aborted
        ? { ok: false, code: 'cancelled', message: 'The XLSX export was cancelled.' }
        : {
            ok: false,
            code: 'writer-failed',
            message: 'XLSX generation requires the dedicated background Worker and is not run on the main thread.',
          },
    )
  }

  stageImport(input: ImportInput): Promise<ImportResult> {
    const result = importCsv(input.bytes, input.settings)
    this.staged = result.ok ? { revision: input.revision, dataset: result.dataset } : null
    return Promise.resolve(result)
  }

  projectReplay(input: ProjectReplayInput): Promise<ApplyOperationsResult> {
    const staged = this.staged
    if (staged === null || staged.revision !== input.revision) {
      return Promise.reject(new Error(MISSING_STAGED))
    }
    return Promise.resolve(applyOperations(staged.dataset, input.operations))
  }

  commitStaged(input: CommitStagedInput): Promise<void> {
    const staged = this.staged
    if (staged === null || staged.revision !== input.revision) {
      return Promise.reject(new Error(MISSING_STAGED))
    }
    this.staged = null
    return Promise.resolve()
  }

  discardStaged(): Promise<void> {
    this.staged = null
    return Promise.resolve()
  }
}
