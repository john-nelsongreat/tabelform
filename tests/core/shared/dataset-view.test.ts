import { describe, expect, test } from 'vitest'

import {
  acceptDatasetView,
  MAX_EXCEL_COLUMN,
  sharedDatasetViewFromCsv,
  sharedDatasetViewFromExcelProjection,
  type DatasetViewCellOrigin,
  type DatasetViewLineage,
  type SharedDatasetView,
} from '../../../src/core/shared/dataset-view'
import { MAX_RECORD_COUNT } from '../../../src/core/import/limits'
import type { ColumnKind, DatasetView, LogicalKind } from '../../../src/core/types'

const VALUES: readonly (readonly string[])[] = [
  ['00123', '10', 'first'],
  ['00007', '20', 'café'],
  ['', '', ''],
]

function kind(columnId: string, logical: LogicalKind): ColumnKind {
  return {
    columnId,
    kind: logical,
    source: logical === 'date' || logical === 'boolean' ? 'workbook-format' : 'unspecified',
    unparsedCount: 0,
    sampleUnparsed: [],
  }
}

function view(overrides: Partial<DatasetView> = {}): DatasetView {
  return {
    id: 'excel-dataset-3-0',
    columns: ['Code', 'Amount', 'Note'],
    rows: VALUES,
    kinds: [kind('col1', 'identifier'), kind('col2', 'numeric'), kind('col3', 'text')],
    rowCount: VALUES.length,
    provenance: { workspace: 'excel', fileName: 'workbook.xlsx', revision: 3 },
    ...overrides,
  }
}

function lineageFor(source: DatasetView, worksheetId = 'sheet-1'): DatasetViewLineage {
  const columnOrigins: DatasetViewCellOrigin[] = source.columns.map((_, index) => ({
    sheetId: worksheetId,
    row: 1,
    column: index + 1,
  }))
  const rowOrigins = source.rows.map((_, index) => ({
    sheetId: worksheetId,
    row: index + 2,
  }))
  const cellOrigins = source.rows.map((row, rowIndex) =>
    row.map((_, columnIndex) => ({
      sheetId: worksheetId,
      row: rowIndex + 2,
      column: columnIndex + 1,
    })),
  )
  return {
    workbookId: 'workbook-1',
    worksheetId,
    worksheetName: 'Sales',
    columnOrigins,
    rowOrigins,
    cellOrigins,
  }
}

const SEMANTICS = {
  numbers: 'source-lexeme' as const,
  dates: 'iso-8601-utc' as const,
  booleans: 'TRUE/FALSE' as const,
  formulaValues: 'cached-values-not-recalculated' as const,
  errorValues: 'blank' as const,
  emptyCells: 'preserved' as const,
  trailingEmptyCells: 'omitted-by-reader' as const,
}

function excelInput(source = view()): SharedDatasetView {
  return sharedDatasetViewFromExcelProjection(
    {
      view: source,
      ...lineageFor(source),
    },
    SEMANTICS,
  )
}

function errorCodes(result: ReturnType<typeof acceptDatasetView>): string[] {
  return result.ok ? [] : result.errors.map((error) => error.code)
}

