import type { Cell, Column, Dataset, ImportWarning } from '../types.ts'

export interface BuildDatasetResult {
  dataset: Dataset
  warnings: ImportWarning[]
  ignoredRecords: Cell[][]
}

export function columnDisplayName(column: Column): string {
  return column.occurrence > 1 ? `${column.name} (${column.occurrence})` : column.name
}

export function buildDataset(records: Cell[][], headerRecordIndex: number): BuildDatasetResult {
  const headerIndex = headerRecordIndex - 1
  const header = records[headerIndex] ?? []
  const ignoredRecords = records.slice(0, headerIndex)
  const dataRecords = records.slice(headerRecordIndex)

  const columns: Column[] = []
  const warnings: ImportWarning[] = []
  const occurrences = new Map<string, number>()

  for (let index = 0; index < header.length; index += 1) {
    const rawHeader = header[index] ?? ''
    const trimmed = rawHeader.trim()

    if (trimmed === '') {
      const name = `Column ${index + 1}`
      columns.push({ id: `col${index + 1}`, name, occurrence: 1, rawHeader })
      warnings.push({
        code: 'empty-header',
        message: `Empty header in column ${index + 1}; using "${name}".`,
      })
      continue
    }

    const occurrence = (occurrences.get(trimmed) ?? 0) + 1
    occurrences.set(trimmed, occurrence)
    columns.push({ id: `col${index + 1}`, name: trimmed, occurrence, rawHeader })
    if (occurrence === 2) {
      warnings.push({
        code: 'duplicate-header',
        message:
          `Duplicate header "${trimmed}"; columns after the first are referenced ` +
          'with occurrence 2, 3, and so on.',
      })
    }
  }

  const shortRows: number[] = []
  const longRows: number[] = []
  const width = columns.length
  const rows = dataRecords.map((row, index) => {
    if (row.length < width) {
      shortRows.push(index + 1)
      return [...row, ...Array.from({ length: width - row.length }, () => '')]
    }
    if (row.length > width) longRows.push(index + 1)
    return [...row]
  })

  if (shortRows.length > 0) {
    warnings.push({
      code: 'short-row-padded',
      message: `${shortRows.length} data row(s) had fewer cells than the header and were padded with empty strings.`,
      recordIndexes: shortRows,
    })
  }
  if (longRows.length > 0) {
    warnings.push({
      code: 'long-row-extra-cells',
      message: `${longRows.length} data row(s) had more cells than the header; the extra cells were kept.`,
      recordIndexes: longRows,
    })
  }

  return { dataset: { columns, rows }, warnings, ignoredRecords }
}
