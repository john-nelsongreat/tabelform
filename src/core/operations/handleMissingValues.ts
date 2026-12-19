import type { Cell, Column } from '../types.ts'
import type {
  AppliedStep,
  ChangedValueExample,
  RemovedRowExample,
  StepNote,
} from './types.ts'

const EXAMPLE_LIMIT = 20

export interface HandleMissingValuesOptions {
  /** Selected columns in the order the operation lists them. */
  columnIndexes: readonly number[]
  action: { kind: 'dropRows'; match: 'any' | 'all' } | { kind: 'fill'; value: string }
}

/** Missing means an exactly empty cell; whitespace-only cells are counted, not treated as missing. */
function whitespaceOnlyCount(
  rows: readonly Cell[][],
  columnIndexes: readonly number[],
): number {
  let count = 0
  for (const row of rows) {
    for (const columnIndex of columnIndexes) {
      const cell = row[columnIndex] ?? ''
      if (cell !== '' && cell.trim() === '') count += 1
    }
  }
  return count
}

function columnIds(columns: readonly Column[], indexes: readonly number[]): string[] {
  const affected: string[] = []
  for (const columnIndex of [...indexes].sort((left, right) => left - right)) {
    const column = columns[columnIndex]
    if (column !== undefined) affected.push(column.id)
  }
  return affected
}

function notesFor(count: number): StepNote[] | undefined {
  return count > 0 ? [{ code: 'whitespace-only-cells-not-missing', count }] : undefined
}

export function applyHandleMissingValues(
  columns: readonly Column[],
  rows: readonly Cell[][],
  rowSources: readonly number[],
  options: HandleMissingValuesOptions,
): AppliedStep {
  const whitespaceOnly = whitespaceOnlyCount(rows, options.columnIndexes)
  const notes = notesFor(whitespaceOnly)
  const noteFields = notes === undefined ? {} : { notes }

  if (options.action.kind === 'dropRows') {
    const nextRows: Cell[][] = []
    const nextSources: number[] = []
    const removedRows: RemovedRowExample[] = []
    let rowsRemoved = 0

    for (const [rowIndex, row] of rows.entries()) {
      const missing = options.columnIndexes.map(
        (columnIndex) => (row[columnIndex] ?? '') === '',
      )
      const shouldDrop =
        options.action.match === 'any' ? missing.some(Boolean) : missing.every(Boolean)

      if (shouldDrop) {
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
        type: 'handleMissingValues',
        rowsIn: rows.length,
        rowsOut: nextRows.length,
        rowsRemoved,
        valuesChanged: 0,
        columnsAffected: columnIds(columns, options.columnIndexes),
        examples: { changedValues: [], removedRows },
        ...noteFields,
      },
    }
  }

  const value = options.action.value
  const nextRows: Cell[][] = []
  const changedValues: ChangedValueExample[] = []
  const affected = new Set<number>()
  let valuesChanged = 0

  for (const [rowIndex, row] of rows.entries()) {
    const rowSource = rowSources[rowIndex] ?? rowIndex + 1
    let nextRow: Cell[] | null = null

    for (const columnIndex of options.columnIndexes) {
      if ((row[columnIndex] ?? '') !== '') continue

      if (nextRow === null) nextRow = [...row]
      nextRow[columnIndex] = value
      valuesChanged += 1
      affected.add(columnIndex)

      if (changedValues.length < EXAMPLE_LIMIT) {
        const column = columns[columnIndex]
        if (column !== undefined) {
          changedValues.push({ rowSource, columnId: column.id, before: '', after: value })
        }
      }
    }

    nextRows.push(nextRow ?? row)
  }

  return {
    rows: nextRows,
    rowSources: [...rowSources],
    report: {
      type: 'handleMissingValues',
      rowsIn: rows.length,
      rowsOut: nextRows.length,
      rowsRemoved: 0,
      valuesChanged,
      columnsAffected: columnIds(columns, [...affected]),
      examples: { changedValues, removedRows: [] },
      ...noteFields,
    },
  }
}
