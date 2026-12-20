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

function makeSingleColumnProjection(
  values: readonly string[],
  options: {
    formulaCellAddresses?: readonly string[]
    emptyStringCellAddresses?: readonly string[]
  } = {},
) {
  return createExcelWorksheetDatasetProjection({
    datasetId: 'conversion-dataset',
    workbookId: 'workbook-1',
    worksheetId: 'sheet-1',
    worksheetName: 'Sales',
    fileName: 'sales.xlsx',
    revision: 4,
    headerRowIndex: 1,
    columns: ['Value'],
    rows: values.map((value) => [value]),
    kinds: [
      { columnId: 'value', kind: 'text', source: 'unspecified', unparsedCount: 0, sampleUnparsed: [] },
    ],
    sourceRowIndexes: values.map((_, index) => index + 2),
    sourceColumnIndexes: [1],
    formulaCellAddresses: options.formulaCellAddresses ?? [],
    emptyStringCellAddresses: options.emptyStringCellAddresses ?? [],
    cellSemanticsComplete: true,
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
    const projection = { ...makeProjection(), cellSemanticsComplete: true }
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
      columnIds: ['value'],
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


describe('B6.3 explicit type and value conversions', () => {
  const numericOptions = {
    type: 'convertColumn',
    columnId: 'value',
    targetKind: 'numeric',
    formulaPolicy: 'exclude-formula-cells',
    onInvalid: 'keep-original',
    decimalSeparator: '.',
    groupSeparator: ',',
    dateOrder: 'ymd',
    allowExcelSerial: false,
  } as const

  test('normalizes grouped numbers without losing decimal precision or silently accepting bad grouping', () => {
    const projection = makeSingleColumnProjection([
      '00123',
      '1,234.50',
      '9007199254740993.1234',
      '12,34',
    ])
    const result = apply(numericOptions, projection)
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected numeric conversion to succeed.')
    expect(result.projection.view.rows.map((row) => row[0])).toEqual([
      '123',
      '1234.50',
      '9007199254740993.1234',
      '12,34',
    ])
    expect(result.projection.view.kinds[0]).toMatchObject({
      kind: 'numeric',
      source: 'user-declared',
      unparsedCount: 1,
      sampleUnparsed: [{ rowSource: 5, value: '12,34' }],
    })
    expect(result.report.convertedCells).toBe(3)
    expect(result.report.conversionFailures).toBe(1)
  })

  test('supports decimal-comma and dot-grouping without locale guessing', () => {
    const result = apply({
      ...numericOptions,
      decimalSeparator: ',',
      groupSeparator: '.',
    }, makeSingleColumnProjection(['1.234,50']))
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected decimal-comma conversion to succeed.')
    expect(result.projection.view.rows[0]?.[0]).toBe('1234.50')
  })

  test('fails atomically when invalid values are configured to fail', () => {
    const projection = makeSingleColumnProjection(['12.50', 'not-a-number'])
    const before = JSON.stringify(projection)
    const result = apply({
      ...numericOptions,
      groupSeparator: null,
      onInvalid: 'fail',
    }, projection)
    expect(result).toMatchObject({ ok: false, errors: [{ code: 'invalid-conversion' }] })
    expect(JSON.stringify(projection)).toBe(before)
  })

  test('preserves leading zeros when the target is text or identifier', () => {
    const projection = makeSingleColumnProjection(['00123', '00007'])
    const text = apply({
      type: 'convertColumn',
      columnId: 'value',
      targetKind: 'identifier',
      formulaPolicy: 'exclude-formula-cells',
      onInvalid: 'keep-original',
    }, projection)
    expect(text.ok).toBe(true)
    if (!text.ok) throw new Error('Expected identifier conversion to succeed.')
    expect(text.projection.view.rows.map((row) => row[0])).toEqual(['00123', '00007'])
    expect(text.projection.view.kinds[0]?.kind).toBe('identifier')
  })

  test('parses explicit date orders, leap dates and time-only values', () => {
    const mdy = apply({
      type: 'convertColumn', columnId: 'value', targetKind: 'date',
      formulaPolicy: 'exclude-formula-cells', onInvalid: 'keep-original',
      decimalSeparator: '.', groupSeparator: null, dateOrder: 'mdy', allowExcelSerial: false,
    }, makeSingleColumnProjection(['03/04/2024']))
    expect(mdy.ok).toBe(true)
    if (!mdy.ok) throw new Error('Expected mdy date conversion to succeed.')
    expect(mdy.projection.view.rows[0]?.[0]).toBe('2024-03-04')

    const dmy = apply({
      type: 'convertColumn', columnId: 'value', targetKind: 'date',
      formulaPolicy: 'exclude-formula-cells', onInvalid: 'keep-original',
      decimalSeparator: '.', groupSeparator: null, dateOrder: 'dmy', allowExcelSerial: false,
    }, makeSingleColumnProjection(['31/12/2024']))
    expect(dmy.ok).toBe(true)
    if (!dmy.ok) throw new Error('Expected dmy date conversion to succeed.')
    expect(dmy.projection.view.rows[0]?.[0]).toBe('2024-12-31')

    const ymd = apply({
      type: 'convertColumn', columnId: 'value', targetKind: 'date',
      formulaPolicy: 'exclude-formula-cells', onInvalid: 'keep-original',
      decimalSeparator: '.', groupSeparator: null, dateOrder: 'ymd', allowExcelSerial: false,
    }, makeSingleColumnProjection(['2024-02-29', '2024-02-30', '13:05']))
    expect(ymd.ok).toBe(true)
    if (!ymd.ok) throw new Error('Expected ymd date conversion to succeed.')
    expect(ymd.projection.view.rows.map((row) => row[0])).toEqual([
      '2024-02-29',
      '2024-02-30',
      '13:05:00',
    ])
    expect(ymd.projection.view.kinds[0]?.unparsedCount).toBe(1)
  })

  test('handles Excel 1900 and 1904 date systems and rejects the fictitious 1900 leap day', () => {
    const serials = makeSingleColumnProjection(['1', '60', '61', '45292.5'])
    const result = apply({
      type: 'convertColumn', columnId: 'value', targetKind: 'date',
      formulaPolicy: 'exclude-formula-cells', onInvalid: 'keep-original',
      decimalSeparator: '.', groupSeparator: null, dateOrder: 'ymd', allowExcelSerial: true,
    }, serials, makeWorkbook({ dateSystem: '1900' }))
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected 1900 serial conversion to succeed.')
    expect(result.projection.view.rows.map((row) => row[0])).toEqual([
      '1900-01-01',
      '60',
      '1900-03-01',
      '2024-01-01T12:00:00',
    ])
    expect(result.report.conversionFailures).toBe(1)

    const serial1904 = apply({
      type: 'convertColumn', columnId: 'value', targetKind: 'date',
      formulaPolicy: 'exclude-formula-cells', onInvalid: 'keep-original',
      decimalSeparator: '.', groupSeparator: null, dateOrder: 'ymd', allowExcelSerial: true,
    }, makeSingleColumnProjection(['0']), makeWorkbook({ dateSystem: '1904' }))
    expect(serial1904.ok).toBe(true)
    if (!serial1904.ok) throw new Error('Expected 1904 serial conversion to succeed.')
    expect(serial1904.projection.view.rows[0]?.[0]).toBe('1904-01-01')
  })

  test('normalizes boolean tokens and reports unknown values without coercion', () => {
    const result = apply({
      type: 'convertColumn', columnId: 'value', targetKind: 'boolean',
      formulaPolicy: 'exclude-formula-cells', onInvalid: 'keep-original',
    }, makeSingleColumnProjection(['Yes', '0', 'maybe']))
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected boolean conversion to succeed.')
    expect(result.projection.view.rows.map((row) => row[0])).toEqual(['true', 'false', 'maybe'])
    expect(result.projection.view.kinds[0]).toMatchObject({ kind: 'boolean', unparsedCount: 1 })
  })


  test('requires preview confirmation for value conversions', () => {
    const projection = makeSingleColumnProjection(['00123'])
    const preview = previewExcelWorksheetOperation(projection, {
      ...numericOptions,
      groupSeparator: null,
    }, makeWorkbook(), makeWorksheet())
    expect(preview.ok).toBe(true)
    if (!preview.ok) throw new Error('Expected conversion preview to succeed.')
    expect(preview.preview.requiresConfirmation).toBe(true)
    expect(preview.preview.candidateProjection.view.rows[0]?.[0]).toBe('123')
    expect(projection.view.rows[0]?.[0]).toBe('00123')
  })

  test('rejects equal decimal and group separators rather than guessing', () => {
    const result = apply({
      ...numericOptions,
      groupSeparator: '.',
    }, makeSingleColumnProjection(['1.234']))
    expect(result).toMatchObject({ ok: false, errors: [{ code: 'invalid-operation' }] })
  })

  test('excludes formula cells by default and converts cached values only by explicit choice', () => {
    const projection = makeSingleColumnProjection(['1,234', '2,345'], { formulaCellAddresses: ['A2'] })
    const excluded = apply(numericOptions, projection)
    expect(excluded.ok).toBe(true)
    if (!excluded.ok) throw new Error('Expected formula-excluding conversion to succeed.')
    expect(excluded.projection.view.rows.map((row) => row[0])).toEqual(['1,234', '2345'])
    expect(excluded.projection.formulaCellAddresses).toEqual(['A2'])

    const included = apply({
      ...numericOptions,
      formulaPolicy: 'include-cached-values',
    }, projection)
    expect(included.ok).toBe(true)
    if (!included.ok) throw new Error('Expected explicit cached-value conversion to succeed.')
    expect(included.projection.view.rows.map((row) => row[0])).toEqual(['1234', '2345'])
    expect(included.projection.formulaCellAddresses).toEqual([])
  })
})


describe('B6.4 text and conditional transformations', () => {
  test('trims and collapses whitespace across selected columns without mutating the source', () => {
    const projection = makeSingleColumnProjection(['  Ada  Lovelace  ', ' Grace   Hopper ', '   '])
    const before = JSON.stringify(projection)
    const result = apply({
      type: 'transformText',
      columnIds: ['value'],
      formulaPolicy: 'exclude-formula-cells',
      action: { kind: 'trim', mode: 'both', collapseWhitespace: true },
    }, projection)
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected trim transformation to succeed.')
    expect(result.projection.view.rows.map((row) => row[0])).toEqual(['Ada Lovelace', 'Grace Hopper', ''])
    expect(JSON.stringify(projection)).toBe(before)
    expect(result.report.columnsAffected).toBe(1)
  })

  test('supports Unicode-aware case conversion and literal find/replace', () => {
    const projection = makeSingleColumnProjection(['élan vital', 'a+b a+b', 'Straße'])
    const upper = apply({
      type: 'transformText', columnIds: ['value'], formulaPolicy: 'exclude-formula-cells',
      action: { kind: 'case', mode: 'upper' },
    }, projection)
    expect(upper.ok).toBe(true)
    if (!upper.ok) throw new Error('Expected uppercase transformation to succeed.')
    expect(upper.projection.view.rows.map((row) => row[0])).toEqual(['ÉLAN VITAL', 'A+B A+B', 'STRASSE'])

    const replaced = apply({
      type: 'transformText', columnIds: ['value'], formulaPolicy: 'exclude-formula-cells',
      action: { kind: 'replace', find: 'a+b', replace: 'x', caseSensitive: true, replaceAll: false },
    }, makeSingleColumnProjection(['a+b a+b']))
    expect(replaced.ok).toBe(true)
    if (!replaced.ok) throw new Error('Expected literal replacement to succeed.')
    expect(replaced.projection.view.rows[0]?.[0]).toBe('x a+b')
  })

  test('conditional rules distinguish blank, empty-string and whitespace cells', () => {
    const projection = makeSingleColumnProjection(['', '', '   ', 'north', 'North'], {
      emptyStringCellAddresses: ['A3'],
    })
    const result = apply({
      type: 'conditionalTransform', columnId: 'value', formulaPolicy: 'exclude-formula-cells',
      condition: { kind: 'is-empty-string' },
      action: { kind: 'set-value', value: 'EMPTY' },
    }, projection)
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected empty-string conditional rule to succeed.')
    expect(result.projection.view.rows.map((row) => row[0])).toEqual(['', 'EMPTY', '   ', 'north', 'North'])
  })

  test('conditional matching is explicit about case and formula cells', () => {
    const projection = makeSingleColumnProjection(['North', 'North', 'South'], {
      formulaCellAddresses: ['A2'],
    })
    const excluded = apply({
      type: 'conditionalTransform', columnId: 'value', formulaPolicy: 'exclude-formula-cells',
      condition: { kind: 'equals', value: 'north', caseSensitive: false },
      action: { kind: 'set-value', value: 'N' },
    }, projection)
    expect(excluded.ok).toBe(true)
    if (!excluded.ok) throw new Error('Expected formula-excluding rule to succeed.')
    expect(excluded.projection.view.rows.map((row) => row[0])).toEqual(['North', 'N', 'South'])
    expect(excluded.projection.formulaCellAddresses).toEqual(['A2'])
  })

  test('splits a column into adjacent derived fields and preserves worksheet lineage', () => {
    const projection = makeSingleColumnProjection(['Ada Lovelace', 'Grace Hopper'])
    const result = apply({
      type: 'splitColumn', columnId: 'value', delimiter: ' ',
      outputColumnNames: ['First name', 'Last name'], remainder: 'last',
      keepSourceColumn: true, formulaPolicy: 'exclude-formula-cells',
    }, projection)
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected split operation to succeed.')
    expect(result.projection.view.columns).toEqual(['Value', 'First name', 'Last name'])
    expect(result.projection.view.rows).toEqual([
      ['Ada Lovelace', 'Ada', 'Lovelace'],
      ['Grace Hopper', 'Grace', 'Hopper'],
    ])
    expect(result.projection.columnSourceIndexes).toEqual([[1], [1], [1]])
    expect(result.projection.cellOrigins[1]?.[2]).toEqual({ sheetId: 'sheet-1', row: 3, column: 1 })
    expect(result.report.columnsAdded).toBe(2)
  })

  test('split with include-cached-values only removes formula identity when the source is dropped', () => {
    const projection = makeSingleColumnProjection(['A-B', 'C-D'], { formulaCellAddresses: ['A2'] })
    const result = apply({
      type: 'splitColumn', columnId: 'value', delimiter: '-',
      outputColumnNames: ['Left', 'Right'], remainder: 'last',
      keepSourceColumn: false, formulaPolicy: 'include-cached-values',
    }, projection)
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected cached-value split to succeed.')
    expect(result.projection.view.rows).toEqual([['A', 'B'], ['C', 'D']])
    expect(result.projection.formulaCellAddresses).toEqual([])
    expect(createExcelCellSemanticsLookup(result.projection)(0, 0).formula).toBe(false)
  })

  test('combines columns with deterministic trimming and empty-value handling', () => {
    const result = apply({
      type: 'combineColumns', columnIds: ['account-id', 'region'],
      outputColumnName: 'Account / Region', delimiter: ' — ',
      trimValues: true, skipEmptyValues: true, keepSourceColumns: true,
      formulaPolicy: 'exclude-formula-cells',
    }, makeProjection({ cellSemanticsComplete: true }))
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected combine operation to succeed.')
    expect(result.projection.view.columns).toEqual(['Account ID', 'Account / Region', 'Amount', 'Region'])
    expect(result.projection.view.rows[0]).toEqual(['00123', '00123 — North', '12.50', 'North'])
    expect(result.projection.columnSourceIndexes[1]).toEqual([1, 3])
    expect(result.report.columnsAdded).toBe(1)
  })

  test('excludes formula cached values from combined output and preserves source formula identity', () => {
    const result = apply({
      type: 'combineColumns', columnIds: ['account-id', 'region'],
      outputColumnName: 'Combined', delimiter: '|',
      trimValues: false, skipEmptyValues: false, keepSourceColumns: true,
      formulaPolicy: 'exclude-formula-cells',
    }, makeProjection({ formulaCellAddresses: ['A2'], cellSemanticsComplete: true }))
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected formula-excluding combine to succeed.')
    expect(result.projection.view.rows[0]?.[1]).toBe('')
    expect(result.projection.formulaCellAddresses).toContain('A2')
  })


  test('rejects cached formula conversion when split output shares source lineage', () => {
    const source = makeSingleColumnProjection(['A-B', 'C-D'], { formulaCellAddresses: ['A2'] })
    const split = apply({
      type: 'splitColumn', columnId: 'value', delimiter: '-',
      outputColumnNames: ['Left', 'Right'], remainder: 'last',
      keepSourceColumn: true, formulaPolicy: 'exclude-formula-cells',
    }, source)
    expect(split.ok).toBe(true)
    if (!split.ok) throw new Error('Expected formula-excluding split to succeed.')
    const converted = apply({
      type: 'convertColumn', columnId: 'derived-left', targetKind: 'text',
      formulaPolicy: 'include-cached-values', onInvalid: 'keep-original',
    }, split.projection)
    expect(converted).toMatchObject({
      ok: false,
      errors: [{ code: 'formula-transform-unsupported' }],
    })
  })

  test('requires confirmation for split and combine preview plans', () => {
    const split = previewExcelWorksheetOperation(makeSingleColumnProjection(['a-b']), {
      type: 'splitColumn', columnId: 'value', delimiter: '-',
      outputColumnNames: ['Left', 'Right'], remainder: 'last',
      keepSourceColumn: false, formulaPolicy: 'exclude-formula-cells',
    }, makeWorkbook(), makeWorksheet())
    expect(split.ok).toBe(true)
    if (!split.ok) throw new Error('Expected split preview to succeed.')
    expect(split.preview.requiresConfirmation).toBe(true)
    expect(split.preview.candidateProjection.view.rows).toEqual([['a', 'b']])
  })
})


describe('B8.1 Excel typed filtering and stable multi-key sorting', () => {
  test('filters worksheet rows with explicit numeric comparison and preserves source coordinates', () => {
    const projection = makeProjection({ cellSemanticsComplete: true })
    const result = apply({
      type: 'filterRows',
      conditions: [{ columnId: 'amount', condition: { kind: 'greater-than', value: '12.50', dataType: 'number' } }],
      match: 'all',
      formulaPolicy: 'exclude-formula-cells',
      keepMatches: true,
    }, projection)
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected worksheet filtering to succeed.')
    expect(result.projection.view.rows.map((row) => row[0])).toEqual(['00456', '00789'])
    expect(result.projection.rowOrigins.map((origin) => origin.row)).toEqual([3, 4])
    expect(result.report.rowsRemoved).toBe(1)
  })

  test('sorts by multiple keys stably and leaves the original projection unchanged', () => {
    const projection = makeProjection({ cellSemanticsComplete: true })
    const before = JSON.stringify(projection)
    const preview = previewExcelWorksheetOperation(projection, {
      type: 'sortRows',
      formulaPolicy: 'exclude-formula-cells',
      keys: [
        { columnId: 'amount', direction: 'descending', dataType: 'number', caseSensitive: false, empty: 'last' },
        { columnId: 'account-id', direction: 'ascending', dataType: 'text', caseSensitive: true, empty: 'last' },
      ],
    }, makeWorkbook(), makeWorksheet())
    expect(preview.ok).toBe(true)
    if (!preview.ok) throw new Error('Expected worksheet sort preview to succeed.')
    expect(preview.preview.candidateProjection.view.rows.map((row) => row[0])).toEqual(['00789', '00456', '00123'])
    expect(preview.preview.candidateProjection.rowOrigins.map((origin) => origin.row)).toEqual([4, 3, 2])
    expect(JSON.stringify(projection)).toBe(before)
  })

  test('fails closed when filtering would remove every worksheet row', () => {
    expect(apply({
      type: 'filterRows',
      conditions: [{ columnId: 'amount', condition: { kind: 'equals', value: 'missing', dataType: 'text' } }],
      match: 'all',
      formulaPolicy: 'exclude-formula-cells',
      keepMatches: true,
    }, makeProjection({ cellSemanticsComplete: true }))).toMatchObject({ ok: false, errors: [{ code: 'empty-result' }] })
  })
})

describe('B8.1 Excel typed filtering and stable multi-key sorting', () => {
  test('filters worksheet rows with explicit numeric comparison and preserves source coordinates', () => {
    const projection = makeProjection({ cellSemanticsComplete: true })
    const result = apply({
      type: 'filterRows',
      conditions: [{ columnId: 'amount', condition: { kind: 'greater-than', value: '12.50', dataType: 'number' } }],
      match: 'all',
      formulaPolicy: 'exclude-formula-cells',
      keepMatches: true,
    }, projection)
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected worksheet filtering to succeed.')
    expect(result.projection.view.rows.map((row) => row[0])).toEqual(['00456', '00789'])
    expect(result.projection.rowOrigins.map((origin) => origin.row)).toEqual([3, 4])
    expect(result.report.rowsRemoved).toBe(1)
  })

  test('sorts by multiple keys stably and leaves the original projection unchanged', () => {
    const projection = makeProjection({ cellSemanticsComplete: true })
    const before = JSON.stringify(projection)
    const preview = previewExcelWorksheetOperation(projection, {
      type: 'sortRows',
      formulaPolicy: 'exclude-formula-cells',
      keys: [
        { columnId: 'amount', direction: 'descending', dataType: 'number', caseSensitive: false, empty: 'last' },
        { columnId: 'account-id', direction: 'ascending', dataType: 'text', caseSensitive: true, empty: 'last' },
      ],
    }, makeWorkbook(), makeWorksheet())
    expect(preview.ok).toBe(true)
    if (!preview.ok) throw new Error('Expected worksheet sort preview to succeed.')
    expect(preview.preview.candidateProjection.view.rows.map((row) => row[0])).toEqual(['00789', '00456', '00123'])
    expect(preview.preview.candidateProjection.rowOrigins.map((origin) => origin.row)).toEqual([4, 3, 2])
    expect(JSON.stringify(projection)).toBe(before)
  })

  test('fails closed when filtering would remove every worksheet row', () => {
    expect(apply({
      type: 'filterRows',
      conditions: [{ columnId: 'amount', condition: { kind: 'equals', value: 'missing', dataType: 'text' } }],
      match: 'all',
      formulaPolicy: 'exclude-formula-cells',
      keepMatches: true,
    }, makeProjection({ cellSemanticsComplete: true }))).toMatchObject({ ok: false, errors: [{ code: 'empty-result' }] })
  })

  test('combines worksheet predicates with AND and OR while preserving source row coordinates', () => {
    const projection = makeProjection({ cellSemanticsComplete: true })
    const all = apply({
      type: 'filterRows',
      conditions: [
        { columnId: 'amount', condition: { kind: 'greater-than', value: '12.5', dataType: 'number' } },
        { columnId: 'region', condition: { kind: 'equals', value: 'West', dataType: 'text' } },
      ],
      match: 'all',
      formulaPolicy: 'exclude-formula-cells',
      keepMatches: true,
    }, projection)
    expect(all.ok).toBe(true)
    if (!all.ok) throw new Error('Expected AND filter to succeed.')
    expect(all.projection.view.rows.map((row) => row[0])).toEqual(['00789'])

    const any = apply({
      type: 'filterRows',
      conditions: [
        { columnId: 'amount', condition: { kind: 'greater-than', value: '25', dataType: 'number' } },
        { columnId: 'region', condition: { kind: 'equals', value: 'South', dataType: 'text' } },
      ],
      match: 'any',
      formulaPolicy: 'exclude-formula-cells',
      keepMatches: true,
    }, projection)
    expect(any.ok).toBe(true)
    if (!any.ok) throw new Error('Expected OR filter to succeed.')
    expect(any.projection.view.rows.map((row) => row[0])).toEqual(['00456', '00789'])
  })

})

describe('B8.2 Excel calculated columns', () => {
  test('adds a typed derived column while preserving source worksheet lineage', () => {
    const projection = makeProjection({ cellSemanticsComplete: true })
    const before = JSON.stringify(projection)
    const result = applyExcelWorksheetOperation(projection, {
      type: 'addCalculatedColumn',
      outputColumnName: 'Double Amount',
      expression: 'NUMBER(COL("Amount")) * 2',
      formulaPolicy: 'exclude-formula-cells',
    }, makeWorkbook(), makeWorksheet())
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected Excel calculated column to succeed.')
    expect(result.projection.view.columns).toEqual(['Account ID', 'Amount', 'Region', 'Double Amount'])
    expect(result.projection.view.rows.map((row) => row[3])).toEqual(['25', '40', '60'])
    expect(result.projection.view.kinds[3]?.kind).toBe('numeric')
    expect(result.projection.rowOrigins).toEqual(projection.rowOrigins)
    expect(result.projection.columnSourceIndexes[3]).toEqual([2])
    expect(JSON.stringify(projection)).toBe(before)
    expect(result.report.columnsAdded).toBe(1)
  })

  test('excludes formula dependencies by default and includes cached values only by explicit choice', () => {
    const projection = makeProjection({ cellSemanticsComplete: true, formulaCellAddresses: ['B2'] })
    const excluded = applyExcelWorksheetOperation(projection, {
      type: 'addCalculatedColumn',
      outputColumnName: 'Double Amount',
      expression: 'NUMBER(COL("Amount")) * 2',
      formulaPolicy: 'exclude-formula-cells',
    }, makeWorkbook(), makeWorksheet())
    expect(excluded.ok).toBe(true)
    if (!excluded.ok) throw new Error('Expected formula-excluding calculation to succeed.')
    expect(excluded.projection.view.rows.map((row) => row[3])).toEqual(['', '40', '60'])

    const included = applyExcelWorksheetOperation(projection, {
      type: 'addCalculatedColumn',
      outputColumnName: 'Double Amount',
      expression: 'NUMBER(COL("Amount")) * 2',
      formulaPolicy: 'include-cached-values',
    }, makeWorkbook(), makeWorksheet())
    expect(included.ok).toBe(true)
    if (!included.ok) throw new Error('Expected cached-value calculation to succeed.')
    expect(included.projection.view.rows.map((row) => row[3])).toEqual(['25', '40', '60'])
    expect(included.report.warnings).toContain('Formula cached values were included in this derived operation. Formula expressions remain unchanged in the original workbook.')
  })

  test('reports per-row division errors and fails closed on unknown columns', () => {
    const projection = makeProjection({ cellSemanticsComplete: true })
    const result = applyExcelWorksheetOperation(projection, {
      type: 'addCalculatedColumn',
      outputColumnName: 'Division',
      expression: 'NUMBER(COL("Amount")) / 0',
      formulaPolicy: 'exclude-formula-cells',
    }, makeWorkbook(), makeWorksheet())
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected row-level calculation errors to be reported.')
    expect(result.report.calculationErrorCount).toBe(3)
    expect(result.report.calculationErrors?.[0]).toMatchObject({ rowSource: 2, columnName: 'Division', code: 'divide-by-zero' })
    expect(result.projection.view.rows.map((row) => row[3])).toEqual(['', '', ''])

    expect(applyExcelWorksheetOperation(projection, {
      type: 'addCalculatedColumn',
      outputColumnName: 'Missing',
      expression: 'COL("Not a column")',
      formulaPolicy: 'exclude-formula-cells',
    }, makeWorkbook(), makeWorksheet())).toMatchObject({ ok: false, errors: [{ code: 'invalid-expression' }] })
  })
})


  test('treats formula-excluded dependencies as null for COALESCE', () => {
    const projection = makeProjection({ cellSemanticsComplete: true, formulaCellAddresses: ['B2'] })
    const result = applyExcelWorksheetOperation(projection, {
      type: 'addCalculatedColumn',
      outputColumnName: 'Fallback Amount',
      expression: 'COALESCE(COL("Amount"), 99)',
      formulaPolicy: 'exclude-formula-cells',
    }, makeWorkbook(), makeWorksheet())
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Expected null-aware formula exclusion to succeed.')
    expect(result.projection.view.rows.map((row) => row[3])).toEqual(['99', '20', '30'])
  })
