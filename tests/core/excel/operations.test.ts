import { describe, expect, test } from 'vitest'

import {
  createExcelCellSemanticsLookup,
  createExcelWorksheetDatasetProjection,
  type ExcelWorksheetProjectionInput,
  type ExcelWorkbook,
  type ExcelWorksheet,
} from '../../../src/core/excel/model'
import {
  applyExcelWorksheetOperation,
  previewExcelWorksheetOperation,
} from '../../../src/core/excel/operations'

function makeWorkbook(overrides: Partial<ExcelWorkbook> = {}): ExcelWorkbook {
  return {
    schemaVersion: 1,
    id: 'workbook-1',
    sourceFileId: 'source-1',
    fileName: 'sales.xlsx',
    format: 'xlsx',
    dateSystem: '1900',
    calculationMode: 'automatic',
    sheetIds: ['sheet-1', 'sheet-2'],
    definedNames: [],
    packageParts: [],
    fidelity: [],
    ...overrides,
  }
}

function makeWorksheet(overrides: Partial<ExcelWorksheet> = {}): ExcelWorksheet {
  return {
    id: 'sheet-1',
    workbookId: 'workbook-1',
    name: 'Sales',
    index: 0,
    visibility: 'visible',
    partPath: 'xl/worksheets/sheet1.xml',
    dimension: {
      sheetId: 'sheet-1',
      startRow: 1,
      startColumn: 1,
      endRow: 4,
      endColumn: 3,
    },
    mergedRanges: [],
    tableNames: [],
    drawingPartPaths: [],
    rowCount: 4,
    columnCount: 3,
    ...overrides,
  }
}

function makeProjection(overrides: Partial<ExcelWorksheetProjectionInput> = {}) {
  return createExcelWorksheetDatasetProjection({
    datasetId: 'dataset-sheet-1',
    workbookId: 'workbook-1',
    worksheetId: 'sheet-1',
    worksheetName: 'Sales',
    fileName: 'sales.xlsx',
    revision: 3,
    headerRowIndex: 1,
    columns: ['Account ID', 'Amount', 'Region'],
    rows: [
      ['00123', '12.50', 'North'],
      ['00456', '20.00', 'South'],
      ['00789', '30.00', 'West'],
    ],
    kinds: [
      { columnId: 'account-id', kind: 'identifier', source: 'workbook-format', unparsedCount: 0, sampleUnparsed: [] },
      { columnId: 'amount', kind: 'numeric', source: 'workbook-format', unparsedCount: 0, sampleUnparsed: [] },
      { columnId: 'region', kind: 'categorical', source: 'unspecified', unparsedCount: 0, sampleUnparsed: [] },
    ],
    sourceRowIndexes: [2, 3, 4],
    sourceColumnIndexes: [1, 2, 3],
    ...overrides,
  })
}

function apply(
  operation: unknown,
  projection = makeProjection(),
  workbook = makeWorkbook(),
  worksheet = makeWorksheet(),
) {
  return applyExcelWorksheetOperation(projection, operation, workbook, worksheet)
}

