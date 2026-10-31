import { operationSchema } from '../schemas/operations.ts'
import type { ColumnRef, Operation } from '../schemas/operations.ts'
import type { Cell, Column, Dataset } from '../types.ts'
import { applyHandleMissingValues } from './handleMissingValues.ts'
import { applyRemoveEmptyRows } from './removeEmptyRows.ts'
import { applyRemoveDuplicates } from './removeDuplicates.ts'
import { applyTrim } from './trim.ts'
import type {
  AppliedStep,
  ApplyOperationsResult,
  CumulativeReport,
  OperationError,
  PreviewStepResult,
  StepReport,
} from './types.ts'

type ResolvedStep =
  | { type: 'trim'; columnIndexes: number[] }
  | { type: 'removeEmptyRows' }
  | {
      type: 'removeDuplicates'
      keyColumnIndexes: number[]
      keyColumnIds: string[]
      keep: 'first' | 'last'
      caseSensitive: boolean
      compareAfterTrim: boolean
    }
  | {
      type: 'handleMissingValues'
      columnIndexes: number[]
      action: { kind: 'dropRows'; match: 'any' | 'all' } | { kind: 'fill'; value: string }
    }

type Resolution = { ok: true; steps: ResolvedStep[] } | { ok: false; errors: OperationError[] }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function columnRefsOf(operation: unknown): unknown[] {
  if (!isRecord(operation)) return []

  if (operation.type === 'trim') {
    const scope = operation.scope
    if (!isRecord(scope) || scope.kind !== 'columns' || !Array.isArray(scope.columns)) return []
    return scope.columns
  }

  if (operation.type === 'removeDuplicates') {
    const keys = operation.keys
    if (!isRecord(keys) || keys.kind !== 'columns' || !Array.isArray(keys.columns)) return []
    return keys.columns
  }

  if (operation.type === 'handleMissingValues') {
    const action = operation.action
    if (!isRecord(action) || !Array.isArray(action.columns)) return []
    return action.columns
  }

  return []
}

/**
 * An empty name fails the ColumnRef schema too, but the specific reason is more
 * useful here and matches the UI rule that unnamed columns are not selectable.
 */
function emptyNameRefIndexes(operation: unknown): number[] {
  const indexes: number[] = []
  for (const [index, ref] of columnRefsOf(operation).entries()) {
    if (isRecord(ref) && ref.name === '') indexes.push(index)
  }
  return indexes
}

function stepLabel(stepIndex: number): string {
  return `Step ${stepIndex + 1}`
}

function resolveColumnRefs(
  columns: readonly Column[],
  refs: readonly ColumnRef[],
  stepIndex: number,
  errors: OperationError[],
): number[] | null {
  const indexes: number[] = []
  let failed = false

  for (const ref of refs) {
    const index = columns.findIndex(
      (column) => column.name === ref.name && column.occurrence === ref.occurrence,
    )
    const column = index === -1 ? undefined : columns[index]

    if (column === undefined) {
      errors.push({
        stepIndex,
        code: 'unknown-column',
        message: `${stepLabel(stepIndex)}: column "${ref.name}" with occurrence ${ref.occurrence} does not exist.`,
      })
      failed = true
      continue
    }

    if (column.synthetic) {
      errors.push({
        stepIndex,
        code: 'synthetic-column',
        message: `${stepLabel(stepIndex)}: column "${ref.name}" (occurrence ${ref.occurrence}) is synthetic and cannot be referenced by name.`,
      })
      failed = true
      continue
    }

    indexes.push(index)
  }

  return failed ? null : indexes
}

function idsForIndexes(columns: readonly Column[], indexes: readonly number[]): string[] {
  const ids: string[] = []
  for (const columnIndex of [...indexes].sort((left, right) => left - right)) {
    const column = columns[columnIndex]
    if (column !== undefined) ids.push(column.id)
  }
  return ids
}

