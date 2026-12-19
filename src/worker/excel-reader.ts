import { readSheet } from 'read-excel-file/universal-single-thread'

import type {
  ExcelWorksheetData,
  ExcelWorksheetDataReader,
} from '../core/excel/extract'

/**
 * Worker-only adapter around the approved `read-excel-file@9.3.25` reader.
 *
 * This file must stay outside `src/core/excel`: the Excel domain is parser-neutral,
 * and the UI never imports the package directly. The single-threaded universal entry
 * uses synchronous fflate extraction inside the dedicated Worker instead of spawning
 * a nested worker. `trim: false` preserves leading/trailing text, and the identity
 * number parser keeps numeric source lexemes as strings.
 *
 * The caller must have completed `inspectExcelWorkbook()` for the exact workbook bytes
 * before this adapter is invoked. This adapter does not validate or trust the package.
 */
export class ReadExcelFileWorksheetReader implements ExcelWorksheetDataReader {
  async readWorksheet(bytes: Uint8Array, sheetName: string): Promise<ExcelWorksheetData> {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
      throw new Error('The inspected workbook bytes are unavailable for worksheet extraction.')
    }
    // The reader receives its own copy. The immutable workbook source owned by the
    // worker/session is never handed to the parser directly.
    const rows = await readSheet<string>(bytes.slice(), sheetName, {
      trim: false,
      parseNumber: (value) => value,
    })
    return {
      sheetName,
      rows: rows.map((row) => [...row]),
    }
  }
}
