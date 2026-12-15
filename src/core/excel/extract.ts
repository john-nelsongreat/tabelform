/**
 * B5.4 — Worksheet cell-data extraction and projection.
 *
 * The approved XLSX data reader lives behind `ExcelWorksheetDataReader` in the
 * dedicated Worker. This module is deliberately parser-neutral: it receives an
 * already-read worksheet grid, preserves source value semantics as text, and
 * projects a selected header row through `createExcelWorksheetDatasetProjection()`.
 * It never evaluates formulas and never mutates the workbook bytes or the grid.
 */
import type { Column, ColumnKind, LogicalKind } from '../types'
import {
  createExcelWorksheetDatasetProjection,
  type ExcelWorksheetDatasetProjection,
} from './model'

/** Values the approved reader can return after `trim: false` and identity number parsing. */
export type ExcelRawCellValue = string | number | boolean | Date | null

export interface ExcelWorksheetData {
  sheetName: string
  /** Source row 1 is the first entry; the reader inserts empty rows for leading gaps. */
  rows: readonly (readonly ExcelRawCellValue[])[]
}

/**
 * Parser boundary. Implementations may read one selected worksheet but must never
 * inspect or extract cells before `inspectExcelWorkbook()` has passed in the Worker.
 */
export interface ExcelWorksheetDataReader {
  readWorksheet(bytes: Uint8Array, sheetName: string): Promise<ExcelWorksheetData>
}

export interface ExcelWorksheetSelection {
  id: string
  name: string
  index: number
  visibility: 'visible' | 'hidden' | 'very-hidden'
  rowCount: number
  columnCount: number
  formulaCellAddresses?: readonly string[]
  emptyStringCellAddresses?: readonly string[]
  cellSemanticsComplete?: boolean
}

export type ExcelExtractionWarningCode =
  | 'duplicate-header'
  | 'empty-header'
  | 'short-row-padded'
  | 'date-values-normalized'
  | 'boolean-values-normalized'
  | 'cached-formula-values'

export interface ExcelExtractionWarning {
  code: ExcelExtractionWarningCode
  message: string
  /** 1-based source column positions the warning is about, where relevant. */
  columnPositions?: number[]
  /** 1-based source row indexes the warning is about, where relevant. */
  rowSourceIndexes?: number[]
}

export type ExcelExtractionErrorCode =
  | 'empty-worksheet'
  | 'header-row-out-of-range'
  | 'invalid-header-row'
  | 'workbook-not-inspected'
  | 'worksheet-not-found'
  | 'reader-failed'

export interface ExcelExtractionError {
  code: ExcelExtractionErrorCode
  message: string
}

/** Explicit, testable statement of how reader values are represented. */
export interface ExcelValueSemantics {
  numbers: 'source-lexeme'
  dates: 'iso-8601-utc'
  booleans: 'TRUE/FALSE'
  formulaValues: 'cached-values-not-recalculated' | 'not-present'
  errorValues: 'blank'
  emptyCells: 'preserved'
  trailingEmptyCells: 'omitted-by-reader'
}

export interface ExcelWorksheetExtractionInput {
  datasetId: string
  workbookId: string
  fileName: string
  revision: number
  headerRowIndex: number
  worksheet: ExcelWorksheetSelection
  data: ExcelWorksheetData
  /** True when B5.3 fidelity metadata found formula cells in the workbook. */
  hasFormulaCells?: boolean
}

export type ExcelWorksheetExtractionResult =
  | {
      ok: true
      projection: ExcelWorksheetDatasetProjection
      worksheet: ExcelWorksheetSelection
      headerRowIndex: number
      headerLabels: readonly string[]
      ignoredRowCount: number
      warnings: readonly ExcelExtractionWarning[]
      valueSemantics: ExcelValueSemantics
    }
  | {
      ok: false
      errors: readonly ExcelExtractionError[]
    }

const TRAILING_SUFFIX = /^(.*) \((\d+)\)$/
const LEADING_ZERO_INTEGER = /^[+-]?0\d+$/
const INTEGER_TEXT = /^[+-]?\d+$/
const NUMBER_TEXT = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/

function extractionError(
  code: ExcelExtractionErrorCode,
  message: string,
): ExcelExtractionError {
  return { code, message }
}

export function isExcelRawCellEmpty(value: ExcelRawCellValue | undefined): boolean {
  return value === null || value === undefined || value === ''
}

/** Convert one reader value to the shared string-only tabular contract. */
export function excelCellToText(value: ExcelRawCellValue | undefined): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number') return String(value)
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : value.toISOString()
  }
  return String(value)
}

