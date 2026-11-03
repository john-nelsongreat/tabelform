import type { ExportFileSuccess, ExportSummary } from '../core/export/result'
import type { SerializeOptions } from '../core/export/serialize'
import type {
  OperationError,
  PreviewStepResult,
  ApplyOperationsResult,
} from '../core/operations/types'
import type { Operation } from '../core/schemas/operations'
import type { ImportResult, ImportSettings } from '../core/types'

/** Requests and responses are plain, structured-clone-safe data. */
export interface ImportRequest {
  id: number
  type: 'import'
  revision: number
  bytes: Uint8Array
  settings: Partial<ImportSettings>
}

export interface ApplyRequest {
  id: number
  type: 'apply'
  revision: number
  operations: Operation[]
}

export interface PreviewRequest {
  id: number
  type: 'preview'
  revision: number
  operations: Operation[]
  candidate: Operation
}

export interface StageImportRequest {
  id: number
  type: 'stageImport'
  revision: number
  bytes: Uint8Array
  settings: Partial<ImportSettings>
}

export interface ProjectReplayRequest {
  id: number
  type: 'projectReplay'
  revision: number
  operations: Operation[]
}

export interface CommitStagedRequest {
  id: number
  type: 'commitStaged'
  revision: number
}

export interface DiscardStagedRequest {
  id: number
  type: 'discardStaged'
}

export interface AnalyzeExportRequest {
  id: number
  type: 'analyzeExport'
  revision: number
  operations: Operation[]
}

export interface ExportCsvRequest {
  id: number
  type: 'exportCsv'
  revision: number
  operations: Operation[]
  options: SerializeOptions
}

export type ComputeRequest =
  | ImportRequest
  | ApplyRequest
  | PreviewRequest
  | StageImportRequest
  | ProjectReplayRequest
  | CommitStagedRequest
  | DiscardStagedRequest
  | AnalyzeExportRequest
  | ExportCsvRequest

export interface ImportResultResponse {
  id: number
  type: 'importResult'
  revision: number
  result: ImportResult
}

export interface ApplyResultResponse {
  id: number
  type: 'applyResult'
  revision: number
  result: ApplyOperationsResult
}

export interface PreviewResultResponse {
  id: number
  type: 'previewResult'
  revision: number
  result: PreviewStepResult
}

export interface NeedImportResponse {
  id: number
  type: 'needImport'
  revision: number
}

export interface StagedImportResultResponse {
  id: number
  type: 'stagedImportResult'
  revision: number
  result: ImportResult
}

export interface ProjectResultResponse {
  id: number
  type: 'projectResult'
  revision: number
  result: ApplyOperationsResult
}

export interface NeedStagedImportResponse {
  id: number
  type: 'needStagedImport'
  revision: number
}

export interface CommittedResponse {
  id: number
  type: 'committed'
  revision: number
}

export interface DiscardedResponse {
  id: number
  type: 'discarded'
}

export type AnalyzeResultResponse =
  | {
      id: number
      type: 'analyzeResult'
      revision: number
      ok: true
      summary: ExportSummary
    }
  | {
      id: number
      type: 'analyzeResult'
      revision: number
      ok: false
      errors: OperationError[]
    }

export type ExportResultResponse =
  | ({ id: number; type: 'exportResult'; revision: number } & ExportFileSuccess)
  | {
      id: number
      type: 'exportResult'
      revision: number
      ok: false
      errors: OperationError[]
    }

export interface FailedResponse {
  id: number
  type: 'failed'
  message: string
}

export type ComputeResponse =
  | ImportResultResponse
  | ApplyResultResponse
  | PreviewResultResponse
  | NeedImportResponse
  | StagedImportResultResponse
  | ProjectResultResponse
  | NeedStagedImportResponse
  | CommittedResponse
  | DiscardedResponse
  | AnalyzeResultResponse
  | ExportResultResponse
  | FailedResponse
