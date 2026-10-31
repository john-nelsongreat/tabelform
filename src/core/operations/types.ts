import type { Operation } from '../schemas/operations.ts'
import type { Cell, Dataset } from '../types.ts'

export type OperationErrorCode =
  | 'invalid-operation'
  | 'unknown-column'
  | 'unnamed-column'
  | 'synthetic-column'

export interface OperationError {
  /** 0-based index into the operations array; user-facing text uses index + 1. */
  stepIndex: number
  code: OperationErrorCode
  message: string
}

export interface ChangedValueExample {
  /** 1-based imported data-record index of the row at the step's input. */
  rowSource: number
  columnId: string
  before: Cell
  after: Cell
}

export interface RemovedRowExample {
  /** 1-based imported data-record index of the removed row. */
  rowSource: number
  /** The row as it entered the step; Remove empty rows never changes cells. */
  cells: Cell[]
}

/** Counts describe the complete step result; examples are capped at 20 each. */
export interface StepReport {
  type: Operation['type']
  rowsIn: number
  rowsOut: number
  rowsRemoved: number
  valuesChanged: number
  /** Column ids in dataset order. */
  columnsAffected: string[]
  examples: {
    changedValues: ChangedValueExample[]
    removedRows: RemovedRowExample[]
  }
}

/** Comparison of the final working dataset with the imported dataset. */
export interface CumulativeReport {
  rowsRemoved: number
  valuesChanged: number
  /** Column ids in dataset order. */
  columnsAffected: string[]
}

export interface AppliedStep {
  rows: Cell[][]
  rowSources: number[]
  report: StepReport
}

export type ApplyOperationsResult =
  | {
      ok: true
      dataset: Dataset
      /** 1-based imported data-record index for each working row. */
      rowSources: number[]
      steps: StepReport[]
      cumulative: CumulativeReport
    }
  | {
      ok: false
      errors: OperationError[]
    }

export type PreviewStepResult =
  | { ok: true; step: StepReport }
  | { ok: false; errors: OperationError[] }
