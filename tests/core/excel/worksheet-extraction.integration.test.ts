import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

import {
  extractExcelWorksheet,
  type ExcelWorksheetDataReader,
} from '../../../src/core/excel/extract'
import {
  inspectExcelWorkbook,
  type ExcelWorkbookInspectionResult,
} from '../../../src/core/excel/inspect'
import { OoxmlExcelWorkbookMetadataReader } from '../../../src/core/excel/ooxml-metadata-reader'
import type { ExcelWorksheet } from '../../../src/core/excel/model'
import { ReadExcelFileWorksheetReader } from '../../../src/worker/excel-reader'
import {
  buildMultiWorksheetFixture,
  buildWorksheetFixture,
  buildWorksheetFixtureWithWorksheetXml,
} from '../../support/xlsx-fixture'

const reader = new ReadExcelFileWorksheetReader()

async function inspect(bytes: Uint8Array): Promise<
  Extract<ExcelWorkbookInspectionResult, { ok: true }>
> {
  const result = await inspectExcelWorkbook(
    {
      workbookId: 'workbook-1',
      sourceFileId: 'source-1',
      fileName: 'workbook.xlsx',
      bytes,
    },
    new OoxmlExcelWorkbookMetadataReader(),
  )
  if (!result.ok) throw new Error(`Inspection failed: ${result.errors[0]?.message ?? 'unknown'}`)
  return result
}

function selection(worksheet: ExcelWorksheet) {
  return {
    id: worksheet.id,
    name: worksheet.name,
    index: worksheet.index,
    visibility: worksheet.visibility,
    rowCount: worksheet.rowCount,
    columnCount: worksheet.columnCount,
  }
}

function extract(
  inspection: Extract<ExcelWorkbookInspectionResult, { ok: true }>,
  data: Awaited<ReturnType<ExcelWorksheetDataReader['readWorksheet']>>,
  worksheet: ExcelWorksheet,
  overrides: { datasetId?: string; headerRowIndex?: number } = {},
) {
  const formulaParts =
    inspection.workbook.fidelity.find((record) => record.feature === 'formulas')
      ?.affectedPartPaths ?? []
  return extractExcelWorksheet({
    datasetId: overrides.datasetId ?? 'dataset-1',
    workbookId: inspection.workbook.id,
    fileName: inspection.workbook.fileName,
    revision: 3,
    headerRowIndex: overrides.headerRowIndex ?? 1,
    worksheet: selection(worksheet),
    data,
    hasFormulaCells: formulaParts.includes(worksheet.partPath),
  })
}

