// @vitest-environment node

import { describe, expect, it } from 'vitest'

import type { Dataset } from '../../src/core/types'
import {
  createXlsxWorkbook,
  getXlsxSheetCount,
  XLSX_MAX_CELL_TEXT_LENGTH,
  XLSX_MAX_DATA_CELLS,
  XLSX_MAX_ROWS_PER_SHEET,
} from '../../src/worker/xlsx-writer'
import { readSheet } from 'read-excel-file/universal-single-thread'

function dataset(rows: string[][]): Dataset {
  return {
    columns: [
      { id: 'id', name: 'ID', occurrence: 1, rawHeader: 'ID', synthetic: false },
      { id: 'name', name: 'Name', occurrence: 1, rawHeader: 'Name', synthetic: false },
    ],
    rows,
  }
}

describe('XlsxFlow new-workbook adapter', () => {
  it('creates a new workbook while preserving identifiers and formula-like text as strings', async () => {
    const result = await createXlsxWorkbook(dataset([
      ['00123', '=1+1'],
      ['00007', ' leading and trailing '],
    ]))

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.byteLength).toBeGreaterThan(0)
    expect(result.sheetCount).toBe(1)

    const bytes = new Uint8Array(await result.blob.arrayBuffer())
    const rows = await readSheet<string>(bytes, 'Data', {
      trim: false,
      parseNumber: (value) => value,
    })
    expect(rows).toEqual([
      ['ID', 'Name'],
      ['00123', '=1+1'],
      ['00007', ' leading and trailing '],
    ])
  })

  it('accepts the Excel cell-text boundary and refuses one character beyond it', async () => {
    const accepted = await createXlsxWorkbook(dataset([[ 'A'.repeat(XLSX_MAX_CELL_TEXT_LENGTH), 'ok' ]]))
    expect(accepted.ok).toBe(true)

    const refused = await createXlsxWorkbook(dataset([[ 'A'.repeat(XLSX_MAX_CELL_TEXT_LENGTH + 1), 'ok' ]]))
    expect(refused).toMatchObject({
      ok: false,
      code: 'cell-text-limit',
    })
  })

  it('refuses datasets over the application cell budget before creating a stream', async () => {
    const oversizedRows = new Array(Math.floor(XLSX_MAX_DATA_CELLS / 2) + 1)
    const result = await createXlsxWorkbook(dataset(oversizedRows as string[][]))
    expect(result).toMatchObject({ ok: false, code: 'cell-limit' })
  })

  it('enforces the final output-size budget and exposes no partial blob', async () => {
    const result = await createXlsxWorkbook(dataset([['1', 'two']]), { maxOutputBytes: 1 })
    expect(result).toMatchObject({ ok: false, code: 'output-size-limit' })
    expect('blob' in result).toBe(false)
  })

  it('honours cancellation before the writer starts', async () => {
    const controller = new AbortController()
    controller.abort()
    const result = await createXlsxWorkbook(dataset([['1', 'two']]), { signal: controller.signal })
    expect(result).toMatchObject({ ok: false, code: 'cancelled' })
  })

  it('splits rows before the Excel worksheet row ceiling', () => {
    expect(getXlsxSheetCount(XLSX_MAX_ROWS_PER_SHEET - 1)).toBe(1)
    expect(getXlsxSheetCount(XLSX_MAX_ROWS_PER_SHEET)).toBe(2)
    expect(getXlsxSheetCount(0)).toBe(1)
  })
})
