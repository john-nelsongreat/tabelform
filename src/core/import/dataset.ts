import type { Cell, Column, Dataset, ImportWarning } from '../types.ts'

export interface BuildDatasetResult {
  dataset: Dataset
  warnings: ImportWarning[]
  ignoredRecords: Cell[][]
}

/** Matches a display name that already ends with a numeric suffix, as in `Name (2)`. */
const TRAILING_SUFFIX = /^(.*) \((\d+)\)$/

/**
 * Display names are unique within a dataset; recipe identity is not (see `Column`).
 * Names are decided left to right: the first column with a header text keeps that text,
 * later ones get ` (occurrence)`, an empty header reads `Column N` by its position, and a
 * synthetic column reads `Extra k`. A candidate that would repeat a literal header text or
 * an already assigned name takes the next free numeric suffix instead.
 */
export function columnDisplayNames(columns: readonly Column[]): string[] {
  const literalNames = new Set<string>()
  for (const column of columns) {
    if (!column.synthetic && column.name !== '') literalNames.add(column.name)
  }

  const assigned = new Set<string>()
  const names: string[] = []
  let syntheticCount = 0

  for (const [index, column] of columns.entries()) {
    if (column.synthetic) syntheticCount += 1
    const candidate = baseDisplayName(column, index, syntheticCount)
    const name = nextFreeName(candidate, column, literalNames, assigned)
    assigned.add(name)
    names.push(name)
  }

  return names
}

function baseDisplayName(column: Column, index: number, syntheticCount: number): string {
  if (column.synthetic) return `Extra ${syntheticCount}`
  if (column.name === '') return `Column ${index + 1}`
  if (column.occurrence > 1) return `${column.name} (${column.occurrence})`
  return column.name
}

function nextFreeName(
  candidate: string,
  column: Column,
  literalNames: ReadonlySet<string>,
  assigned: ReadonlySet<string>,
): string {
  if (!isTaken(candidate, column, literalNames, assigned)) return candidate

  const suffix = TRAILING_SUFFIX.exec(candidate)
  const suffixNumber = suffix?.[2]
  const stem = suffix?.[1] ?? candidate
  let next = suffixNumber === undefined ? 2 : Number(suffixNumber) + 1
  while (isTaken(`${stem} (${next})`, column, literalNames, assigned)) next += 1
  return `${stem} (${next})`
}

// A header column may always keep its own header text; that is what the user wrote.
function isTaken(
  candidate: string,
  column: Column,
  literalNames: ReadonlySet<string>,
  assigned: ReadonlySet<string>,
): boolean {
  if (assigned.has(candidate)) return true
  const isOwnLiteral = !column.synthetic && candidate === column.name
  return literalNames.has(candidate) && !isOwnLiteral
}

export function buildDataset(records: Cell[][], headerRecordIndex: number): BuildDatasetResult {
  const headerIndex = headerRecordIndex - 1
  const header = records[headerIndex] ?? []
  const ignoredRecords = records.slice(0, headerIndex)
  const dataRecords = records.slice(headerRecordIndex)

  const columns: Column[] = []
  const warnings: ImportWarning[] = []
  const occurrences = new Map<string, number>()

  const addColumn = (rawHeader: string, synthetic: boolean): void => {
    const name = rawHeader.trim()
    const occurrence = (occurrences.get(name) ?? 0) + 1
    occurrences.set(name, occurrence)
    columns.push({ id: `col${columns.length + 1}`, name, occurrence, rawHeader, synthetic })
  }

  for (let index = 0; index < header.length; index += 1) {
    const rawHeader = header[index] ?? ''
    const name = rawHeader.trim()
    addColumn(rawHeader, false)
    if (name === '') {
      warnings.push({
        code: 'empty-header',
        message:
          `Empty header in column ${index + 1}; the column has no name and displays as ` +
          `"Column ${index + 1}" when that label is free.`,
      })
      continue
    }
    if (occurrences.get(name) === 2) {
      warnings.push({
        code: 'duplicate-header',
        message:
          `Duplicate header "${name}"; columns after the first are referenced ` +
          'with occurrence 2, 3, and so on.',
      })
    }
  }

  const headerWidth = columns.length
  let maxWidth = headerWidth
  const extraRows: number[] = []
  for (const [index, row] of dataRecords.entries()) {
    if (row.length > headerWidth) extraRows.push(index + 1)
    if (row.length > maxWidth) maxWidth = row.length
  }
  for (let added = 0; added < maxWidth - headerWidth; added += 1) addColumn('', true)

  const width = columns.length
  const shortRows: number[] = []
  const rows = dataRecords.map((row, index) => {
    if (row.length < headerWidth) shortRows.push(index + 1)
    if (row.length >= width) return [...row]
    return [...row, ...Array.from({ length: width - row.length }, () => '')]
  })

  if (shortRows.length > 0) {
    warnings.push({
      code: 'short-row-padded',
      message: `${shortRows.length} data row(s) had fewer cells than the header and were padded with empty strings.`,
      recordIndexes: shortRows,
    })
  }
  if (extraRows.length > 0) {
    warnings.push({
      code: 'extra-columns-added',
      message:
        `${extraRows.length} data row(s) were wider than the header; ` +
        `${width - headerWidth} extra column(s) were added for the extra cells.`,
      recordIndexes: extraRows,
    })
  }

  return { dataset: { columns, rows }, warnings, ignoredRecords }
}