describe('approved reader to DatasetView worksheet extraction', () => {
  test('inspects and extracts the visible feature-rich worksheet without mutating bytes', async () => {
    const bytes = buildWorksheetFixture()
    const before = bytes.slice()

    const inspection = await inspect(bytes)
    expect(inspection.worksheets.map((sheet) => [sheet.name, sheet.visibility])).toEqual([
      ['Data', 'visible'],
      ['Hidden', 'hidden'],
      ['VeryHidden', 'very-hidden'],
      ['Empty', 'visible'],
    ])

    const dataWorksheet = inspection.worksheets.find((sheet) => sheet.name === 'Data')!
    const data = await reader.readWorksheet(bytes, 'Data')
    const result = extract(inspection, data, dataWorksheet)
    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.projection.worksheetName).toBe('Data')
    expect(result.projection.view.columns).toEqual([
      'Code',
      'ID',
      'Amount',
      'Formula',
      'Date',
      'Active',
      'Note',
    ])
    expect(result.projection.view.rows).toEqual([
      [
        '00123',
        'A-1',
        '123.45',
        '191.34',
        '2024-01-02T00:00:00.000Z',
        'TRUE',
        '  spaced  ',
      ],
      [
        '00007',
        'A-2',
        '67.89',
        '191.34',
        '2024-01-03T00:00:00.000Z',
        'FALSE',
        '',
      ],
      ['', '', '', '', '', '', ''],
      ['Merged heading', '', '', '', '', '', ''],
    ])
    expect(result.projection.view.kinds.map((kind) => kind.kind)).toEqual([
      'text',
      'text',
      'numeric',
      'numeric',
      'date',
      'boolean',
      'text',
    ])
    expect(result.projection.rowOrigins.map((origin) => origin.row)).toEqual([2, 3, 4, 5])
    expect(result.warnings.map((warning) => warning.code)).toEqual(
      expect.arrayContaining([
        'date-values-normalized',
        'boolean-values-normalized',
        'cached-formula-values',
      ]),
    )
    expect(result.valueSemantics.formulaValues).toBe('cached-values-not-recalculated')
    expect(result.projection.cellOrigins[0]?.[0]).toEqual({
      sheetId: dataWorksheet.id,
      row: 2,
      column: 1,
    })

    expect(bytes).toEqual(before)
  })

  test('hidden and very-hidden worksheets are individually readable and selectable', async () => {
    const bytes = buildWorksheetFixture()
    const inspection = await inspect(bytes)

    for (const name of ['Hidden', 'VeryHidden'] as const) {
      const worksheet = inspection.worksheets.find((sheet) => sheet.name === name)!
      expect(worksheet.visibility === 'hidden' || worksheet.visibility === 'very-hidden').toBe(true)
      const data = await reader.readWorksheet(bytes, name)
      const result = extract(inspection, data, worksheet)
      expect(result.ok).toBe(true)
      if (!result.ok) continue
      expect(result.projection.worksheetName).toBe(name)
      expect(result.projection.view.rows).toEqual([])
      expect(result.projection.view.columns.length).toBeGreaterThan(0)
      expect(result.warnings.map((warning) => warning.code)).not.toContain(
        'cached-formula-values',
      )
      expect(result.valueSemantics.formulaValues).toBe('not-present')
    }
  })

  test('multiple worksheets produce independent DatasetViews with distinct identities and origins', async () => {
    const bytes = buildMultiWorksheetFixture()
    const inspection = await inspect(bytes)
    expect(inspection.worksheets.map((sheet) => [sheet.name, sheet.visibility])).toEqual([
      ['Sales', 'visible'],
      ['Customers', 'visible'],
      ['Hidden', 'hidden'],
      ['VeryHidden', 'very-hidden'],
      ['Empty', 'visible'],
    ])

    const successful = new Map<
      string,
      Extract<ReturnType<typeof extractExcelWorksheet>, { ok: true }>
    >()
    for (const name of ['Sales', 'Customers', 'Hidden', 'VeryHidden'] as const) {
      const worksheet = inspection.worksheets.find((sheet) => sheet.name === name)!
      const data = await reader.readWorksheet(bytes, name)
      const result = extract(inspection, data, worksheet, {
        datasetId: `dataset-${worksheet.index}`,
        headerRowIndex: name === 'Customers' ? 2 : 1,
      })
      expect(result.ok).toBe(true)
      if (result.ok) successful.set(name, result)
    }

    expect([...successful.keys()]).toEqual(['Sales', 'Customers', 'Hidden', 'VeryHidden'])
    expect(new Set([...successful.values()].map((result) => result.projection.worksheetId)).size).toBe(4)
    expect(new Set([...successful.values()].map((result) => result.projection.view.id)).size).toBe(4)
    for (const result of successful.values()) {
      expect(result.projection.workbookId).toBe(inspection.workbook.id)
      expect(result.projection.view.provenance).toEqual({
        workspace: 'excel',
        fileName: inspection.workbook.fileName,
        revision: 3,
      })
      expect(
        new Set(result.projection.rowOrigins.map((origin) => origin.sheetId)),
      ).toEqual(new Set([result.projection.worksheetId]))
      expect(
        new Set(result.projection.cellOrigins.flat().map((origin) => origin.sheetId)),
      ).toEqual(new Set([result.projection.worksheetId]))
    }

    expect(successful.get('Sales')?.projection.view).toMatchObject({
      id: 'dataset-0',
      columns: ['Code', 'Amount', 'Note'],
      rows: [
        ['00123', '10', 'first'],
        ['00007', '20', 'second'],
      ],
    })
    expect(successful.get('Customers')?.projection.view).toMatchObject({
      id: 'dataset-1',
      columns: ['Customer ID', 'Name', 'Active'],
      rows: [
        ['C-1', 'Ada', 'TRUE'],
        ['C-2', 'Grace', 'FALSE'],
      ],
    })
    expect(successful.get('Customers')?.ignoredRowCount).toBe(1)
    expect(successful.get('Hidden')?.projection.worksheetName).toBe('Hidden')
    expect(successful.get('VeryHidden')?.projection.worksheetName).toBe('VeryHidden')

    const emptyWorksheet = inspection.worksheets.find((sheet) => sheet.name === 'Empty')!
    const emptyData = await reader.readWorksheet(bytes, 'Empty')
    expect(extract(inspection, emptyData, emptyWorksheet)).toMatchObject({
      ok: false,
      errors: [{ code: 'empty-worksheet' }],
    })
  })

  test('an empty worksheet is reported without inventing a dataset', async () => {
    const bytes = buildWorksheetFixture()
    const inspection = await inspect(bytes)
    const worksheet = inspection.worksheets.find((sheet) => sheet.name === 'Empty')!
    expect(worksheet.rowCount).toBe(0)
    expect(worksheet.columnCount).toBe(0)

    const data = await reader.readWorksheet(bytes, 'Empty')
    expect(data.rows).toEqual([])

    const result = extract(inspection, data, worksheet)
    expect(result).toMatchObject({
      ok: false,
      errors: [{ code: 'empty-worksheet' }],
    })
  })

  test('leading blank source rows keep true worksheet row numbers', async () => {
    const worksheetXml =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<dimension ref="A3:B4"/><sheetData>' +
      '<row r="3"><c r="A3" t="inlineStr"><is><t>Code</t></is></c><c r="B3" t="inlineStr"><is><t>Amount</t></is></c></row>' +
      '<row r="4"><c r="A4" t="inlineStr"><is><t>00123</t></is></c><c r="B4"><v>10</v></c></row>' +
      '</sheetData></worksheet>'
    const bytes = buildWorksheetFixtureWithWorksheetXml(worksheetXml)
    const inspection = await inspect(bytes)
    const worksheet = inspection.worksheets.find((sheet) => sheet.name === 'Data')!
    const data = await reader.readWorksheet(bytes, 'Data')
    expect(data.rows.length).toBe(4)

    const result = extractExcelWorksheet({
      datasetId: 'dataset-2',
      workbookId: inspection.workbook.id,
      fileName: inspection.workbook.fileName,
      revision: 4,
      headerRowIndex: 3,
      worksheet: selection(worksheet),
      data,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.ignoredRowCount).toBe(2)
    expect(result.projection.rowOrigins).toEqual([{ sheetId: worksheet.id, row: 4 }])
    expect(result.projection.view.rows).toEqual([['00123', '10']])
    expect(result.projection.view.kinds.map((kind) => kind.kind)).toEqual([
      'identifier',
      'numeric',
    ])
  })
})