/** Validates every step before anything runs; no partial application is possible. */
function resolveOperations(
  dataset: Dataset,
  operations: readonly Operation[],
): Resolution {
  const errors: OperationError[] = []
  const steps: ResolvedStep[] = []

  for (const [stepIndex, operation] of operations.entries()) {
    const unnamed = emptyNameRefIndexes(operation)
    if (unnamed.length > 0) {
      for (const refIndex of unnamed) {
        errors.push({
          stepIndex,
          code: 'unnamed-column',
          message: `${stepLabel(stepIndex)}: column ${refIndex + 1} has no header name and cannot be referenced by name; use "All columns" instead.`,
        })
      }
      continue
    }

    const parsed = operationSchema.safeParse(operation)
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      const detail = issue === undefined ? 'invalid parameters' : issue.message
      errors.push({
        stepIndex,
        code: 'invalid-operation',
        message: `${stepLabel(stepIndex)}: invalid operation parameters: ${detail}`,
      })
      continue
    }

    if (parsed.data.type === 'removeEmptyRows') {
      steps.push({ type: 'removeEmptyRows' })
      continue
    }

    if (parsed.data.type === 'trim') {
      const columnIndexes =
        parsed.data.scope.kind === 'all'
          ? dataset.columns.map((_, index) => index)
          : resolveColumnRefs(dataset.columns, parsed.data.scope.columns, stepIndex, errors)
      if (columnIndexes !== null) steps.push({ type: 'trim', columnIndexes })
      continue
    }

    if (parsed.data.type === 'removeDuplicates') {
      const keyColumnIndexes =
        parsed.data.keys.kind === 'all'
          ? dataset.columns.map((_, index) => index)
          : resolveColumnRefs(dataset.columns, parsed.data.keys.columns, stepIndex, errors)
      if (keyColumnIndexes === null) continue
      steps.push({
        type: 'removeDuplicates',
        keyColumnIndexes,
        keyColumnIds: idsForIndexes(dataset.columns, keyColumnIndexes),
        keep: parsed.data.keep,
        caseSensitive: parsed.data.caseSensitive,
        compareAfterTrim: parsed.data.compareAfterTrim,
      })
      continue
    }

    const columnIndexes = resolveColumnRefs(
      dataset.columns,
      parsed.data.action.columns,
      stepIndex,
      errors,
    )
    if (columnIndexes === null) continue
    const action =
      parsed.data.action.kind === 'fill'
        ? { kind: 'fill' as const, value: parsed.data.action.value }
        : { kind: 'dropRows' as const, match: parsed.data.action.match }
    steps.push({ type: 'handleMissingValues', columnIndexes, action })
  }

  return errors.length > 0 ? { ok: false, errors } : { ok: true, steps }
}

/** Compares the final working dataset with the imported dataset, row by row. */
function cumulativeReport(
  imported: Dataset,
  rows: readonly Cell[][],
  rowSources: readonly number[],
): CumulativeReport {
  const affected = new Set<number>()
  let valuesChanged = 0

  for (const [rowIndex, row] of rows.entries()) {
    const source = rowSources[rowIndex]
    if (source === undefined) continue
    const importedRow = imported.rows[source - 1]
    if (importedRow === undefined) continue

    for (const [columnIndex, cell] of row.entries()) {
      if (cell === (importedRow[columnIndex] ?? '')) continue
      valuesChanged += 1
      affected.add(columnIndex)
    }
  }

  const columnsAffected: string[] = []
  for (const columnIndex of [...affected].sort((left, right) => left - right)) {
    const column = imported.columns[columnIndex]
    if (column !== undefined) columnsAffected.push(column.id)
  }

  return {
    rowsRemoved: imported.rows.length - rows.length,
    valuesChanged,
    columnsAffected,
  }
}

export function applyOperations(
  dataset: Dataset,
  operations: readonly Operation[],
): ApplyOperationsResult {
  const resolution = resolveOperations(dataset, operations)
  if (!resolution.ok) return resolution

  let rows = dataset.rows
  let rowSources = dataset.rows.map((_, index) => index + 1)
  const steps: StepReport[] = []

  for (const step of resolution.steps) {
    let applied: AppliedStep

    switch (step.type) {
      case 'trim':
        applied = applyTrim(dataset.columns, rows, rowSources, step.columnIndexes)
        break
      case 'removeEmptyRows':
        applied = applyRemoveEmptyRows(rows, rowSources)
        break
      case 'removeDuplicates':
        applied = applyRemoveDuplicates(rows, rowSources, {
          keyColumnIndexes: step.keyColumnIndexes,
          keyColumnIds: step.keyColumnIds,
          keep: step.keep,
          caseSensitive: step.caseSensitive,
          compareAfterTrim: step.compareAfterTrim,
        })
        break
      case 'handleMissingValues':
        applied = applyHandleMissingValues(dataset.columns, rows, rowSources, {
          columnIndexes: step.columnIndexes,
          action: step.action,
        })
        break
    }

    rows = applied.rows
    rowSources = applied.rowSources
    steps.push(applied.report)
  }

  return {
    ok: true,
    dataset: { columns: dataset.columns, rows },
    rowSources,
    steps,
    cumulative: cumulativeReport(dataset, rows, rowSources),
  }
}

/** The report the candidate would produce if appended to the existing steps. */
export function previewStep(
  dataset: Dataset,
  existingOperations: readonly Operation[],
  candidateStep: Operation,
): PreviewStepResult {
  const result = applyOperations(dataset, [...existingOperations, candidateStep])
  if (!result.ok) return { ok: false, errors: result.errors }

  const step = result.steps[result.steps.length - 1]
  if (step === undefined) {
    return {
      ok: false,
      errors: [
        {
          stepIndex: existingOperations.length,
          code: 'invalid-operation',
          message: `${stepLabel(existingOperations.length)}: the preview produced no step report.`,
        },
      ],
    }
  }

  return { ok: true, step }
}
