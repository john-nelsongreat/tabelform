import type { Cell, Column } from '../types.ts'
import type { AppliedStep, ChangedValueExample } from './types.ts'

const EXAMPLE_LIMIT = 20

/**
 * String.prototype.trim on the selected columns. Zero-width spaces are not
 * whitespace for trim, so they survive (documented limitation).
 */
export function applyTrim(
  columns: readonly Column[],
  rows: readonly Cell[][],
  rowSources: readonly number[],
  columnIndexes: readonly number[],
): AppliedStep {
  const affected = new Set<number>()
  const changedValues: ChangedValueExample[] = []
  const nextRows: Cell[][] = []
  let valuesChanged = 0

  for (const [rowIndex, row] of rows.entries()) {
    const rowSource = rowSources[rowIndex] ?? rowIndex + 1
    let nextRow: Cell[] | null = null

    for (const columnIndex of columnIndexes) {
      const before = row[columnIndex] ?? ''
      const after = before.trim()
      if (after === before) continue

      if (nextRow === null) nextRow = [...row]
      nextRow[columnIndex] = after
      valuesChanged += 1
      affected.add(columnIndex)

      if (changedValues.length < EXAMPLE_LIMIT) {
        const column = columns[columnIndex]
        if (column !== undefined) {
          changedValues.push({ rowSource, columnId: column.id, before, after })
        }
      }
    }

    nextRows.push(nextRow ?? row)
  }

  const columnsAffected: string[] = []
  for (const columnIndex of [...affected].sort((left, right) => left - right)) {
    const column = columns[columnIndex]
    if (column !== undefined) columnsAffected.push(column.id)
  }

  return {
    rows: nextRows,
    rowSources: [...rowSources],
    report: {
      type: 'trim',
      rowsIn: rows.length,
      rowsOut: nextRows.length,
      rowsRemoved: 0,
      valuesChanged,
      columnsAffected,
      examples: { changedValues, removedRows: [] },
    },
  }
}
