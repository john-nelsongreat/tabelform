import { describe, expect, test } from 'vitest'

import {
  createExcelCellSemanticsLookup,
  createExcelWorksheetDatasetProjection,
  excelCellSchema,
  excelCellRangeSchema,
  excelWorkbookSchema,
  excelWorksheetProjectionInputSchema,
  excelWorksheetSchema,
  type ExcelWorksheetProjectionInput,
} from '../../../src/core/excel/model'

function makeWorkbook(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    id: 'workbook-1',
    sourceFileId: 'source-1',
    fileName: 'sales.xlsx',
    format: 'xlsx',
    dateSystem: '1900',
    calculationMode: 'automatic',
    sheetIds: ['sheet-1', 'sheet-2'],
    definedNames: [{ name: 'SalesTotal', formulaText: 'Sheet1!$B$2:$B$20', scopeSheetId: null, hidden: false }],
    packageParts: [
      { path: '[Content_Types].xml', contentType: 'application/xml', relationshipType: null, preservation: 'preserved' },
      { path: 'xl/workbook.xml', contentType: 'application/xml', relationshipType: null, preservation: 'preserved' },
      { path: 'xl/worksheets/sheet1.xml', contentType: 'application/xml', relationshipType: null, preservation: 'preserved' },
      { path: 'xl/worksheets/sheet2.xml', contentType: 'application/xml', relationshipType: null, preservation: 'not-inspected' },
      { path: 'xl/charts/chart1.xml', contentType: 'application/xml', relationshipType: null, preservation: 'unsupported' },
    ],
    fidelity: [
      { feature: 'formulas', status: 'preserved', detail: 'Formula text and cached values are retained separately.', affectedPartPaths: ['xl/worksheets/sheet1.xml'] },
      { feature: 'charts', status: 'unsupported', detail: 'Chart part retained as an opaque source part.', affectedPartPaths: ['xl/charts/chart1.xml'] },
    ],
    ...overrides,
  }
}

function makeProjection(overrides: Partial<ExcelWorksheetProjectionInput> = {}): ExcelWorksheetProjectionInput {
  return {
    datasetId: 'dataset-sheet-1',
    workbookId: 'workbook-1',
    worksheetId: 'sheet-1',
    worksheetName: 'Sales',
    fileName: 'sales.xlsx',
    revision: 2,
    headerRowIndex: 1,
    columns: ['Account ID', 'Amount'],
    rows: [['00123', '12.50'], ['00456', '']],
    kinds: [
      { columnId: 'account-id', kind: 'identifier', source: 'workbook-format', unparsedCount: 0, sampleUnparsed: [] },
      { columnId: 'amount', kind: 'numeric', source: 'workbook-format', unparsedCount: 1, sampleUnparsed: [{ rowSource: 3, value: '' }] },
    ],
    sourceRowIndexes: [2, 3],
    sourceColumnIndexes: [1, 2],
    ...overrides,
  }
}

