import type { OperationError } from '../operations/types.ts'
import type { Cell, Dataset } from '../types.ts'
import type { FormulaSummary } from './formula-like.ts'
import { summarizeFormulaLike } from './formula-like.ts'
import type { HeaderNotes, SerializeOptions } from './serialize.ts'
import { describeHeaderNotes, exportHeaders, serializeCsvWithStats } from './serialize.ts'

export interface ExportSummary {
  rowCount: number
  columnCount: number
  headerNotes: HeaderNotes
  /** Cells and headers containing at least one character above U+007F, counted once each. */
  nonAsciiCellCount: number
  formula: FormulaSummary
}

export type ExportAnalysisResult =
  | { ok: true; summary: ExportSummary }
  | { ok: false; errors: OperationError[] }

export interface ExportFileSuccess {
  ok: true
  bytes: Uint8Array
  byteLength: number
  rowCount: number
  columnCount: number
  mitigatedCount: number
  summary: ExportSummary
}

export type ExportFileResult = ExportFileSuccess | { ok: false; errors: OperationError[] }

const UTF8_BOM = [0xef, 0xbb, 0xbf] as const

const encoder = new TextEncoder()

/** `for...of` iterates code points, so a supplementary character is one test, not two. */
function containsNonAscii(value: Cell): boolean {
  for (const character of value) {
    if ((character.codePointAt(0) ?? 0) > 0x7f) return true
  }
  return false
}

/** Cells and headers with a character above U+007F, counted once per cell or header. */
function countNonAsciiCells(
  headers: readonly string[],
  rows: readonly (readonly Cell[])[],
): number {
  let count = 0
  for (const row of rows) {
    for (const value of row) {
      if (containsNonAscii(value)) count += 1
    }
  }
  for (const header of headers) {
    if (containsNonAscii(header)) count += 1
  }
  return count
}

export function createExportSummary(
  dataset: Dataset,
  rowSources?: readonly number[],
): ExportSummary {
  const headers = exportHeaders(dataset.columns)
  const formula =
    rowSources === undefined
      ? summarizeFormulaLike(headers, dataset.rows, dataset.columns)
      : summarizeFormulaLike(headers, dataset.rows, dataset.columns, rowSources)

  return {
    rowCount: dataset.rows.length,
    columnCount: dataset.columns.length,
    headerNotes: describeHeaderNotes(dataset.columns),
    nonAsciiCellCount: countNonAsciiCells(headers, dataset.rows),
    formula,
  }
}

/** The BOM belongs to the bytes, not to the serialized text. */
export function createExportFile(
  dataset: Dataset,
  rowSources: readonly number[] | undefined,
  options: SerializeOptions,
): ExportFileSuccess {
  const { text, mitigatedCount } = serializeCsvWithStats(dataset, options)
  const encoded = encoder.encode(text)
  let bytes: Uint8Array = encoded
  if (options.bom) {
    bytes = new Uint8Array(encoded.byteLength + UTF8_BOM.length)
    bytes.set(UTF8_BOM, 0)
    bytes.set(encoded, UTF8_BOM.length)
  }

  return {
    ok: true,
    bytes,
    byteLength: bytes.byteLength,
    rowCount: dataset.rows.length,
    columnCount: dataset.columns.length,
    mitigatedCount,
    summary: createExportSummary(dataset, rowSources),
  }
}
