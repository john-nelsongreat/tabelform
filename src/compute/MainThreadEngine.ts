import { importCsv } from '../core/import/import-csv'
import { applyOperations, previewStep } from '../core/operations/applyOperations'
import type { ApplyOperationsResult, PreviewStepResult } from '../core/operations/types'
import type { ImportResult } from '../core/types'
import type { ApplyInput, ComputeEngine, ImportInput, PreviewInput } from './compute-engine'

/** The same pure core functions the app always used, behind the engine interface. */
export class MainThreadEngine implements ComputeEngine {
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
}
