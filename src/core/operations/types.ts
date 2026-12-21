import type { Operation } from '../schemas/operations.ts'
import type { Cell, Dataset } from '../types.ts'

export type OperationErrorCode =
  | 'invalid-operation'
  | 'unknown-column'
  | 'unnamed-column'
  | 'synthetic-column'
  | 'invalid-expression'
  | 'duplicate-column-name'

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
  /** The row as it entered the step; duplicate removal never changes cells. */
  cells: Cell[]
  /** The surviving duplicate's imported record index; absent for other removals. */
  keptRowSource?: number
}

export type StepNoteCode = 'whitespace-only-cells-not-missing'

export interface StepNote {
  code: StepNoteCode
  /** Number of whitespace-only cells found in the selected columns. */
  count: number
}

/** Counts describe the complete step result; examples are capped at 20 each. */
export interface CalculationCellError {
  rowSource: number
  columnId: string
  columnName: string
  code: 'divide-by-zero' | 'numeric-overflow' | 'invalid-value'
  message: string
}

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
  /** Only present when the step observed whitespace-only cells in its selected columns. */
  notes?: StepNote[]
  columnsAdded?: number
  addedColumnName?: string
  calculationErrors?: CalculationCellError[]
  calculationErrorCount?: number
}

/** Comparison of the final working dataset with the imported dataset. */
export interface CumulativeReport {
  rowsRemoved: number
  valuesChanged: number
  /** Column ids in dataset order. */
  columnsAffected: string[]
  columnsAdded?: number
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
