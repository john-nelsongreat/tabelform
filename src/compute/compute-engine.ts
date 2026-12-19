import type { ExportAnalysisResult, ExportFileResult } from '../core/export/result'
import type { SerializeOptions } from '../core/export/serialize'
import type { ApplyOperationsResult, PreviewStepResult } from '../core/operations/types'
import type { Operation } from '../core/schemas/operations'
import type { Dataset, ImportResult, ImportSettings } from '../core/types'
import type { XlsxWriterResult } from '../core/export/xlsx-result'

export interface ImportInput {
  revision: number
  bytes: Uint8Array
  settings: Partial<ImportSettings>
}

export interface ApplyInput {
  revision: number
  dataset: Dataset
  operations: Operation[]
}

export interface PreviewInput extends ApplyInput {
  candidate: Operation
}

export interface ProjectReplayInput {
  revision: number
  operations: Operation[]
}

export interface CommitStagedInput {
  revision: number
}

export interface AnalyzeExportInput {
  revision: number
  dataset: Dataset
  operations: Operation[]
}

export interface ExportCsvInput extends AnalyzeExportInput {
  options: SerializeOptions
}

export interface ExportXlsxInput {
  revision: number
  operations: Operation[]
  signal?: AbortSignal
}

export interface ComputeEngine {
  import(input: ImportInput): Promise<ImportResult>
  apply(input: ApplyInput): Promise<ApplyOperationsResult>
  preview(input: PreviewInput): Promise<PreviewStepResult>
  /** Summarizes the final working data without producing bytes. */
  analyzeExport(input: AnalyzeExportInput): Promise<ExportAnalysisResult>
  /** Serializes the final working data; worker engines return transferred bytes. */
  exportCsv(input: ExportCsvInput): Promise<ExportFileResult>
  /** Creates a new workbook in the dedicated compute Worker; never rewrites the source XLSX. */
  exportXlsx?(input: ExportXlsxInput): Promise<XlsxWriterResult>
  /** Imports into the replay slot without touching the workspace dataset. */
  stageImport(input: ImportInput): Promise<ImportResult>
  /** Applies operations to the staged dataset only. */
  projectReplay(input: ProjectReplayInput): Promise<ApplyOperationsResult>
  /** Makes the staged dataset the current one and clears the staged slot. */
  commitStaged(input: CommitStagedInput): Promise<void>
  /** Clears the staged slot; safe to call when nothing is staged. */
  discardStaged(): Promise<void>
  /**
   * Present only when the engine computes locally. It keeps previews in the
   * calling task for main-thread engines; a worker round trip is always async.
   */
  readonly previewNow?: (input: PreviewInput) => PreviewStepResult
}
