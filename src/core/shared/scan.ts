import type { DatasetView } from '../types.ts'
import { containsNonAscii } from './text.ts'

/**
 * One bounded, read-only cell scan shared by dataset analysis and quality
 * summaries. It counts structural facts only; it never parses, infers or
 * rewrites values.
 */
export interface DatasetViewCellScan {
  emptyCellCount: number
  emptyHeaderCount: number
  nonAsciiCellCount: number
  /** Empty cells per column, in dataset column order. */
  columnEmptyCounts: readonly number[]
  /** 0-based indexes of rows whose cells are all empty. */
  emptyRowIndexes: readonly number[]
  /** 0-based indexes of columns whose cells are all empty; empty when rowCount is 0. */
  emptyColumnIndexes: readonly number[]
}

export function scanDatasetViewCells(view: DatasetView): DatasetViewCellScan {
  const columnEmptyCounts = Array.from({ length: view.columns.length }, () => 0)
  const emptyRowIndexes: number[] = []
  let emptyCellCount = 0
  let nonAsciiCellCount = 0

  for (const [rowIndex, row] of view.rows.entries()) {
    let rowIsEmpty = true
    for (const [columnIndex, value] of row.entries()) {
      if (value === '') {
        emptyCellCount += 1
        columnEmptyCounts[columnIndex] = (columnEmptyCounts[columnIndex] ?? 0) + 1
      } else {
        rowIsEmpty = false
      }
      if (containsNonAscii(value)) nonAsciiCellCount += 1
    }
    if (rowIsEmpty) emptyRowIndexes.push(rowIndex)
  }

  let emptyHeaderCount = 0
  for (const header of view.columns) {
    if (header.trim() === '') emptyHeaderCount += 1
    if (containsNonAscii(header)) nonAsciiCellCount += 1
  }

  const emptyColumnIndexes =
    view.rows.length === 0
      ? []
      : columnEmptyCounts.flatMap((count, index) =>
          count === view.rows.length ? [index] : [],
        )

  return {
    emptyCellCount,
    emptyHeaderCount,
    nonAsciiCellCount,
    columnEmptyCounts,
    emptyRowIndexes,
    emptyColumnIndexes,
  }
}
