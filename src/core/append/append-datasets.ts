import type { Cell, Column, Dataset } from '../types.ts'
import { MAX_RECORD_COUNT } from '../import/limits.ts'

export type AppendColumnType = 'number' | 'boolean' | 'date' | 'text' | 'unknown'

export interface AppendColumnPlan {
  leftColumnId: string | null
  rightColumnId: string | null
  outputName: string
}

export interface AppendOptions {
  columnPlan: readonly AppendColumnPlan[]
  leftSourceName?: string
  rightSourceName?: string
}

export interface AppendRowSource {
  sourceSide: 'left' | 'right'
  sourceName: string
  sourceRow: number
}

export interface AppendColumnTypeSummary {
  outputColumnId: string
  outputName: string
  leftType: AppendColumnType | null
  rightType: AppendColumnType | null
  resultType: AppendColumnType
}

export interface AppendSummary {
  leftRows: number
  rightRows: number
  totalRows: number
  leftColumns: number
  rightColumns: number
  outputColumns: number
  mappedColumns: number
  leftOnlyColumns: number
  rightOnlyColumns: number
}

export interface AppendError {
  code:
    | 'no-output-columns'
    | 'too-many-rows'
    | 'too-many-columns'
    | 'too-many-cells'
    | 'no-source-column'
    | 'unknown-left-column'
    | 'unknown-right-column'
    | 'duplicate-left-column'
    | 'duplicate-right-column'
    | 'unmapped-left-column'
    | 'unmapped-right-column'
    | 'empty-output-name'
    | 'type-conflict'
  message: string
  planIndex?: number
  leftColumnId?: string
  rightColumnId?: string
  leftType?: AppendColumnType
  rightType?: AppendColumnType
}

export interface AppendSuccess {
  ok: true
  dataset: Dataset
  rowSources: AppendRowSource[]
  columnTypes: AppendColumnTypeSummary[]
  summary: AppendSummary
}

export interface AppendFailure {
  ok: false
  errors: AppendError[]
}

export type AppendResult = AppendSuccess | AppendFailure

export const MAX_APPEND_COLUMNS = 16_384
export const MAX_APPEND_CELLS = 25_000_000

interface ResolvedPlanEntry {
  leftColumn: Column | null
  rightColumn: Column | null
  leftIndex: number | null
  rightIndex: number | null
  outputName: string
  rawHeader: string
  synthetic: boolean
  resultType: AppendColumnType
  leftType: AppendColumnType | null
  rightType: AppendColumnType | null
}

function columnKey(column: Column): string {
  return JSON.stringify([column.name, column.occurrence]) ?? ''
}

function isNumberValue(value: string): boolean {
  return /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(value) && Number.isFinite(Number(value))
}

function isBooleanValue(value: string): boolean {
  return /^(true|false)$/i.test(value)
}

function isIsoDateValue(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value) || !Number.isFinite(Date.parse(value))) return false
  const datePart = value.slice(0, 10)
  try {
    return new Date(datePart + 'T00:00:00.000Z').toISOString().slice(0, 10) === datePart
  } catch {
    return false
  }
}

function inferColumnTypes(dataset: Dataset): AppendColumnType[] {
  const summaries = dataset.columns.map(() => ({
    presentCount: 0,
    allBoolean: true,
    allNumber: true,
    allDate: true,
  }))
  for (const row of dataset.rows) {
    for (let index = 0; index < dataset.columns.length; index += 1) {
      const value = (row[index] ?? '').trim()
      if (value === '') continue
      const summary = summaries[index]!
      summary.presentCount += 1
      if (!isBooleanValue(value)) summary.allBoolean = false
      if (!isNumberValue(value)) summary.allNumber = false
      if (!isIsoDateValue(value)) summary.allDate = false
    }
  }
  return summaries.map((summary) => {
    if (summary.presentCount === 0) return 'unknown'
    if (summary.allBoolean) return 'boolean'
    if (summary.allNumber) return 'number'
    if (summary.allDate) return 'date'
    return 'text'
  })
}

export function inferAppendColumnTypes(dataset: Dataset): ReadonlyMap<string, AppendColumnType> {
  return new Map(dataset.columns.map((column, index) => [column.id, inferColumnTypes(dataset)[index] ?? 'unknown']))
}

export function inferAppendColumnType(dataset: Dataset, columnId: string): AppendColumnType {
  const index = dataset.columns.findIndex((column) => column.id === columnId)
  if (index < 0) return 'unknown'
  return inferColumnTypes(dataset)[index] ?? 'unknown'
}

export function inferAppendColumnType(dataset: Dataset, columnId: string): AppendColumnType {
  const index = dataset.columns.findIndex((column) => column.id === columnId)
  if (index < 0) return 'unknown'
  return inferColumnTypeAt(dataset, index)
}

function compatibleType(
  left: AppendColumnType,
  right: AppendColumnType,
): AppendColumnType | null {
  if (left === 'unknown') return right
  if (right === 'unknown') return left
  return left === right ? left : null
}

