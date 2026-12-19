import { SheetWriter } from '@xlsxflow/core'

import { exportHeaders } from '../core/export/serialize'
import type { Dataset } from '../core/types'
import type { XlsxWriterResult } from '../core/export/xlsx-result'

export const XLSX_OUTPUT_LIMIT_BYTES = 256 * 1024 * 1024
export const XLSX_MAX_DATA_CELLS = 3_000_000
export const XLSX_MAX_ROWS_PER_SHEET = 1_048_576
export const XLSX_MAX_COLUMNS_PER_SHEET = 16_384
export const XLSX_MAX_CELL_TEXT_LENGTH = 32_767

const XLSX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

export function getXlsxSheetCount(rowCount: number): number {
  const maxDataRowsPerSheet = XLSX_MAX_ROWS_PER_SHEET - 1
  return Math.max(1, Math.ceil(rowCount / maxDataRowsPerSheet))
}

export type { XlsxWriterErrorCode, XlsxWriterResult } from '../core/export/xlsx-result'

export interface XlsxWriterOptions {
  signal?: AbortSignal
  maxOutputBytes?: number
}

/**
 * New-workbook-only adapter. It never opens or rewrites an existing source workbook.
 * All cell values cross the boundary as strings, so identifiers, leading zeroes and
 * formula-like text remain text. The writer package is imported only from Worker code.
 */
export async function createXlsxWorkbook(
  dataset: Dataset,
  options: XlsxWriterOptions = {},
): Promise<XlsxWriterResult> {
  if (dataset === null || typeof dataset !== 'object') {
    return {
      ok: false,
      code: 'invalid-dataset',
      message: 'The workbook dataset is unavailable.',
    }
  }
  const { columns, rows } = dataset
  const columnCount = Array.isArray(columns) ? columns.length : 0
  const rowCount = Array.isArray(rows) ? rows.length : 0
  const requestedOutputLimit = options.maxOutputBytes ?? XLSX_OUTPUT_LIMIT_BYTES
  const maxOutputBytes = Math.min(requestedOutputLimit, XLSX_OUTPUT_LIMIT_BYTES)

  if (!Number.isSafeInteger(maxOutputBytes) || maxOutputBytes <= 0) {
    return {
      ok: false,
      code: 'invalid-dataset',
      message: 'The XLSX output budget is invalid.',
    }
  }
  if (options.signal?.aborted) {
    return { ok: false, code: 'cancelled', message: 'The XLSX export was cancelled.' }
  }

  if (!Array.isArray(columns) || !Array.isArray(rows) || columnCount === 0) {
    return {
      ok: false,
      code: 'invalid-dataset',
      message: 'The workbook needs at least one column and a valid row collection.',
    }
  }
  if (columnCount > XLSX_MAX_COLUMNS_PER_SHEET) {
    return {
      ok: false,
      code: 'column-limit',
      message: `The dataset has ${columnCount.toLocaleString('en-US')} columns; Excel supports at most ${XLSX_MAX_COLUMNS_PER_SHEET.toLocaleString('en-US')} per worksheet.`,
    }
  }
  if (rowCount * columnCount > XLSX_MAX_DATA_CELLS) {
    return {
      ok: false,
      code: 'cell-limit',
      message: `The export exceeds Tabelform's ${XLSX_MAX_DATA_CELLS.toLocaleString('en-US')} data-cell budget.`,
    }
  }

  const headers = exportHeaders(columns)
  for (const header of headers) {
    if (header.length > XLSX_MAX_CELL_TEXT_LENGTH) {
      return {
        ok: false,
        code: 'cell-text-limit',
        message: 'A column header exceeds Excel’s 32,767-character cell-text limit.',
      }
    }
  }
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    if (options.signal?.aborted) {
      return { ok: false, code: 'cancelled', message: 'The XLSX export was cancelled.' }
    }
    const row = rows[rowIndex]
    if (!Array.isArray(row) || row.length !== columnCount) {
      return {
        ok: false,
        code: 'invalid-dataset',
        message: 'A dataset row does not match the declared column count.',
      }
    }
    for (const cell of row) {
      if (typeof cell !== 'string') {
        return {
          ok: false,
          code: 'invalid-dataset',
          message: 'A dataset cell is not a string; no implicit type conversion was applied.',
        }
      }
      if (cell.length > XLSX_MAX_CELL_TEXT_LENGTH) {
        return {
          ok: false,
          code: 'cell-text-limit',
          message: `A cell in data row ${(rowIndex + 1).toLocaleString('en-US')} exceeds Excel’s 32,767-character cell-text limit.`,
        }
      }
    }
  }

  try {
    // sharedStrings:false avoids retaining a workbook-wide dictionary for high-cardinality data.
    const writer = new SheetWriter({ sharedStrings: false })
    const maxDataRowsPerSheet = XLSX_MAX_ROWS_PER_SHEET - 1
    const sheetCount = getXlsxSheetCount(rowCount)

    for (let sheetIndex = 0; sheetIndex < sheetCount; sheetIndex += 1) {
      const start = sheetIndex * maxDataRowsPerSheet
      const end = Math.min(rowCount, start + maxDataRowsPerSheet)
      const sheetName = sheetIndex === 0 ? 'Data' : `Data_${sheetIndex + 1}`

      async function* sheetRows(): AsyncGenerator<string[]> {
        yield headers
        for (let rowIndex = start; rowIndex < end; rowIndex += 1) {
          if (options.signal?.aborted) {
            throw new DOMException('The XLSX export was cancelled.', 'AbortError')
          }
          yield rows[rowIndex]!
        }
      }

      writer.addSheet(sheetName, sheetRows(), { freezePanes: { row: 1 } })
    }

    let outputBytes = 0
    const limited = writer.write().pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          if (options.signal?.aborted) {
            throw new DOMException('The XLSX export was cancelled.', 'AbortError')
          }
          outputBytes += chunk.byteLength
          if (outputBytes > maxOutputBytes) {
            throw new Error('XLSX_OUTPUT_SIZE_LIMIT')
          }
          controller.enqueue(chunk)
        },
      }),
      options.signal === undefined ? undefined : { signal: options.signal },
    )
    const blob = await new Response(limited).blob()
    if (blob.size !== outputBytes) {
      return {
        ok: false,
        code: 'writer-failed',
        message: 'The completed XLSX output size did not match the streamed byte count.',
      }
    }
    return {
      ok: true,
      blob: new Blob([blob], { type: XLSX_MIME_TYPE }),
      byteLength: blob.size,
      rowCount,
      columnCount,
      sheetCount,
    }
  } catch (error) {
    if (options.signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
      return { ok: false, code: 'cancelled', message: 'The XLSX export was cancelled.' }
    }
    if (error instanceof Error && error.message === 'XLSX_OUTPUT_SIZE_LIMIT') {
      return {
        ok: false,
        code: 'output-size-limit',
        message: `The XLSX export exceeds Tabelform's ${maxOutputBytes.toLocaleString('en-US')}-byte output limit.`,
      }
    }
    return {
      ok: false,
      code: 'writer-failed',
      message: 'The XLSX writer could not complete the workbook. No partial file is available.',
    }
  }
}