const probeDir = process.env.XLSX_PROBE_DIR
const enabled = typeof probeDir === 'string' && existsSync(`${probeDir}/feature-rich.xlsx`)

describe.skipIf(!enabled)('real feature-rich workbook extraction (XLSX_PROBE_DIR)', () => {
  test('extracts the independent openpyxl fixture with leading zeros, dates and cached formulas', async () => {
    const bytes = readFileSync(`${probeDir}/feature-rich.xlsx`)
    const inspection = await inspect(bytes)
    expect(inspection.worksheets.map((sheet) => sheet.name)).toEqual([
      'Data',
      'Hidden',
      'VeryHidden',
      'Empty',
    ])

    const worksheet = inspection.worksheets.find((sheet) => sheet.name === 'Data')!
    const data = await reader.readWorksheet(bytes, 'Data')
    const result = extract(inspection, data, worksheet)
    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.projection.view.columns).toEqual(['ID', 'Amount', 'Formula', 'Date'])
    expect(result.projection.view.rows[0]?.slice(0, 4)).toEqual([
      '00123',
      '123.45',
      '191.34',
      '2024-01-02T00:00:00.000Z',
    ])
    expect(result.projection.view.rows[1]?.slice(0, 4)).toEqual([
      '00007',
      '67.89',
      '191.34',
      '2024-01-03T00:00:00.000Z',
    ])
    expect(result.projection.rowOrigins.map((origin) => origin.row)).toEqual([2, 3, 4, 5])
    expect(result.projection.view.rows[3]?.slice(0, 2)).toEqual(['Merged heading', ''])
    expect(result.warnings.map((warning) => warning.code)).toContain('cached-formula-values')
    expect(result.valueSemantics.formulaValues).toBe('cached-values-not-recalculated')
  })
})