describe('shared DatasetView service intake', () => {
  test('accepts an Excel view with complete lineage and explicit value semantics', () => {
    const input = excelInput()
    const result = acceptDatasetView(input)

    expect(result).toEqual({ ok: true, value: input })
    expect(input.valueSemantics).toMatchObject({
      formulaValues: 'cached-values-not-recalculated',
      displayedValues: 'not-available',
    })
    expect(input.lineage?.workbookId).toBe('workbook-1')
    expect(input.lineage?.worksheetId).toBe('sheet-1')
    expect(input.lineage?.rowOrigins).toEqual([
      { sheetId: 'sheet-1', row: 2 },
      { sheetId: 'sheet-1', row: 3 },
      { sheetId: 'sheet-1', row: 4 },
    ])
    expect(input.lineage?.cellOrigins[1]?.[2]).toEqual({
      sheetId: 'sheet-1',
      row: 3,
      column: 3,
    })
  })

  test('accepts a CSV view without Excel lineage and never mutates the input', () => {
    const csvView = view({
      id: 'csv-dataset-1',
      provenance: { workspace: 'csv', fileName: 'customers.csv', revision: 1 },
    })
    const before = JSON.stringify(csvView)
    const input = sharedDatasetViewFromCsv(csvView)

    expect(acceptDatasetView(input)).toEqual({ ok: true, value: input })
    expect(input.lineage).toBeNull()
    expect(input.valueSemantics).toBeNull()
    expect(JSON.stringify(csvView)).toBe(before)
  })

  test('requires Excel lineage and value semantics', () => {
    const source = view()
    const input: SharedDatasetView = { view: source, lineage: null, valueSemantics: null }
    expect(errorCodes(acceptDatasetView(input))).toEqual(
      expect.arrayContaining(['missing-lineage', 'missing-value-semantics']),
    )
  })

  test('rejects Excel lineage on a CSV view', () => {
    const source = view({
      provenance: { workspace: 'csv', fileName: 'customers.csv', revision: 1 },
    })
    const input = excelInput(source)
    expect(errorCodes(acceptDatasetView(input))).toContain('invalid-lineage')
  })

  test('rejects ragged rows, non-string cells and a row-count mismatch', () => {
    const ragged = view({ rows: [['00123', '10'], ['00007', '20', 'café']], rowCount: 2 })
    expect(errorCodes(acceptDatasetView(excelInput(ragged)))).toContain('invalid-shape')

    const typed = view({
      rows: [['00123', '10', 'first'], ['00007', 20 as unknown as string, 'café']],
      rowCount: 2,
    })
    expect(errorCodes(acceptDatasetView(excelInput(typed)))).toContain('invalid-value')

    const mismatched = view({ rowCount: 5 })
    expect(errorCodes(acceptDatasetView(excelInput(mismatched)))).toContain('invalid-shape')
  })

  test('rejects duplicate display names and duplicate column ids', () => {
    const duplicateNames = view({ columns: ['Code', 'Amount', 'Code'] })
    expect(errorCodes(acceptDatasetView(excelInput(duplicateNames)))).toContain(
      'invalid-shape',
    )

    const duplicateIds = view({
      kinds: [
        kind('col1', 'identifier'),
        kind('col1', 'numeric'),
        kind('col3', 'text'),
      ],
    })
    expect(errorCodes(acceptDatasetView(excelInput(duplicateIds)))).toContain('invalid-kind')
  })

  test('rejects path-like file names and invalid revisions', () => {
    const badName = view({
      provenance: { workspace: 'excel', fileName: 'folder/workbook.xlsx', revision: 3 },
    })
    expect(errorCodes(acceptDatasetView(excelInput(badName)))).toContain(
      'invalid-provenance',
    )

    const badRevision = view({
      provenance: { workspace: 'excel', fileName: 'workbook.xlsx', revision: 0 },
    })
    expect(errorCodes(acceptDatasetView(excelInput(badRevision)))).toContain(
      'invalid-provenance',
    )
  })

  test('refuses oversized row and Excel column counts before walking the grid', () => {
    const oversizedRows = view({ rowCount: MAX_RECORD_COUNT + 1, rows: [] })
    expect(errorCodes(acceptDatasetView(excelInput(oversizedRows)))).toEqual([
      'row-limit-exceeded',
    ])

    const columns = Array.from(
      { length: MAX_EXCEL_COLUMN + 1 },
      (_, index) => `Column ${index + 1}`,
    )
    const oversizedColumns = view({
      columns,
      rows: [],
      kinds: columns.map((_, index) => kind(`col${index + 1}`, 'text')),
      rowCount: 0,
    })
    expect(errorCodes(acceptDatasetView(excelInput(oversizedColumns)))).toEqual([
      'column-limit-exceeded',
    ])
  })

  test('accepts the exact Excel worksheet column ceiling', () => {
    const columns = Array.from({ length: MAX_EXCEL_COLUMN }, (_, index) => `Column ${index + 1}`)
    const source = view({
      columns,
      rows: [],
      kinds: columns.map((_, index) => kind(`col${index + 1}`, 'text')),
      rowCount: 0,
    })
    expect(acceptDatasetView(excelInput(source)).ok).toBe(true)
  })

  test('does not impose the Excel worksheet column ceiling on CSV views', () => {
    const columns = Array.from(
      { length: MAX_EXCEL_COLUMN + 1 },
      (_, index) => `Column ${index + 1}`,
    )
    const csvView = view({
      id: 'csv-wide-dataset',
      columns,
      rows: [],
      kinds: columns.map((_, index) => kind(`col${index + 1}`, 'text')),
      rowCount: 0,
      provenance: { workspace: 'csv', fileName: 'wide.csv', revision: 1 },
    })

    expect(acceptDatasetView(sharedDatasetViewFromCsv(csvView))).toEqual({
      ok: true,
      value: sharedDatasetViewFromCsv(csvView),
    })
  })

  test('rejects lineage that does not match the projected grid', () => {
    const source = view()
    const input = excelInput(source)
    if (input.lineage === null) throw new Error('Expected lineage')
    const badRowCount = acceptDatasetView({
      ...input,
      lineage: { ...input.lineage, rowOrigins: input.lineage.rowOrigins.slice(0, 2) },
    })
    expect(errorCodes(badRowCount)).toContain('invalid-lineage')

    const badSheet = acceptDatasetView({
      ...input,
      lineage: {
        ...input.lineage,
        cellOrigins: input.lineage.cellOrigins.map((row) =>
          row.map((cell) => ({ ...cell, sheetId: 'other-sheet' })),
        ),
      },
    })
    expect(errorCodes(badSheet)).toContain('invalid-lineage')
  })

  test('returns structured errors for malformed runtime inputs instead of throwing', () => {
    expect(() => acceptDatasetView(null as unknown as SharedDatasetView)).not.toThrow()
    expect(errorCodes(acceptDatasetView(null as unknown as SharedDatasetView))).toContain('invalid-view')

    const missingProvenance = excelInput()
    expect(errorCodes(acceptDatasetView({
      ...missingProvenance,
      view: { ...missingProvenance.view, provenance: null as unknown as DatasetView['provenance'] },
    }))).toContain('invalid-shape')

    const malformedKind = excelInput()
    expect(errorCodes(acceptDatasetView({
      ...malformedKind,
      view: {
        ...malformedKind.view,
        kinds: malformedKind.view.kinds.map((item, index) =>
          index === 0 ? { ...item, sampleUnparsed: [null] as unknown as ColumnKind['sampleUnparsed'] } : item,
        ),
      },
    }))).toContain('invalid-kind')

    const malformedLineage = excelInput()
    expect(malformedLineage.lineage).not.toBeNull()
    expect(errorCodes(acceptDatasetView({
      ...malformedLineage,
      lineage: { ...malformedLineage.lineage!, rowOrigins: [null] as unknown as DatasetViewLineage['rowOrigins'] },
    }))).toContain('invalid-lineage')
  })

  test('rejects duplicated, reordered and cross-column source origins', () => {
    const input = excelInput()
    const lineage = input.lineage
    if (lineage === null) throw new Error('Expected lineage')

    const duplicateRows = acceptDatasetView({
      ...input,
      lineage: {
        ...lineage,
        rowOrigins: lineage.rowOrigins.map((origin, index) =>
          index === 1 ? { ...origin, row: lineage.rowOrigins[0]!.row } : origin,
        ),
      },
    })
    expect(errorCodes(duplicateRows)).toContain('invalid-lineage')

    const reorderedRows = acceptDatasetView({
      ...input,
      lineage: {
        ...lineage,
        rowOrigins: [...lineage.rowOrigins].reverse(),
      },
    })
    expect(errorCodes(reorderedRows)).toContain('invalid-lineage')

    const wrongColumn = acceptDatasetView({
      ...input,
      lineage: {
        ...lineage,
        cellOrigins: lineage.cellOrigins.map((row, rowIndex) =>
          rowIndex === 1
            ? row.map((cell, columnIndex) =>
                columnIndex === 1 ? { ...cell, column: 3 } : cell,
              )
            : row,
        ),
      },
    })
    expect(errorCodes(wrongColumn)).toContain('invalid-lineage')
  })

  test('rejects value semantics that claim unavailable displayed values', () => {
    const input = excelInput()
    if (input.valueSemantics === null) throw new Error('Expected value semantics')
    const result = acceptDatasetView({
      ...input,
      valueSemantics: {
        ...input.valueSemantics,
        displayedValues: 'workbook-format' as 'not-available',
      },
    })
    expect(errorCodes(result)).toContain('missing-value-semantics')
  })
})
