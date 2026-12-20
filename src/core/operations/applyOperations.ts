import { operationSchema } from '../schemas/operations.ts'
import { operationSchema } from '../schemas/operations.ts'
import type { ColumnRef, Operation } from '../schemas/operations.ts'
import { compileExpression, evaluateExpression, expressionValueToCell } from '../shared/expression.ts'
import type { ExpressionDataType } from '../shared/expression.ts'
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
  | { type: 'filterRows'; conditions: Array<{ columnIndex: number; condition: import('../schemas/operations.ts').FilterRowsOperation['conditions'][number]['condition'] }>; match: 'all' | 'any'; keepMatches: boolean }
  | { type: 'sortRows'; keys: Array<{ columnIndex: number; direction: 'ascending' | 'descending'; dataType: 'text' | 'number' | 'date' | 'boolean'; caseSensitive: boolean; empty: 'first' | 'last' }> }
  | { type: 'conditionalTransform'; columnIndex: number; condition: import('../schemas/operations.ts').ConditionalTransformOperation['condition']; action: import('../schemas/operations.ts').ConditionalTransformOperation['action'] }
  | { type: 'addCalculatedColumn'; column: Column; expression: import('../shared/expression.ts').CompiledExpression }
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

  if (operation.type === 'filterRows' && Array.isArray(operation.conditions)) {
    return operation.conditions.flatMap((condition) => isRecord(condition) ? [condition.column] : [])
  }

  if (operation.type === 'conditionalTransform') return [operation.column]

  if (operation.type === 'sortRows' && Array.isArray(operation.keys)) {
    return operation.keys.flatMap((key) => isRecord(key) ? [key.column] : [])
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
  const workingColumns = [...dataset.columns]
  const workingColumnTypes = new Map<string, ExpressionDataType>(dataset.columns.map((column): [string, ExpressionDataType] => [column.id, 'string']))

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
          ? workingColumns.map((_, index) => index)
          : resolveColumnRefs(workingColumns, parsed.data.scope.columns, stepIndex, errors)
      if (columnIndexes !== null) steps.push({ type: 'trim', columnIndexes })
      continue
    }

    if (parsed.data.type === 'removeDuplicates') {
      const keyColumnIndexes =
        parsed.data.keys.kind === 'all'
          ? workingColumns.map((_, index) => index)
          : resolveColumnRefs(workingColumns, parsed.data.keys.columns, stepIndex, errors)
      if (keyColumnIndexes === null) continue
      steps.push({
        type: 'removeDuplicates',
        keyColumnIndexes,
        keyColumnIds: idsForIndexes(workingColumns, keyColumnIndexes),
        keep: parsed.data.keep,
        caseSensitive: parsed.data.caseSensitive,
        compareAfterTrim: parsed.data.compareAfterTrim,
      })
      continue
    }

    if (parsed.data.type === 'filterRows') {
      const conditions = parsed.data.conditions.map((item) => {
        const indexes = resolveColumnRefs(workingColumns, [item.column], stepIndex, errors)
        return indexes === null ? null : { columnIndex: indexes[0]!, condition: item.condition }
      })
      if (conditions.every((item) => item !== null)) {
        steps.push({ type: 'filterRows', conditions: conditions as NonNullable<(typeof conditions)[number]>[], match: parsed.data.match ?? 'all', keepMatches: parsed.data.keepMatches })
      }
      continue
    }

    if (parsed.data.type === 'sortRows') {
      const resolved = parsed.data.keys.map((key) => {
        const indexes = resolveColumnRefs(workingColumns, [key.column], stepIndex, errors)
        return indexes === null ? null : { columnIndex: indexes[0]!, direction: key.direction, dataType: key.dataType ?? 'text', caseSensitive: key.caseSensitive ?? false, empty: key.empty ?? 'last' }
      })
      if (resolved.every((key) => key !== null)) steps.push({ type: 'sortRows', keys: resolved as NonNullable<(typeof resolved)[number]>[] })
      continue
    }

    if (parsed.data.type === 'addCalculatedColumn') {
      const normalizedName = parsed.data.name.toLocaleLowerCase('en-US')
      if (workingColumns.some((column) => column.name.toLocaleLowerCase('en-US') === normalizedName)) {
        errors.push({ stepIndex, code: 'duplicate-column-name', message: 'A column named "' + parsed.data.name + '" already exists.' })
        continue
      }
      const expressionColumns = workingColumns.map((column) => ({
        id: column.id,
        name: column.name,
        occurrence: column.occurrence,
        dataType: workingColumnTypes.get(column.id) ?? 'string',
      }))
      const compiled = compileExpression(parsed.data.expression, expressionColumns)
      if (!compiled.ok) {
        const error = compiled.errors[0]
        errors.push({ stepIndex, code: 'invalid-expression', message: (error?.message ?? 'The expression is invalid.') + ' (character ' + ((error?.position ?? 0) + 1) + ').' })
        continue
      }
      const slug = parsed.data.name.toLocaleLowerCase('en-US').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'column'
      const usedIds = new Set(workingColumns.map((item) => item.id))
      let columnId = 'derived-' + slug
      let suffix = 2
      while (usedIds.has(columnId)) { columnId = 'derived-' + slug + '-' + suffix; suffix += 1 }
      const column: Column = { id: columnId, name: parsed.data.name, occurrence: 1, rawHeader: parsed.data.name, synthetic: false }
      steps.push({ type: 'addCalculatedColumn', column, expression: compiled.expression })
      workingColumns.push(column)
      workingColumnTypes.set(columnId, compiled.expression.resultType === 'null' ? 'string' : compiled.expression.resultType)
      continue
    }

    if (parsed.data.type === 'conditionalTransform') {
      const indexes = resolveColumnRefs(workingColumns, [parsed.data.column], stepIndex, errors)
      if (indexes !== null) steps.push({ type: 'conditionalTransform', columnIndex: indexes[0]!, condition: parsed.data.condition, action: parsed.data.action })
      continue
    }

    const columnIndexes = resolveColumnRefs(
      workingColumns,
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


type ComparisonCondition = import('../schemas/operations.ts').FilterRowsOperation['conditions'][number]['condition']
function normalizedValue(value: string, trimValues: boolean, caseSensitive: boolean): string {
  const trimmed = trimValues ? value.trim() : value
  return caseSensitive ? trimmed : trimmed.toLocaleLowerCase('en-US')
}
function typedValue(value: string, dataType: 'text' | 'number' | 'date' | 'boolean'): string | number | boolean | null {
  if (value === '') return null
  if (dataType === 'text') return value
  if (dataType === 'number') {
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(value.trim())) return null
    const number = Number(value)
    return Number.isFinite(number) ? number : null
  }
  if (dataType === 'date') {
    if (!/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(value)) return null
    const date = Date.parse(value)
    if (!Number.isFinite(date)) return null
    if (/^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(date).toISOString().slice(0, 10) !== value) return null
    return date
  }
  const normalized = value.trim().toLocaleLowerCase('en-US')
  return normalized === 'true' || normalized === '1' ? true : normalized === 'false' || normalized === '0' ? false : null
}
function matchesCondition(value: string, condition: ComparisonCondition): boolean {
  const candidate = (condition.trimValues ?? false) ? value.trim() : value
  if (condition.kind === 'is-blank') return candidate === ''
  if (condition.kind === 'is-not-blank') return candidate !== ''
  const target = condition.trimValues ? (condition.value ?? '').trim() : (condition.value ?? '')
  if (['contains', 'starts-with', 'ends-with', 'equals', 'not-equals'].includes(condition.kind)) {
    const left = normalizedValue(candidate, false, condition.caseSensitive ?? true)
    const right = normalizedValue(target, false, condition.caseSensitive ?? true)
    if (condition.kind === 'contains') return left.includes(right)
    if (condition.kind === 'starts-with') return left.startsWith(right)
    if (condition.kind === 'ends-with') return left.endsWith(right)
    return condition.kind === 'equals' ? left === right : left !== right
  }
  const left = typedValue(candidate, condition.dataType ?? 'text')
  const right = typedValue(target, condition.dataType ?? 'text')
  if (left === null || right === null || typeof left !== typeof right) return false
  if (typeof left === 'number' && typeof right === 'number') {
    if (condition.kind === 'greater-than') return left > right
    if (condition.kind === 'greater-or-equal') return left >= right
    if (condition.kind === 'less-than') return left < right
    return left <= right
  }
  if (typeof left === 'boolean' && typeof right === 'boolean') {
    if (condition.kind === 'greater-than') return Number(left) > Number(right)
    if (condition.kind === 'greater-or-equal') return Number(left) >= Number(right)
    if (condition.kind === 'less-than') return Number(left) < Number(right)
    return Number(left) <= Number(right)
  }
  if (typeof left === 'string' && typeof right === 'string') {
    if (condition.kind === 'greater-than') return left > right
    if (condition.kind === 'greater-or-equal') return left >= right
    if (condition.kind === 'less-than') return left < right
    return left <= right
  }
  return false
}
function replaceInsensitiveAll(value: string, find: string, replacement: string): string {
  const source = value.toLocaleLowerCase('en-US')
  const needle = find.toLocaleLowerCase('en-US')
  let cursor = 0
  let output = ''
  while (cursor < value.length) {
    const index = source.indexOf(needle, cursor)
    if (index < 0) return output + value.slice(cursor)
    output += value.slice(cursor, index) + replacement
    cursor = index + find.length
  }
  return output
}
function compareSortValues(left: string, right: string, key: Extract<ResolvedStep, { type: 'sortRows' }>['keys'][number]): number {
  const a = typedValue(left, key.dataType ?? 'text')
  const b = typedValue(right, key.dataType ?? 'text')
  if (a === null || b === null) {
    if (a === null && b === null) return 0
    return a === null ? ((key.empty ?? 'last') === 'first' ? -1 : 1) : (key.empty === 'first' ? 1 : -1)
  }
  if (typeof a === 'string' && typeof b === 'string') {
    const av = (key.caseSensitive ?? false) ? a : a.toLocaleLowerCase('en-US')
    const bv = (key.caseSensitive ?? false) ? b : b.toLocaleLowerCase('en-US')
    return av < bv ? -1 : av > bv ? 1 : 0
  }
  if (typeof a === 'number' && typeof b === 'number') return a < b ? -1 : a > b ? 1 : 0
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b)
  return 0
}