/** Mirrors the shared display-name rules without importing the CSV parser module. */
function columnDisplayNamesFor(rawHeaders: readonly string[]): string[] {
  const prepared: Column[] = []
  const occurrences = new Map<string, number>()
  for (const [index, rawHeader] of rawHeaders.entries()) {
    const name = rawHeader.trim()
    const occurrence = (occurrences.get(name) ?? 0) + 1
    occurrences.set(name, occurrence)
    prepared.push({
      id: `col${index + 1}`,
      name,
      occurrence,
      rawHeader,
      synthetic: false,
    })
  }

  const literalNames = new Set<string>()
  for (const column of prepared) {
    if (column.name !== '') literalNames.add(column.name)
  }

  const assigned = new Set<string>()
  return prepared.map((column, index) => {
    const candidate =
      column.name === ''
        ? `Column ${index + 1}`
        : column.occurrence > 1
          ? `${column.name} (${column.occurrence})`
          : column.name
    let name = candidate
    if (assigned.has(candidate) || (literalNames.has(candidate) && candidate !== column.name)) {
      const suffix = TRAILING_SUFFIX.exec(candidate)
      const stem = suffix?.[1] ?? candidate
      let next = suffix?.[2] === undefined ? 2 : Number(suffix[2]) + 1
      while (assigned.has(`${stem} (${next})`)) next += 1
      name = `${stem} (${next})`
    }
    assigned.add(name)
    return name
  })
}

interface ColumnInference {
  kind: LogicalKind
  source: ColumnKind['source']
  unparsedCount: number
  sampleUnparsed: ColumnKind['sampleUnparsed']
}

function inferColumnKind(
  values: readonly { raw: ExcelRawCellValue | undefined; rowSource: number }[],
): ColumnInference {
  const nonEmpty = values.filter((entry) => !isExcelRawCellEmpty(entry.raw))
  if (nonEmpty.length === 0) {
    return { kind: 'text', source: 'unspecified', unparsedCount: 0, sampleUnparsed: [] }
  }

  const allDates = nonEmpty.every((entry) => entry.raw instanceof Date)
  if (allDates) {
    return { kind: 'date', source: 'workbook-format', unparsedCount: 0, sampleUnparsed: [] }
  }

  const allBooleans = nonEmpty.every((entry) => typeof entry.raw === 'boolean')
  if (allBooleans) {
    return { kind: 'boolean', source: 'workbook-format', unparsedCount: 0, sampleUnparsed: [] }
  }

  const textValues = nonEmpty.map((entry) => excelCellToText(entry.raw))
  const allNumericText = textValues.every((value) => NUMBER_TEXT.test(value))
  if (allNumericText) {
    const hasLeadingZeroIdentifier = nonEmpty.some(
      (entry) => typeof entry.raw === 'string' && LEADING_ZERO_INTEGER.test(entry.raw),
    )
    if (hasLeadingZeroIdentifier && textValues.every((value) => INTEGER_TEXT.test(value))) {
      return { kind: 'identifier', source: 'unspecified', unparsedCount: 0, sampleUnparsed: [] }
    }
    return { kind: 'numeric', source: 'unspecified', unparsedCount: 0, sampleUnparsed: [] }
  }

  return { kind: 'text', source: 'unspecified', unparsedCount: 0, sampleUnparsed: [] }
}

function dedupeNumbers(values: readonly number[]): number[] {
  return [...new Set(values)]
}

/**
 * Extract the selected worksheet grid. Rows above the header are ignored but counted;
 * rows after it retain their 1-based source indexes, including fully blank rows. Every
 * projected row is rectangular. Display headers are unique, matching the shared rules.
 */