describe('B6.1 worksheet-scoped structural operations', () => {
  test('selects source rows without changing their order or worksheet coordinates', () => {
    const result = apply({ type: 'selectRows', sourceRows: [4, 2] })
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected row selection to succeed.')
    expect(result.projection.view.rows).toEqual([
      ['00123', '12.50', 'North'],
      ['00789', '30.00', 'West'],
    ])
    expect(result.projection.rowOrigins.map((origin) => origin.row)).toEqual([2, 4])
    expect(result.projection.cellOrigins[1]?.[2]).toEqual({ sheetId: 'sheet-1', row: 4, column: 3 })
  })

  test('removes rows while preserving all surviving cell origins', () => {
    const result = apply({ type: 'removeRows', sourceRows: [3] })
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected row removal to succeed.')
    expect(result.projection.view.rows).toEqual([
      ['00123', '12.50', 'North'],
      ['00789', '30.00', 'West'],
    ])
    expect(result.report.rowsRemoved).toBe(1)
    expect(result.projection.rowOrigins.map((origin) => origin.row)).toEqual([2, 4])
  })

  test('selects columns by stable identity and retains original source columns', () => {
    const result = apply({ type: 'selectColumns', columnIds: ['region', 'account-id'] })
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected column selection to succeed.')
    expect(result.projection.view.columns).toEqual(['Account ID', 'Region'])
    expect(result.projection.view.rows[1]).toEqual(['00456', 'South'])
    expect(result.projection.view.kinds.map((kind) => kind.columnId)).toEqual(['account-id', 'region'])
    expect(result.projection.columnOrigins.map((origin) => origin.column)).toEqual([1, 3])
    expect(result.projection.cellOrigins[0]?.[1]).toEqual({ sheetId: 'sheet-1', row: 2, column: 3 })
  })

  test('removes columns without losing lineage for the remaining cells', () => {
    const result = apply({ type: 'removeColumns', columnIds: ['amount'] })
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected column removal to succeed.')
    expect(result.projection.view.columns).toEqual(['Account ID', 'Region'])
    expect(result.projection.view.rows[0]).toEqual(['00123', 'North'])
    expect(result.projection.columnOrigins.map((origin) => origin.column)).toEqual([1, 3])
  })

  test('renames a column without changing its identity or source origin', () => {
    const result = apply({ type: 'renameColumn', columnId: 'amount', name: 'Net Amount' })
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected column rename to succeed.')
    expect(result.projection.view.columns).toEqual(['Account ID', 'Net Amount', 'Region'])
    expect(result.projection.view.kinds[1]?.columnId).toBe('amount')
    expect(result.projection.columnOrigins[1]).toEqual({ sheetId: 'sheet-1', row: 1, column: 2 })
  })

  test('rejects duplicate display names and unknown column identities', () => {
    expect(apply({ type: 'renameColumn', columnId: 'amount', name: 'Region' })).toMatchObject({
      ok: false,
      errors: [{ code: 'duplicate-column-name' }],
    })
    expect(apply({ type: 'removeColumns', columnIds: ['missing'] })).toMatchObject({
      ok: false,
      errors: [{ code: 'unknown-column' }],
    })
  })

  test('reorders rows only when every current source row appears exactly once', () => {
    const result = apply({ type: 'reorderRows', sourceRows: [4, 2, 3] })
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected row reorder to succeed.')
    expect(result.projection.view.rows.map((row) => row[0])).toEqual(['00789', '00123', '00456'])
    expect(result.projection.rowOrigins.map((origin) => origin.row)).toEqual([4, 2, 3])
    expect(result.projection.cellOrigins[0]?.[0]).toEqual({ sheetId: 'sheet-1', row: 4, column: 1 })
  })

  test('reorders columns only when every current column appears exactly once', () => {
    const result = apply({ type: 'reorderColumns', columnIds: ['region', 'amount', 'account-id'] })
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected column reorder to succeed.')
    expect(result.projection.view.columns).toEqual(['Region', 'Amount', 'Account ID'])
    expect(result.projection.view.rows[0]).toEqual(['North', '12.50', '00123'])
    expect(result.projection.columnOrigins.map((origin) => origin.column)).toEqual([3, 2, 1])
  })

  test('rejects operations that would remove every data row or column', () => {
    expect(apply({ type: 'removeRows', sourceRows: [2, 3, 4] })).toMatchObject({
      ok: false,
      errors: [{ code: 'empty-result' }],
    })
    expect(apply({ type: 'removeColumns', columnIds: ['account-id', 'amount', 'region'] })).toMatchObject({
      ok: false,
      errors: [{ code: 'empty-result' }],
    })
  })

  test('rejects unknown source rows and incomplete reorder permutations', () => {
    expect(apply({ type: 'selectRows', sourceRows: [999] })).toMatchObject({
      ok: false,
      errors: [{ code: 'unknown-row' }],
    })
    expect(apply({ type: 'reorderRows', sourceRows: [2, 3] })).toMatchObject({
      ok: false,
      errors: [{ code: 'invalid-reorder' }],
    })
  })

  test('rejects workbook and worksheet identity mismatches', () => {
    expect(apply(
      { type: 'removeRows', sourceRows: [2] },
      makeProjection(),
      makeWorkbook({ id: 'other-workbook' }),
    )).toMatchObject({ ok: false, errors: [{ code: 'workbook-mismatch' }] })
    expect(apply(
      { type: 'removeRows', sourceRows: [2] },
      makeProjection(),
      makeWorkbook(),
      makeWorksheet({ id: 'sheet-2' }),
    )).toMatchObject({ ok: false, errors: [{ code: 'worksheet-mismatch' }] })
  })

  test('warns when structural operations touch a worksheet with formulas, tables, charts, merges and defined names', () => {
    const workbook = makeWorkbook({
      definedNames: [{ name: 'SalesTotal', formulaText: 'Sales!$B$2:$B$4', scopeSheetId: 'sheet-1', hidden: false }],
      fidelity: [
        { feature: 'formulas', status: 'preserved', detail: 'Formula cells detected.', affectedPartPaths: ['xl/worksheets/sheet1.xml'] },
        { feature: 'charts', status: 'unsupported', detail: 'Chart parts retained as source.', affectedPartPaths: ['xl/charts/chart1.xml'] },
      ],
    })
    const worksheet = makeWorksheet({
      tableNames: ['SalesTable'],
      drawingPartPaths: ['xl/drawings/drawing1.xml'],
      mergedRanges: [{ sheetId: 'sheet-1', startRow: 1, startColumn: 1, endRow: 1, endColumn: 2 }],
    })
    const result = apply({ type: 'removeRows', sourceRows: [3] }, makeProjection(), workbook, worksheet)
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected structural operation to succeed.')
    expect(result.report.warnings.join(' ')).toContain('original XLSX bytes')
    expect(result.report.warnings.join(' ')).toContain('formula cells')
    expect(result.report.warnings.join(' ')).toContain('Excel tables')
    expect(result.report.warnings.join(' ')).toContain('chart')
    expect(result.report.warnings.join(' ')).toContain('defined names')
    expect(result.report.warnings.join(' ')).toContain('merged cells')
  })

  test('does not leak chart warnings from another worksheet', () => {
    const workbook = makeWorkbook({
      fidelity: [
        { feature: 'charts', status: 'unsupported', detail: 'A chart exists on another sheet.', affectedPartPaths: ['xl/charts/chart2.xml'] },
      ],
    })
    const result = apply({ type: 'removeRows', sourceRows: [3] }, makeProjection(), workbook)
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected structural operation to succeed.')
    expect(result.report.warnings.filter((warning) => warning.includes('drawing or chart relationships'))).toHaveLength(0)
  })

  test('does not mutate the source projection', () => {
    const projection = makeProjection()
    const before = JSON.stringify(projection)
    const result = apply({ type: 'removeRows', sourceRows: [3] }, projection)
    expect(result.ok).toBe(true)
    expect(JSON.stringify(projection)).toBe(before)
  })

  function makeSemanticProjection() {
    return makeProjection({
      rows: [
        ['', '', ' '],
        ['alpha', '1', 'north'],
        ['beta', '', 'north'],
        ['alpha', '1', 'north'],
      ],
      sourceRowIndexes: [2, 3, 4, 5],
      formulaCellAddresses: ['B4'],
      emptyStringCellAddresses: ['B2', 'B4'],
      cellSemanticsComplete: true,
    })
  }

  test('distinguishes blank, empty-string, whitespace and formula cells before missing-value handling', () => {
    const projection = makeSemanticProjection()
    const cellAt = createExcelCellSemanticsLookup(projection)
    expect([0, 1, 2, 3].map((rowIndex) =>
      [0, 1, 2].map((columnIndex) => cellAt(rowIndex, columnIndex)),
    )).toEqual([
      [
        { formula: false, valueKind: 'blank' },
        { formula: false, valueKind: 'empty-string' },
        { formula: false, valueKind: 'whitespace' },
      ],
      [
        { formula: false, valueKind: 'value' },
        { formula: false, valueKind: 'value' },
        { formula: false, valueKind: 'value' },
      ],
      [
        { formula: false, valueKind: 'value' },
        { formula: true, valueKind: 'empty-string' },
        { formula: false, valueKind: 'value' },
      ],
      [
        { formula: false, valueKind: 'value' },
        { formula: false, valueKind: 'value' },
        { formula: false, valueKind: 'value' },
      ],
    ])
  })

  test('drops rows with selected blank values but excludes formula cells by default', () => {
    const result = apply({
      type: 'handleMissingValues',
      columnIds: ['account-id', 'amount', 'region'],
      missingPolicy: 'blank-only',
      formulaPolicy: 'exclude-formula-cells',
      action: { kind: 'drop-rows', match: 'any' },
    }, makeSemanticProjection())
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected missing-row removal to succeed.')
    expect(result.projection.rowOrigins.map((origin) => origin.row)).toEqual([3, 4, 5])
    expect(result.report.rowsRemoved).toBe(1)
    expect(result.report.missingCellsDetected).toBe(1)
  })

  test('can fill blank, empty-string and whitespace cells without overwriting formulas by default', () => {
    const result = apply({
      type: 'handleMissingValues',
      columnIds: ['account-id', 'amount', 'region'],
      missingPolicy: 'blank-empty-string-and-whitespace',
      formulaPolicy: 'exclude-formula-cells',
      action: { kind: 'fill', value: 'N/A' },
    }, makeSemanticProjection())
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected missing-value fill to succeed.')
    expect(result.projection.view.rows[0]).toEqual(['N/A', 'N/A', 'N/A'])
    expect(result.projection.view.rows[2]?.[1]).toBe('')
    expect(createExcelCellSemanticsLookup(result.projection)(2, 1)).toEqual({ formula: true, valueKind: 'empty-string' })
    expect(result.report.filledCells).toBe(3)
  })

  test('includes cached formula values only when explicitly requested', () => {
    const result = apply({
      type: 'handleMissingValues',
      columnIds: ['amount'],
      missingPolicy: 'blank-and-empty-string',
      formulaPolicy: 'include-cached-values',
      action: { kind: 'fill', value: '0' },
    }, makeSemanticProjection())
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected explicit cached-value fill to succeed.')
    expect(result.projection.view.rows[2]?.[1]).toBe('0')
    expect(createExcelCellSemanticsLookup(result.projection)(2, 1)).toEqual({ formula: false, valueKind: 'value' })
  })

  test('removes duplicates using selected keys and keeps the first or last row deterministically', () => {
    const first = apply({
      type: 'removeDuplicates',
      columnIds: ['amount', 'region'],
      keep: 'first',
      caseSensitive: false,
      trimValues: true,
      formulaPolicy: 'exclude-formula-cells',
    }, makeSemanticProjection())
    expect(first.ok).toBe(true)
    if (!first.ok) throw new Error('Expected duplicate removal to succeed.')
    expect(first.projection.rowOrigins.map((origin) => origin.row)).toEqual([2, 3, 4])
    expect(first.report.duplicatesRemoved).toBe(1)

    const last = apply({
      type: 'removeDuplicates',
      columnIds: ['amount', 'region'],
      keep: 'last',
      caseSensitive: false,
      trimValues: true,
      formulaPolicy: 'exclude-formula-cells',
    }, makeSemanticProjection())
    expect(last.ok).toBe(true)
    if (!last.ok) throw new Error('Expected keep-last duplicate removal to succeed.')
    expect(last.projection.rowOrigins.map((origin) => origin.row)).toEqual([2, 4, 5])
  })

  test('keeps blank, empty-string and whitespace keys distinct during duplicate comparison', () => {
    const projection = createExcelWorksheetDatasetProjection({
      datasetId: 'duplicate-semantics',
      workbookId: 'workbook-1',
      worksheetId: 'sheet-1',
      worksheetName: 'Sales',
      fileName: 'sales.xlsx',
      revision: 3,
      headerRowIndex: 1,
      columns: ['Value'],
      rows: [[''], [''], [' '], ['']],
      kinds: [
        { columnId: 'value', kind: 'text', source: 'unspecified', unparsedCount: 0, sampleUnparsed: [] },
      ],
      sourceRowIndexes: [2, 3, 4, 5],
      sourceColumnIndexes: [1],
      emptyStringCellAddresses: ['A3'],
      cellSemanticsComplete: true,
    })
    const result = apply({
      type: 'removeDuplicates',
      columnIds: ['account-id'],
      keep: 'first',
      caseSensitive: true,
      trimValues: true,
      formulaPolicy: 'exclude-formula-cells',
    }, projection)
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected semantic duplicate removal to succeed.')
    expect(result.projection.rowOrigins.map((origin) => origin.row)).toEqual([2, 3, 4])
  })

  test('refuses missing-value and duplicate operations when the semantic index is incomplete', () => {
    expect(apply({
      type: 'handleMissingValues',
      columnIds: ['amount'],
      missingPolicy: 'blank-only',
      formulaPolicy: 'exclude-formula-cells',
      action: { kind: 'drop-rows', match: 'any' },
    })).toMatchObject({ ok: false, errors: [{ code: 'cell-semantics-incomplete' }] })
    expect(apply({
      type: 'removeDuplicates',
      columnIds: ['amount'],
      keep: 'first',
      caseSensitive: true,
      trimValues: false,
      formulaPolicy: 'exclude-formula-cells',
    })).toMatchObject({ ok: false, errors: [{ code: 'cell-semantics-incomplete' }] })
  })

  test('preserves cell semantic metadata through row and column operations', () => {
    const projection = makeSemanticProjection()
    const rows = apply({ type: 'removeRows', sourceRows: [3] }, projection)
    expect(rows.ok).toBe(true)
    if (!rows.ok) throw new Error('Expected row operation to succeed.')
    expect(rows.projection.formulaCellAddresses).toEqual(projection.formulaCellAddresses)
    expect(createExcelCellSemanticsLookup(rows.projection)(1, 1)).toEqual(
      createExcelCellSemanticsLookup(projection)(2, 1),
    )

    const columns = apply({ type: 'removeColumns', columnIds: ['region'] }, projection)
    expect(columns.ok).toBe(true)
    if (!columns.ok) throw new Error('Expected column operation to succeed.')
    expect(createExcelCellSemanticsLookup(columns.projection)(0, 1)).toEqual(
      createExcelCellSemanticsLookup(projection)(0, 1),
    )
  })

  test('previews destructive missing and duplicate operations without mutating the source projection', () => {
    const projection = makeSemanticProjection()
    const before = JSON.stringify(projection)
    const preview = previewExcelWorksheetOperation(projection, {
      type: 'removeDuplicates',
      columnIds: ['amount', 'region'],
      keep: 'first',
      caseSensitive: false,
      trimValues: true,
      formulaPolicy: 'exclude-formula-cells',
    }, makeWorkbook(), makeWorksheet())
    expect(preview.ok).toBe(true)
    if (!preview.ok) throw new Error('Expected duplicate preview to succeed.')
    expect(preview.preview.requiresConfirmation).toBe(true)
    expect(preview.preview.candidateProjection.rowOrigins.map((origin) => origin.row)).toEqual([2, 3, 4])
    expect(JSON.stringify(projection)).toBe(before)
  })

  test('returns an actionable error for malformed operations and projections', () => {
    expect(apply({ type: 'deleteEverything' })).toMatchObject({
      ok: false,
      errors: [{ code: 'invalid-operation' }],
    })
    const malformed = {
      ...makeProjection(),
      rowOrigins: [],
    }
    expect(apply({ type: 'removeRows', sourceRows: [2] }, malformed as ReturnType<typeof makeProjection>)).toMatchObject({
      ok: false,
      errors: [{ code: 'invalid-projection' }],
    })
  })
})
