import type { Cell } from '../types.ts'
import type { AppliedStep, RemovedRowExample } from './types.ts'

const EXAMPLE_LIMIT = 20

/**
 * A row is empty when every cell is "" after trimming. Trimming is only used
 * for the comparison; the operation never modifies cells.
 */
export function applyRemoveEmptyRows(
  rows: readonly Cell[][],
  rowSources: readonly number[],
): AppliedStep {
  const nextRows: Cell[][] = []
  const nextSources: number[] = []
  const removedRows: RemovedRowExample[] = []
  let rowsRemoved = 0

  for (const [rowIndex, row] of rows.entries()) {
    if (row.every((cell) => cell.trim() === '')) {
      rowsRemoved += 1
      if (removedRows.length < EXAMPLE_LIMIT) {
        removedRows.push({
          rowSource: rowSources[rowIndex] ?? rowIndex + 1,
          cells: [...row],
        })
      }
      continue
    }

    nextRows.push(row)
    nextSources.push(rowSources[rowIndex] ?? rowIndex + 1)
  }

  return {
    rows: nextRows,
    rowSources: nextSources,
    report: {
      type: 'removeEmptyRows',
      rowsIn: rows.length,
      rowsOut: nextRows.length,
      rowsRemoved,
      valuesChanged: 0,
      columnsAffected: [],
      examples: { changedValues: [], removedRows },
    },
  }
}