/** Compares the final working dataset with the imported dataset, row by row. */
function cumulativeReport(
  imported: Dataset,
  columns: readonly Column[],
  rows: readonly Cell[][],
  rowSources: readonly number[],
): CumulativeReport {
  const affected = new Set<string>()
  let valuesChanged = 0

  for (const [rowIndex, row] of rows.entries()) {
    const source = rowSources[rowIndex]
    if (source === undefined) continue
    const importedRow = imported.rows[source - 1]
    if (importedRow === undefined) continue

    for (let columnIndex = 0; columnIndex < imported.columns.length; columnIndex += 1) {
      const cell = row[columnIndex] ?? ''
      if (cell === (importedRow[columnIndex] ?? '')) continue
      valuesChanged += 1
      const column = columns[columnIndex]
      if (column !== undefined) affected.add(column.id)
    }
    for (let columnIndex = imported.columns.length; columnIndex < columns.length; columnIndex += 1) {
      const cell = row[columnIndex] ?? ''
      if (cell !== '') valuesChanged += 1
      const column = columns[columnIndex]
      if (column !== undefined) affected.add(column.id)
    }
  }

  for (const column of columns.slice(imported.columns.length)) affected.add(column.id)
  return {
    rowsRemoved: imported.rows.length - rows.length,
    valuesChanged,
    columnsAffected: columns.filter((column) => affected.has(column.id)).map((column) => column.id),
    ...(columns.length > imported.columns.length ? { columnsAdded: columns.length - imported.columns.length } : {}),
  }
}

