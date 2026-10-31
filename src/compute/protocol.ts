import type { PreviewStepResult, ApplyOperationsResult } from '../core/operations/types'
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

export type ComputeRequest = ImportRequest | ApplyRequest | PreviewRequest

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
  | FailedResponse
