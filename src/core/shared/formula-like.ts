import type { Cell, Column } from '../types.ts'

/**
 * Shared formula-like text detection.
 *
 * Export mitigation and shared dataset services must agree on what counts as
 * formula-like text. The logic is parser-neutral and lives here so neither CSV
 * export nor Excel service consumption owns a second implementation.
 */

/** The exact patterns in BEHAVIOR section 19; matching values are legitimate text. */
const PLAIN_NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/
const PHONE_LIKE = /^\+[\d\s().-]{5,}$/

const EXAMPLE_LIMIT = 20

export interface FormulaExample {
  /** 1-based imported record index; null for headers and when no row sources were given. */
  rowSource: number | null
  columnId: string
  value: Cell
}

export interface FormulaSummary {
  flaggedCellCount: number
  flaggedHeaderCount: number
  /** Column ids with at least one flagged value, in dataset order. */
  flaggedColumnIds: string[]
  /** Cells in row-major order, then headers; at most 20 entries. */
  examples: FormulaExample[]
}

export function isFormulaLike(value: Cell): boolean {
  const first = value.charAt(0)

  if (first === '=' || first === '@' || first === '\t' || first === '\r') return true
  if (first !== '+' && first !== '-') return false
  if (value === '+' || value === '-') return false

  return !PLAIN_NUMBER.test(value) && !PHONE_LIKE.test(value)
}

export function summarizeFormulaLike(
  headers: readonly string[],
  rows: readonly (readonly Cell[])[],
  columns: readonly Column[],
  rowSources?: readonly number[],
): FormulaSummary {
  const examples: FormulaExample[] = []
  const flaggedColumns = new Set<number>()
  let flaggedCellCount = 0
  let flaggedHeaderCount = 0

  const addExample = (rowSource: number | null, columnIndex: number, value: Cell): void => {
    if (examples.length >= EXAMPLE_LIMIT) return
    const column = columns[columnIndex]
    if (column === undefined) return
    examples.push({ rowSource, columnId: column.id, value })
  }

  for (const [rowIndex, row] of rows.entries()) {
    for (const [columnIndex] of columns.entries()) {
      const value = row[columnIndex] ?? ''
      if (!isFormulaLike(value)) continue
      flaggedCellCount += 1
      flaggedColumns.add(columnIndex)
      addExample(rowSources?.[rowIndex] ?? null, columnIndex, value)
    }
  }

  for (const [columnIndex] of columns.entries()) {
    const value = headers[columnIndex] ?? ''
    if (!isFormulaLike(value)) continue
    flaggedHeaderCount += 1
    flaggedColumns.add(columnIndex)
    addExample(null, columnIndex, value)
  }

  const flaggedColumnIds: string[] = []
  for (const [columnIndex, column] of columns.entries()) {
    if (flaggedColumns.has(columnIndex)) flaggedColumnIds.push(column.id)
  }

  return { flaggedCellCount, flaggedHeaderCount, flaggedColumnIds, examples }
}