export function extractExcelWorksheet(
  input: ExcelWorksheetExtractionInput,
): ExcelWorksheetExtractionResult {
  const { headerRowIndex, data } = input
  if (!Number.isInteger(headerRowIndex) || headerRowIndex < 1) {
    return {
      ok: false,
      errors: [
        extractionError(
          'invalid-header-row',
          'The header row must be a whole worksheet row number of 1 or more.',
        ),
      ],
    }
  }

  const width = data.rows
    .slice(headerRowIndex - 1)
    .reduce((widest, row) => Math.max(widest, row.length), 0)
  if (data.rows.length === 0 || data.rows.every((row) => row.length === 0)) {
    return {
      ok: false,
      errors: [
        extractionError(
          'empty-worksheet',
          `Worksheet "${input.worksheet.name}" contains no cells to preview.`,
        ),
      ],
    }
  }

  if (headerRowIndex > data.rows.length) {
    return {
      ok: false,
      errors: [
        extractionError(
          'header-row-out-of-range',
          `Header row ${headerRowIndex} does not exist; worksheet "${input.worksheet.name}" has ${data.rows.length} row(s) with cells or gaps.`,
        ),
      ],
    }
  }

  if (width === 0) {
    return {
      ok: false,
      errors: [
        extractionError(
          'empty-worksheet',
          `Worksheet "${input.worksheet.name}" has no cells at or below the selected header row.`,
        ),
      ],
    }
  }

  const rawHeaderRow = data.rows[headerRowIndex - 1] ?? []
  const rawHeaders = Array.from({ length: width }, (_, index) =>
    excelCellToText(rawHeaderRow[index]),
  )
  const columnNames = columnDisplayNamesFor(rawHeaders)
  const dataRows = data.rows.slice(headerRowIndex)
  const sourceRowIndexes = dataRows.map((_, index) => headerRowIndex + index + 1)

  const rows = dataRows.map((row) =>
    Array.from({ length: width }, (_, index) => excelCellToText(row[index])),
  )

  const kinds: ColumnKind[] = Array.from({ length: width }, (_, columnIndex) => {
    const inference = inferColumnKind(
      dataRows.map((row, rowIndex) => ({
        raw: row[columnIndex],
        rowSource: sourceRowIndexes[rowIndex]!,
      })),
    )
    return {
      columnId: `col${columnIndex + 1}`,
      ...inference,
    }
  })
  const sourceColumnIndexes = Array.from({ length: width }, (_, index) => index + 1)

  const projection = createExcelWorksheetDatasetProjection({
    datasetId: input.datasetId,
    workbookId: input.workbookId,
    worksheetId: input.worksheet.id,
    worksheetName: input.worksheet.name,
    fileName: input.fileName,
    revision: input.revision,
    headerRowIndex,
    columns: columnNames,
    rows,
    kinds,
    sourceRowIndexes,
    sourceColumnIndexes,
    formulaCellAddresses: input.worksheet.formulaCellAddresses ?? [],
    emptyStringCellAddresses: input.worksheet.emptyStringCellAddresses ?? [],
    cellSemanticsComplete: input.worksheet.cellSemanticsComplete === true,
  })

  const warnings: ExcelExtractionWarning[] = []
  const normalizedHeaders = rawHeaders.map((header) => header.trim())
  for (let index = 0; index < normalizedHeaders.length; index += 1) {
    const name = normalizedHeaders[index]!
    if (name === '') {
      warnings.push({
        code: 'empty-header',
        message: `Empty header in column ${index + 1}; it displays as "${columnNames[index]}".`,
        columnPositions: [index + 1],
      })
      continue
    }
    if (normalizedHeaders.indexOf(name) !== index) continue
    const matchingPositions = normalizedHeaders
      .map((header, position) => (header === name ? position + 1 : null))
      .filter((position): position is number => position !== null)
    if (matchingPositions.length > 1) {
      warnings.push({
        code: 'duplicate-header',
        message:
          `Duplicate header "${name}"; later columns display with numeric suffixes.`,
        columnPositions: matchingPositions,
      })
    }
  }

  const shortRowIndexes = dataRows
    .map((row, index) => (row.length < width ? sourceRowIndexes[index]! : null))
    .filter((value): value is number => value !== null)
  if (shortRowIndexes.length > 0) {
    warnings.push({
      code: 'short-row-padded',
      message: `${shortRowIndexes.length} data row(s) had fewer cells than the widest row and were padded with empty strings.`,
      rowSourceIndexes: dedupeNumbers(shortRowIndexes),
    })
  }

  const hasDates = dataRows.some((row) => row.some((value) => value instanceof Date))
  if (hasDates) {
    warnings.push({
      code: 'date-values-normalized',
      message:
        'Date-formatted cells are shown as ISO 8601 timestamps in UTC; the workbook date serial is not displayed.',
    })
  }
  const hasBooleans = dataRows.some((row) => row.some((value) => typeof value === 'boolean'))
  if (hasBooleans) {
    warnings.push({
      code: 'boolean-values-normalized',
      message: 'Boolean cells are shown as TRUE or FALSE.',
    })
  }
  if (input.hasFormulaCells === true) {
    warnings.push({
      code: 'cached-formula-values',
      message:
        'Formula cells are shown using the saved cached result. Tabelform does not recalculate formulas.',
    })
  }

  return {
    ok: true,
    projection,
    worksheet: input.worksheet,
    headerRowIndex,
    headerLabels: columnNames,
    ignoredRowCount: headerRowIndex - 1,
    warnings,
    valueSemantics: {
      numbers: 'source-lexeme',
      dates: 'iso-8601-utc',
      booleans: 'TRUE/FALSE',
      formulaValues:
        input.hasFormulaCells === true ? 'cached-values-not-recalculated' : 'not-present',
      errorValues: 'blank',
      emptyCells: 'preserved',
      trailingEmptyCells: 'omitted-by-reader',
    },
  }
}