describe('B5.1 Excel workbook domain model', () => {
  test('accepts workbook metadata for multiple sheets and opaque package parts', () => {
    const result = excelWorkbookSchema.safeParse(makeWorkbook())
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.sheetIds).toEqual(['sheet-1', 'sheet-2'])
      expect(result.data.packageParts.find((part) => part.path.includes('chart'))?.preservation).toBe('unsupported')
    }
  })

  test('rejects duplicate worksheet IDs and duplicate package part paths', () => {
    expect(excelWorkbookSchema.safeParse(makeWorkbook({ sheetIds: ['sheet-1', 'sheet-1'] })).success).toBe(false)
    const duplicateParts = makeWorkbook({
      packageParts: [
        { path: 'xl/workbook.xml', contentType: 'application/xml', relationshipType: null, preservation: 'preserved' },
        { path: 'xl/workbook.xml', contentType: 'application/xml', relationshipType: null, preservation: 'preserved' },
      ],
    })
    expect(excelWorkbookSchema.safeParse(duplicateParts).success).toBe(false)
  })

  test('rejects package part paths that escape the OOXML package root', () => {
    const unsafe = makeWorkbook({
      packageParts: [{ path: '../outside.xml', contentType: 'application/xml', relationshipType: null, preservation: 'not-inspected' }],
    })
    expect(excelWorkbookSchema.safeParse(unsafe).success).toBe(false)
  })

  test('accepts hidden and very-hidden worksheets without changing their state', () => {
    const hidden = {
      id: 'sheet-2',
      workbookId: 'workbook-1',
      name: 'Internal',
      index: 1,
      visibility: 'very-hidden',
      partPath: 'xl/worksheets/sheet2.xml',
      dimension: null,
      mergedRanges: [],
      tableNames: [],
      drawingPartPaths: [],
      rowCount: 0,
      columnCount: 0,
    }
    const result = excelWorksheetSchema.safeParse(hidden)
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.visibility).toBe('very-hidden')
  })

  test('rejects worksheet dimensions or merged ranges belonging to another sheet', () => {
    const worksheet = {
      id: 'sheet-1',
      workbookId: 'workbook-1',
      name: 'Sales',
      index: 0,
      visibility: 'visible',
      partPath: 'xl/worksheets/sheet1.xml',
      dimension: { sheetId: 'sheet-2', startRow: 1, startColumn: 1, endRow: 10, endColumn: 4 },
      mergedRanges: [],
      tableNames: [],
      drawingPartPaths: [],
      rowCount: 10,
      columnCount: 4,
    }
    expect(excelWorksheetSchema.safeParse(worksheet).success).toBe(false)
  })

  test('validates worksheet cell addresses and ordered ranges', () => {
    expect(excelCellRangeSchema.safeParse({ sheetId: 'sheet-1', startRow: 2, startColumn: 1, endRow: 8, endColumn: 4 }).success).toBe(true)
    expect(excelCellRangeSchema.safeParse({ sheetId: 'sheet-1', startRow: 8, startColumn: 1, endRow: 2, endColumn: 4 }).success).toBe(false)
  })

  test('keeps formula text separate from its cached value and style metadata', () => {
    const cell = {
      address: { sheetId: 'sheet-1', row: 4, column: 2 },
      value: { kind: 'number', raw: '1250.00' },
      formula: { text: 'SUM(B2:B3)', kind: 'normal', reference: null, sharedIndex: null },
      styleIndex: 7,
      numberFormatCode: '#,##0.00',
      hyperlinkTarget: null,
    }
    const result = excelCellSchema.safeParse(cell)
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.formula?.text).toBe('SUM(B2:B3)')
      expect(result.data.value).toEqual({ kind: 'number', raw: '1250.00' })
      expect(result.data.numberFormatCode).toBe('#,##0.00')
    }
  })

  test('allows formulas to reference ranges on another worksheet', () => {
    const result = excelCellSchema.safeParse({
      address: { sheetId: 'sheet-1', row: 4, column: 2 },
      value: { kind: 'number', raw: '42' },
      formula: {
        text: "SUM('Summary'!B2:B3)",
        kind: 'normal',
        reference: { sheetId: 'sheet-2', startRow: 2, startColumn: 2, endRow: 3, endColumn: 2 },
        sharedIndex: null,
      },
      styleIndex: null,
      numberFormatCode: null,
      hyperlinkTarget: null,
    })
    expect(result.success).toBe(true)
  })

  test('keeps a formula with no cached value distinguishable from an empty string', () => {
    const result = excelCellSchema.safeParse({
      address: { sheetId: 'sheet-1', row: 2, column: 2 },
      value: { kind: 'blank' },
      formula: { text: 'NOW()', kind: 'normal', reference: null, sharedIndex: null },
      styleIndex: null,
      numberFormatCode: null,
      hyperlinkTarget: null,
    })
    expect(result.success).toBe(true)
  })

  test('projects worksheet values through the shared string-only contract', () => {
    const projection = createExcelWorksheetDatasetProjection(makeProjection())
    expect(projection.view).toMatchObject({
      id: 'dataset-sheet-1',
      columns: ['Account ID', 'Amount'],
      rows: [['00123', '12.50'], ['00456', '']],
      rowCount: 2,
      provenance: { workspace: 'excel', fileName: 'sales.xlsx', revision: 2 },
    })
    expect(projection.view.rows.flat().every((value) => typeof value === 'string')).toBe(true)
    expect(projection.view.kinds[0]?.source).toBe('workbook-format')
  })

  test('maps every projected cell to its original 1-based worksheet coordinate', () => {
    const projection = createExcelWorksheetDatasetProjection(makeProjection())
    expect(projection.columnOrigins).toEqual([
      { sheetId: 'sheet-1', row: 1, column: 1 },
      { sheetId: 'sheet-1', row: 1, column: 2 },
    ])
    expect(projection.rowOrigins).toEqual([
      { sheetId: 'sheet-1', row: 2 },
      { sheetId: 'sheet-1', row: 3 },
    ])
    expect(projection.cellOrigins[1]).toEqual([
      { sheetId: 'sheet-1', row: 3, column: 1 },
      { sheetId: 'sheet-1', row: 3, column: 2 },
    ])
  })

  test('distinguishes blank, empty-string, whitespace and formula cells in the projection', () => {
    const projection = createExcelWorksheetDatasetProjection({
      datasetId: 'semantic-dataset',
      workbookId: 'workbook-1',
      worksheetId: 'sheet-1',
      worksheetName: 'Sales',
      fileName: 'sales.xlsx',
      revision: 3,
      headerRowIndex: 1,
      columns: ['Blank', 'Empty', 'Whitespace', 'Formula', 'Value'],
      rows: [['', '', ' ', '42', 'kept']],
      kinds: [
        { columnId: 'blank', kind: 'text', source: 'unspecified', unparsedCount: 0, sampleUnparsed: [] },
        { columnId: 'empty', kind: 'text', source: 'unspecified', unparsedCount: 0, sampleUnparsed: [] },
        { columnId: 'whitespace', kind: 'text', source: 'unspecified', unparsedCount: 0, sampleUnparsed: [] },
        { columnId: 'formula', kind: 'numeric', source: 'workbook-format', unparsedCount: 0, sampleUnparsed: [] },
        { columnId: 'value', kind: 'text', source: 'unspecified', unparsedCount: 0, sampleUnparsed: [] },
      ],
      sourceRowIndexes: [2],
      sourceColumnIndexes: [1, 2, 3, 4, 5],
      formulaCellAddresses: ['D2'],
      emptyStringCellAddresses: ['B2'],
      cellSemanticsComplete: true,
    })
    expect(projection.cellSemanticsComplete).toBe(true)
    const cellAt = createExcelCellSemanticsLookup(projection)
    expect([0, 1, 2, 3, 4].map((columnIndex) => cellAt(0, columnIndex))).toEqual([
      { formula: false, valueKind: 'blank' },
      { formula: false, valueKind: 'empty-string' },
      { formula: false, valueKind: 'whitespace' },
      { formula: true, valueKind: 'value' },
      { formula: false, valueKind: 'value' },
    ])
  })

  test('rejects non-rectangular projections and mismatched kind counts', () => {
    expect(excelWorksheetProjectionInputSchema.safeParse(makeProjection({
      rows: [['00123'], ['00456', '']],
    })).success).toBe(false)
    expect(excelWorksheetProjectionInputSchema.safeParse(makeProjection({ kinds: [] })).success).toBe(false)
  })

  test('rejects invalid or unordered source row and column coordinates', () => {
    expect(excelWorksheetProjectionInputSchema.safeParse(makeProjection({ sourceRowIndexes: [3, 2] })).success).toBe(false)
    expect(excelWorksheetProjectionInputSchema.safeParse(makeProjection({ sourceRowIndexes: [1, 2] })).success).toBe(false)
    expect(excelWorksheetProjectionInputSchema.safeParse(makeProjection({ sourceColumnIndexes: [1, 1] })).success).toBe(false)
  })

  test('does not mutate projection input arrays', () => {
    const input = makeProjection()
    const originalRows = input.rows.map((row) => [...row])
    createExcelWorksheetDatasetProjection(input)
    expect(input.rows).toEqual(originalRows)
  })

  test('supports an empty worksheet projection without inventing rows or columns', () => {
    const projection = createExcelWorksheetDatasetProjection(makeProjection({
      columns: [],
      rows: [],
      kinds: [],
      sourceRowIndexes: [],
      sourceColumnIndexes: [],
    }))
    expect(projection.view.columns).toEqual([])
    expect(projection.view.rows).toEqual([])
    expect(projection.view.rowCount).toBe(0)
  })
})
