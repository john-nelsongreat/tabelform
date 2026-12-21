import { columnDisplayNames } from '../import/dataset.ts'
import type { Cell, Column, Dataset, Delimiter } from '../types.ts'
import { isFormulaLike } from './formula-like.ts'

export type ExportNewline = 'crlf' | 'lf'

export interface SerializeOptions {
  /** The BOM is a byte-level concern; the text never contains one. */
  bom: boolean
  newline: ExportNewline
  mitigateFormulaLike: boolean
  /**
   * The delimiter the data was read with (BEHAVIOR section 23). "auto" never reaches here
   * because it is resolved during import, so this is always a concrete character.
   */
  delimiter: Delimiter
  /** Optional UTF-8 byte ceiling checked record-by-record before joining the full output. */
  maxBytes?: number
}

export interface SerializeResult {
  text: string
  mitigatedCount: number
}

export interface HeaderNotes {
  emptyHeaderCount: number
  duplicateHeaderCount: number
  generatedHeaderCount: number
}

const MITIGATION_PREFIX = "'"

/**
 * Original columns keep the header cell exactly as imported; only synthetic columns, which
 * have no header cell of their own, use the generated display name.
 */
export function exportHeaders(columns: readonly Column[]): string[] {
  const displayNames = columnDisplayNames(columns)
  return columns.map((column, index) =>
    column.synthetic ? (displayNames[index] ?? '') : column.rawHeader,
  )
}

export function describeHeaderNotes(columns: readonly Column[]): HeaderNotes {
  let emptyHeaderCount = 0
  let duplicateHeaderCount = 0
  let generatedHeaderCount = 0

  for (const column of columns) {
    if (column.synthetic) {
      generatedHeaderCount += 1
    } else if (column.name === '') {
      emptyHeaderCount += 1
    } else if (column.occurrence > 1) {
      duplicateHeaderCount += 1
    }
  }

  return { emptyHeaderCount, duplicateHeaderCount, generatedHeaderCount }
}

function needsQuotes(field: Cell, delimiter: Delimiter): boolean {
  return (
    field.includes(delimiter) ||
    field.includes('"') ||
    field.includes('\r') ||
    field.includes('\n') ||
    field.trim() !== field
  )
}

function quoteField(field: Cell, delimiter: Delimiter): string {
  if (!needsQuotes(field, delimiter)) return field
  return `"${field.replaceAll('"', '""')}"`
}

function mitigated(value: Cell, enabled: boolean): { value: Cell; changed: boolean } {
  if (!enabled || !isFormulaLike(value)) return { value, changed: false }
  return { value: `${MITIGATION_PREFIX}${value}`, changed: true }
}

export function serializeCsvWithStats(
  dataset: Dataset,
  options: SerializeOptions,
): SerializeResult {
  const terminator = options.newline === 'crlf' ? '\r\n' : '\n'
  const headerFields: string[] = []
  let mitigatedCount = 0

  for (const header of exportHeaders(dataset.columns)) {
    const result = mitigated(header, options.mitigateFormulaLike)
    if (result.changed) mitigatedCount += 1
    headerFields.push(quoteField(result.value, options.delimiter))
  }

  const records: string[] = []
  const encoder = options.maxBytes === undefined ? undefined : new TextEncoder()
  let serializedBytes = 0
  const appendRecord = (record: string) => {
    if (encoder !== undefined) {
      serializedBytes += encoder.encode(record + terminator).byteLength
      if (serializedBytes > options.maxBytes!) {
        throw new RangeError('The serialized CSV would exceed the remaining batch output byte limit.')
      }
    }
    records.push(record)
  }
  appendRecord(headerFields.join(options.delimiter))
  for (const row of dataset.rows) {
    const fields: string[] = []
    for (const [columnIndex] of dataset.columns.entries()) {
      const result = mitigated(row[columnIndex] ?? '', options.mitigateFormulaLike)
      if (result.changed) mitigatedCount += 1
      fields.push(quoteField(result.value, options.delimiter))
    }
    appendRecord(fields.join(options.delimiter))
  }

  return { text: records.map((record) => `${record}${terminator}`).join(''), mitigatedCount }
}

export function serializeCsv(dataset: Dataset, options: SerializeOptions): string {
  return serializeCsvWithStats(dataset, options).text
}