export function applyOperations(
  dataset: Dataset,
  operations: readonly Operation[],
): ApplyOperationsResult {
  const resolution = resolveOperations(dataset, operations)
  if (!resolution.ok) return resolution

  let rows = dataset.rows
  let columns = [...dataset.columns]
  let rowSources = dataset.rows.map((_, index) => index + 1)
  const steps: StepReport[] = []

  for (const step of resolution.steps) {
    let applied: AppliedStep

    switch (step.type) {
      case 'trim':
        applied = applyTrim(columns, rows, rowSources, step.columnIndexes)
        break
      case 'removeEmptyRows':
        applied = applyRemoveEmptyRows(rows, rowSources)
        break
      case 'filterRows': {
        const keptRows: Cell[][] = []
        const keptSources: number[] = []
        const removedRows: import('./types.ts').RemovedRowExample[] = []
        for (const [index, row] of rows.entries()) {
          const conditionResults = step.conditions.map((condition) => matchesCondition(row[condition.columnIndex] ?? '', condition.condition))
          const matches = step.match === 'all' ? conditionResults.every(Boolean) : conditionResults.some(Boolean)
          if (matches === step.keepMatches) { keptRows.push(row); keptSources.push(rowSources[index]!) }
          else if (removedRows.length < 20) removedRows.push({ rowSource: rowSources[index]!, cells: [...row] })
        }
        applied = { rows: keptRows, rowSources: keptSources, report: {
          type: 'filterRows', rowsIn: rows.length, rowsOut: keptRows.length, rowsRemoved: rows.length-keptRows.length,
          valuesChanged: 0, columnsAffected: [], examples: { changedValues: [], removedRows },
        } }
        break
      }
      case 'sortRows': {
        const indexes = rows.map((_, index) => index).sort((a, b) => {
          for (const key of step.keys) {
            const left = rows[a]![key.columnIndex] ?? ''
            const right = rows[b]![key.columnIndex] ?? ''
            const compared = compareSortValues(left, right, key)
            if (compared !== 0) {
              const leftMissing = typedValue(left, key.dataType ?? 'text') === null
              const rightMissing = typedValue(right, key.dataType ?? 'text') === null
              return leftMissing || rightMissing || key.direction === 'ascending' ? compared : -compared
            }
          }
          return a - b
        })
        applied = { rows: indexes.map((index) => rows[index]!), rowSources: indexes.map((index) => rowSources[index]!), report: {
          type: 'sortRows', rowsIn: rows.length, rowsOut: rows.length, rowsRemoved: 0,
          valuesChanged: 0, columnsAffected: [], examples: { changedValues: [], removedRows: [] },
        } }
        break
      }
      case 'addCalculatedColumn': {
        const changedValues: import('./types.ts').ChangedValueExample[] = []
        const calculationErrors: import('./types.ts').CalculationCellError[] = []
        let calculationErrorCount = 0
        let valuesChanged = 0
        const nextRows = rows.map((row, rowIndex) => {
          const result = evaluateExpression(step.expression, row)
          const after = result.ok ? expressionValueToCell(result.value) : ''
          if (!result.ok) {
            calculationErrorCount += 1
            if (calculationErrors.length < 100) calculationErrors.push({
              rowSource: rowSources[rowIndex]!,
              columnId: step.column.id,
              columnName: step.column.name,
              code: result.error.code,
              message: result.error.message,
            })
          }
          if (after !== '') {
            valuesChanged += 1
            if (changedValues.length < 20) changedValues.push({
              rowSource: rowSources[rowIndex]!,
              columnId: step.column.id,
              before: '',
              after,
            })
          }
          return [...row, after]
        })
        columns = [...columns, step.column]
        applied = { rows: nextRows, rowSources: [...rowSources], report: {
          type: 'addCalculatedColumn', rowsIn: rows.length, rowsOut: rows.length, rowsRemoved: 0,
          valuesChanged, columnsAffected: [step.column.id], columnsAdded: 1, addedColumnName: step.column.name,
          examples: { changedValues, removedRows: [] },
          ...(calculationErrorCount > 0 ? { calculationErrors, calculationErrorCount } : {}),
        } }
        break
      }
      case 'conditionalTransform': {
        const changedValues: import('./types.ts').ChangedValueExample[] = []
        const nextRows = rows.map((row, rowIndex) => {
          const before = row[step.columnIndex] ?? ''
          if (!matchesCondition(before, step.condition)) return row
          let after = before
          if (step.action.kind === 'set-value') after = step.action.value
          else {
            const source = (step.action.caseSensitive ?? true) ? before : before.toLocaleLowerCase('en-US')
            const find = (step.action.caseSensitive ?? true) ? step.action.find : step.action.find.toLocaleLowerCase('en-US')
            if (step.action.replaceAll ?? true) {
              if (step.action.caseSensitive ?? true) after = before.split(step.action.find).join(step.action.replace)
              else {
                after = replaceInsensitiveAll(before, step.action.find, step.action.replace)
              }
            } else {
              const index = source.indexOf(find)
              if (index >= 0) after = before.slice(0, index) + step.action.replace + before.slice(index + step.action.find.length)
            }
          }
          if (after !== before && changedValues.length < 20) changedValues.push({ rowSource: rowSources[rowIndex]!, columnId: workingColumns[step.columnIndex]!.id, before, after })
          if (after === before) return row
          const copy = [...row]; copy[step.columnIndex] = after; return copy
        })
        const valuesChanged = nextRows.reduce((count, row, index) => count + (row[step.columnIndex] !== rows[index]![step.columnIndex] ? 1 : 0), 0)
        applied = { rows: nextRows, rowSources: [...rowSources], report: {
          type: 'conditionalTransform', rowsIn: rows.length, rowsOut: rows.length, rowsRemoved: 0,
          valuesChanged, columnsAffected: valuesChanged > 0 ? [workingColumns[step.columnIndex]!.id] : [],
          examples: { changedValues, removedRows: [] },
        } }
        break
      }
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
        applied = applyHandleMissingValues(workingColumns, rows, rowSources, {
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
    dataset: { columns: workingColumns, rows },
    rowSources,
    steps,
    cumulative: cumulativeReport(dataset, columns, rows, rowSources),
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
