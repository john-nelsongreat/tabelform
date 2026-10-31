import type { Cell } from '../types.ts'
import type { AppliedStep, RemovedRowExample } from './types.ts'

const EXAMPLE_LIMIT = 20

export interface RemoveDuplicatesOptions {
  /** Key columns in dataset order. */
  keyColumnIndexes: readonly number[]
  /** Key column ids in dataset order, used for the report. */
  keyColumnIds: readonly string[]
  keep: 'first' | 'last'
  caseSensitive: boolean
  compareAfterTrim: boolean
}

/**
 * Keys are length-prefixed JSON arrays, so cell values containing separators cannot
 * collide. Case folding and trimming affect the comparison only; cells stay untouched.
 */
function comparisonKey(
  row: readonly Cell[],
  keyColumnIndexes: readonly number[],
  caseSensitive: boolean,
  compareAfterTrim: boolean,
): string {
  const values: string[] = []
  for (const columnIndex of keyColumnIndexes) {
    let value = row[columnIndex] ?? ''
    if (compareAfterTrim) value = value.trim()
    if (!caseSensitive) value = value.toLowerCase()
    values.push(value)
  }
  return JSON.stringify(values)
}

export function applyRemoveDuplicates(
  rows: readonly Cell[][],
  rowSources: readonly number[],
  options: RemoveDuplicatesOptions,
): AppliedStep {
  const keys = rows.map((row) =>
    comparisonKey(row, options.keyColumnIndexes, options.caseSensitive, options.compareAfterTrim),
  )

  const keptIndexByKey = new Map<string, number>()
  for (const [rowIndex, key] of keys.entries()) {
    if (options.keep === 'last' || !keptIndexByKey.has(key)) {
      keptIndexByKey.set(key, rowIndex)
    }
  }

  const nextRows: Cell[][] = []
  const nextSources: number[] = []
  const removedRows: RemovedRowExample[] = []
  let rowsRemoved = 0

  for (const [rowIndex, row] of rows.entries()) {
    const key = keys[rowIndex] ?? ''
    const keptIndex = keptIndexByKey.get(key)
    if (keptIndex === undefined) continue

    if (keptIndex !== rowIndex) {
      rowsRemoved += 1
      if (removedRows.length < EXAMPLE_LIMIT) {
        const keptRowSource = rowSources[keptIndex] ?? keptIndex + 1
        removedRows.push({
          rowSource: rowSources[rowIndex] ?? rowIndex + 1,
          cells: [...row],
          keptRowSource,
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
      type: 'removeDuplicates',
      rowsIn: rows.length,
      rowsOut: nextRows.length,
      rowsRemoved,
      valuesChanged: 0,
      columnsAffected: rowsRemoved > 0 ? [...options.keyColumnIds] : [],
      examples: { changedValues: [], removedRows },
    },
  }
}
