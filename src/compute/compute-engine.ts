import type { ApplyOperationsResult, PreviewStepResult } from '../core/operations/types'
import type { Operation } from '../core/schemas/operations'
import type { Dataset, ImportResult, ImportSettings } from '../core/types'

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

export interface ComputeEngine {
  import(input: ImportInput): Promise<ImportResult>
  apply(input: ApplyInput): Promise<ApplyOperationsResult>
  preview(input: PreviewInput): Promise<PreviewStepResult>
  /**
   * Present only when the engine computes locally. It keeps previews in the
   * calling task for main-thread engines; a worker round trip is always async.
   */
  readonly previewNow?: (input: PreviewInput) => PreviewStepResult
}