/** Suggests exact header-name + occurrence pairs; all other columns remain separate. */
export function suggestAppendPlan(left: Dataset, right: Dataset): AppendColumnPlan[] {
  const rightByKey = new Map<string, Column>()
  right.columns.forEach((column) => {
    if (!column.synthetic) rightByKey.set(columnKey(column), column)
  })
  const usedRight = new Set<string>()
  const plan: AppendColumnPlan[] = left.columns.map((column) => {
    const match = column.synthetic ? undefined : rightByKey.get(columnKey(column))
    if (match !== undefined && !usedRight.has(match.id)) {
      usedRight.add(match.id)
      return { leftColumnId: column.id, rightColumnId: match.id, outputName: column.name }
    }
    return { leftColumnId: column.id, rightColumnId: null, outputName: column.name }
  })
  for (const column of right.columns) {
    if (!usedRight.has(column.id)) {
      plan.push({ leftColumnId: null, rightColumnId: column.id, outputName: column.name })
    }
  }
  return plan
}

export function appendDatasets(
  left: Dataset,
  right: Dataset,
  options: AppendOptions,
): AppendResult {
  const plan = options.columnPlan
  const errors: AppendError[] = []
  const totalRows = left.rows.length + right.rows.length

  if (plan.length === 0) errors.push({
    code: 'no-output-columns',
    message: 'The append plan must contain at least one output column.',
  })
  if (plan.length > MAX_APPEND_COLUMNS) errors.push({
    code: 'too-many-columns',
    message: `The appended dataset would have more than ${MAX_APPEND_COLUMNS.toLocaleString('en-US')} columns.`,
  })
  if (totalRows > MAX_RECORD_COUNT) errors.push({
    code: 'too-many-rows',
    message: `The appended dataset would have ${totalRows.toLocaleString('en-US')} rows, above the ${MAX_RECORD_COUNT.toLocaleString('en-US')}-row limit.`,
  })
  const inputCells = left.rows.length * left.columns.length + right.rows.length * right.columns.length
  const outputCells = totalRows * plan.length
  if (inputCells + outputCells > MAX_APPEND_CELLS) errors.push({
    code: 'too-many-cells',
    message: `The append would process more than ${MAX_APPEND_CELLS.toLocaleString('en-US')} cells. Reduce the row or column count and try again.`,
  })
  if (errors.some((error) => error.code === 'too-many-rows' || error.code === 'too-many-columns' || error.code === 'too-many-cells')) {
    return { ok: false, errors }
  }

  const leftTypes = inferColumnTypes(left)
  const rightTypes = inferColumnTypes(right)
  const leftIndexes = new Map<string, number>()
  const rightIndexes = new Map<string, number>()
  left.columns.forEach((column, index) => leftIndexes.set(column.id, index))
  right.columns.forEach((column, index) => rightIndexes.set(column.id, index))
  const usedLeft = new Set<string>()
  const usedRight = new Set<string>()
  const resolved: ResolvedPlanEntry[] = []

  for (const [planIndex, entry] of plan.entries()) {
    const hasLeft = entry.leftColumnId !== null
    const hasRight = entry.rightColumnId !== null
    if (!hasLeft && !hasRight) {
      errors.push({
        code: 'no-source-column',
        message: 'Choose a left column, a right column, or one from each side for every output column.',
        planIndex,
      })
      continue
    }
    const leftIndex = hasLeft ? leftIndexes.get(entry.leftColumnId!) : undefined
    const rightIndex = hasRight ? rightIndexes.get(entry.rightColumnId!) : undefined
    if (hasLeft && leftIndex === undefined) errors.push({
      code: 'unknown-left-column',
      message: 'An output column refers to a left column that no longer exists.',
      planIndex,
      leftColumnId: entry.leftColumnId ?? undefined,
    })
    if (hasRight && rightIndex === undefined) errors.push({
      code: 'unknown-right-column',
      message: 'An output column refers to a right column that no longer exists.',
      planIndex,
      rightColumnId: entry.rightColumnId ?? undefined,
    })
    if (leftIndex !== undefined && entry.leftColumnId !== null) {
      if (usedLeft.has(entry.leftColumnId)) errors.push({
        code: 'duplicate-left-column',
        message: 'A left input column can be used only once in the append plan.',
        planIndex,
        leftColumnId: entry.leftColumnId,
      })
      usedLeft.add(entry.leftColumnId)
    }
    if (rightIndex !== undefined && entry.rightColumnId !== null) {
      if (usedRight.has(entry.rightColumnId)) errors.push({
        code: 'duplicate-right-column',
        message: 'A right input column can be used only once in the append plan.',
        planIndex,
        rightColumnId: entry.rightColumnId,
      })
      usedRight.add(entry.rightColumnId)
    }
    if ((hasLeft && leftIndex === undefined) || (hasRight && rightIndex === undefined)) continue

    const leftColumn = leftIndex === undefined ? null : left.columns[leftIndex]!
    const rightColumn = rightIndex === undefined ? null : right.columns[rightIndex]!
    const outputName = entry.outputName.trim()
    if (outputName === '' && ((leftColumn !== null && leftColumn.name.trim() !== '') || (rightColumn !== null && rightColumn.name.trim() !== ''))) {
      errors.push({
        code: 'empty-output-name',
        message: 'A named input column cannot be renamed to an empty output header.',
        planIndex,
        leftColumnId: entry.leftColumnId ?? undefined,
        rightColumnId: entry.rightColumnId ?? undefined,
      })
    }

    const leftType = leftIndex === undefined ? null : leftTypes[leftIndex] ?? 'unknown'
    const rightType = rightIndex === undefined ? null : rightTypes[rightIndex] ?? 'unknown'
    let resultType: AppendColumnType
    if (leftType === null) resultType = rightType ?? 'unknown'
    else if (rightType === null) resultType = leftType
    else {
      const compatible = compatibleType(leftType, rightType)
      if (compatible === null) {
        errors.push({
          code: 'type-conflict',
          message: `Cannot map ${leftColumn!.name || 'the selected left column'} (${leftType}) to ${rightColumn!.name || 'the selected right column'} (${rightType}); keep them separate or choose compatible columns.`,
          planIndex,
          leftColumnId: entry.leftColumnId ?? undefined,
          rightColumnId: entry.rightColumnId ?? undefined,
          leftType,
          rightType,
        })
        resultType = 'unknown'
      } else resultType = compatible
    }
    resolved.push({
      leftColumn,
      rightColumn,
      leftIndex: leftIndex ?? null,
      rightIndex: rightIndex ?? null,
      outputName,
      rawHeader: outputName !== '' ? outputName : (leftColumn !== null && !leftColumn.synthetic ? leftColumn.rawHeader : rightColumn !== null && !rightColumn.synthetic ? rightColumn.rawHeader : ''),
      synthetic: outputName === '' && (leftColumn === null || leftColumn.synthetic) && (rightColumn === null || rightColumn.synthetic),
      resultType,
      leftType,
      rightType,
    })
  }

  for (const column of left.columns) {
    if (!usedLeft.has(column.id)) errors.push({
      code: 'unmapped-left-column',
      message: `Left column "${column.name || column.id}" is not included in the append plan.`,
      leftColumnId: column.id,
    })
  }
  for (const column of right.columns) {
    if (!usedRight.has(column.id)) errors.push({
      code: 'unmapped-right-column',
      message: `Right column "${column.name || column.id}" is not included in the append plan.`,
      rightColumnId: column.id,
    })
  }

  if (errors.length > 0) return { ok: false, errors }

  const occurrences = new Map<string, number>()
  const columns: Column[] = resolved.map((entry, index) => {
    const occurrence = (occurrences.get(entry.outputName) ?? 0) + 1
    occurrences.set(entry.outputName, occurrence)
    return {
      id: `append-column-${index + 1}`,
      name: entry.outputName,
      occurrence,
      rawHeader: entry.rawHeader,
      synthetic: entry.synthetic,
    }
  })

  const rows: Cell[][] = []
  const rowSources: AppendRowSource[] = []
  for (let rowIndex = 0; rowIndex < left.rows.length; rowIndex += 1) {
    const sourceRow = left.rows[rowIndex]!
    rows.push(resolved.map((entry) => entry.leftIndex === null ? '' : sourceRow[entry.leftIndex] ?? ''))
    rowSources.push({
      sourceSide: 'left',
      sourceName: options.leftSourceName ?? 'Left dataset',
      sourceRow: rowIndex + 1,
    })
  }
  for (let rowIndex = 0; rowIndex < right.rows.length; rowIndex += 1) {
    const sourceRow = right.rows[rowIndex]!
    rows.push(resolved.map((entry) => entry.rightIndex === null ? '' : sourceRow[entry.rightIndex] ?? ''))
    rowSources.push({
      sourceSide: 'right',
      sourceName: options.rightSourceName ?? 'Right dataset',
      sourceRow: rowIndex + 1,
    })
  }

  const columnTypes: AppendColumnTypeSummary[] = resolved.map((entry, index) => ({
    outputColumnId: columns[index]!.id,
    outputName: entry.outputName,
    leftType: entry.leftType,
    rightType: entry.rightType,
    resultType: entry.resultType,
  }))
  const mappedColumns = resolved.filter((entry) => entry.leftColumn !== null && entry.rightColumn !== null).length
  return {
    ok: true,
    dataset: { columns, rows },
    rowSources,
    columnTypes,
    summary: {
      leftRows: left.rows.length,
      rightRows: right.rows.length,
      totalRows,
      leftColumns: left.columns.length,
      rightColumns: right.columns.length,
      outputColumns: columns.length,
      mappedColumns,
      leftOnlyColumns: resolved.filter((entry) => entry.leftColumn !== null && entry.rightColumn === null).length,
      rightOnlyColumns: resolved.filter((entry) => entry.leftColumn === null && entry.rightColumn !== null).length,
    },
  }
}
