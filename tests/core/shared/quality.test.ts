import { describe, expect, test } from 'vitest'

import {
  assessDatasetViewQuality,
  type DatasetViewQualityIssue,
} from '../../../src/core/shared/quality'
import {
  sharedDatasetViewFromCsv,
  sharedDatasetViewFromExcelProjection,
  type DatasetViewLineage,
  type SharedDatasetView,
} from '../../../src/core/shared/dataset-view'
import type { ColumnKind, DatasetView } from '../../../src/core/types'

const ROWS: readonly (readonly string[])[] = [
  ['', '', ''],
  ['x', '', 'y'],
  ['', '', ''],
]

function kind(columnId: string, overrides: Partial<ColumnKind> = {}): ColumnKind {
  return {
    columnId,
    kind: 'text',
    source: 'unspecified',
    unparsedCount: 0,
    sampleUnparsed: [],
    ...overrides,
  }
}

function view(overrides: Partial<DatasetView> = {}): DatasetView {
  return {
    id: 'excel-dataset-3-0',
    columns: ['A', 'B', 'C'],
    rows: ROWS,
    kinds: [
      kind('col1'),
      kind('col2', {
        kind: 'numeric',
        unparsedCount: 2,
        sampleUnparsed: [{ rowSource: 3, value: '?' }],
      }),
      kind('col3'),
    ],
    rowCount: ROWS.length,
    provenance: { workspace: 'excel', fileName: 'workbook.xlsx', revision: 3 },
    ...overrides,
  }
}

function lineageFor(
  source: DatasetView,
  worksheetId = 'sheet-1',
  worksheetName = 'Sales',
): DatasetViewLineage {
  return {
    workbookId: 'workbook-1',
    worksheetId,
    worksheetName,
    columnOrigins: source.columns.map((_, index) => ({
      sheetId: worksheetId,
      row: 1,
      column: index + 1,
    })),
    rowOrigins: source.rows.map((_, index) => ({ sheetId: worksheetId, row: index + 2 })),
    cellOrigins: source.rows.map((row, rowIndex) =>
      row.map((_, columnIndex) => ({
        sheetId: worksheetId,
        row: rowIndex + 2,
        column: columnIndex + 1,
      })),
    ),
  }
}

function excelInput(source = view()): SharedDatasetView {
  return sharedDatasetViewFromExcelProjection(
    {
      view: source,
      ...lineageFor(source),
    },
    {
      numbers: 'source-lexeme',
      dates: 'iso-8601-utc',
      booleans: 'TRUE/FALSE',
      formulaValues: 'cached-values-not-recalculated',
      errorValues: 'blank',
      emptyCells: 'preserved',
      trailingEmptyCells: 'omitted-by-reader',
    },
  )
}

function issue(
  issues: readonly DatasetViewQualityIssue[],
  code: DatasetViewQualityIssue['code'],
): DatasetViewQualityIssue | undefined {
  return issues.find((candidate) => candidate.code === code)
}

describe('shared DatasetView quality assessment', () => {
  test('reports empty cells, rows and columns with source-row references', () => {
    const result = assessDatasetViewQuality(excelInput())
    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.quality).toMatchObject({
      datasetId: 'excel-dataset-3-0',
      workspace: 'excel',
      workbookId: 'workbook-1',
      worksheetId: 'sheet-1',
      worksheetName: 'Sales',
      rowCount: 3,
      columnCount: 3,
      emptyCellCount: 7,
      emptyRowCount: 2,
      emptyColumnCount: 1,
    })

    expect(issue(result.quality.issues, 'empty-cells')).toMatchObject({
      severity: 'info',
      count: 7,
      columnIds: ['col1', 'col2', 'col3'],
    })
    expect(issue(result.quality.issues, 'empty-rows')).toMatchObject({
      severity: 'info',
      count: 2,
      rowIndexes: [1, 3],
      rowSources: [2, 4],
    })
    expect(issue(result.quality.issues, 'empty-columns')).toMatchObject({
      severity: 'info',
      count: 1,
      columnIds: ['col2'],
    })
    expect(issue(result.quality.issues, 'unparsed-values')).toMatchObject({
      severity: 'warning',
      count: 2,
      columnIds: ['col2'],
      examples: [{ rowSource: 3, value: '?' }],
    })
  })

  test('reports no issues for a complete sheet', () => {
    const complete = view({
      rows: [
        ['1', '10', 'yes'],
        ['2', '20', 'no'],
      ],
      kinds: [
        kind('col1', { kind: 'identifier' }),
        kind('col2', { kind: 'numeric' }),
        kind('col3', { kind: 'boolean' }),
      ],
      rowCount: 2,
    })
    const result = assessDatasetViewQuality(excelInput(complete))
    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.quality.emptyCellCount).toBe(0)
    expect(result.quality.emptyRowCount).toBe(0)
    expect(result.quality.emptyColumnCount).toBe(0)
    expect(result.quality.issues).toEqual([])
  })

  test('keeps CSV quality findings parser-neutral with no invented Excel identity', () => {
    const csvView = view({
      id: 'csv-dataset-1',
      provenance: { workspace: 'csv', fileName: 'customers.csv', revision: 1 },
    })
    const result = assessDatasetViewQuality(sharedDatasetViewFromCsv(csvView))
    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.quality.workspace).toBe('csv')
    expect(result.quality.workbookId).toBeNull()
    expect(result.quality.worksheetId).toBeNull()
    expect(result.quality.emptyCellCount).toBe(7)
    const emptyRows = issue(result.quality.issues, 'empty-rows')
    expect(emptyRows?.rowIndexes).toEqual([1, 3])
    expect(emptyRows).not.toHaveProperty('rowSources')
  })

  test('keeps multi-worksheet quality reports independent', () => {
    const second = view({
      id: 'excel-dataset-3-1',
      rows: [['C-1', '30', 'active']],
      kinds: [kind('col1'), kind('col2', { kind: 'numeric' }), kind('col3')],
      rowCount: 1,
    })
    const firstResult = assessDatasetViewQuality(excelInput())
    const secondResult = assessDatasetViewQuality(
      sharedDatasetViewFromExcelProjection(
        {
          view: second,
          ...lineageFor(second, 'sheet-2', 'Customers'),
        },
        {
          numbers: 'source-lexeme',
          dates: 'iso-8601-utc',
          booleans: 'TRUE/FALSE',
          formulaValues: 'not-present',
          errorValues: 'blank',
          emptyCells: 'preserved',
          trailingEmptyCells: 'omitted-by-reader',
        },
      ),
    )

    expect(firstResult.ok && secondResult.ok).toBe(true)
    if (!firstResult.ok || !secondResult.ok) return
    expect(firstResult.quality.worksheetName).toBe('Sales')
    expect(secondResult.quality.worksheetName).toBe('Customers')
    expect(firstResult.quality.emptyCellCount).toBe(7)
    expect(secondResult.quality.emptyCellCount).toBe(0)
    expect(secondResult.quality.issues).toEqual([])
  })

  test('does not mutate the shared view', () => {
    const input = excelInput()
    const before = JSON.stringify(input.view)
    const result = assessDatasetViewQuality(input)
    expect(result.ok).toBe(true)
    expect(JSON.stringify(input.view)).toBe(before)
  })

  test('refuses invalid views before assessing them', () => {
    const input = excelInput()
    const result = assessDatasetViewQuality({
      ...input,
      view: { ...input.view, rows: [['too short']], rowCount: 1 },
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors[0]?.code).toBe('invalid-shape')
  })
  test('detects exact duplicate records and identifies only later repeated rows', () => {
    const duplicateView = view({
      columns: ['Account', 'Amount'],
      rows: [['A-01', '10'], ['B-02', '20'], ['A-01', '10'], ['C-03', '30'], ['B-02', '20']],
      kinds: [kind('account', { kind: 'identifier' }), kind('amount', { kind: 'numeric' })],
      rowCount: 5,
    })
    const result = assessDatasetViewQuality(sharedDatasetViewFromCsv({
      ...duplicateView,
      provenance: { workspace: 'csv', fileName: 'duplicates.csv', revision: 1 },
    }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(issue(result.quality.issues, 'duplicate-rows')).toMatchObject({
      count: 2,
      rowIndexes: [3, 5],
      locationsTruncated: false,
      rule: expect.stringContaining('exact-row-equality'),
    })
  })

  test('detects mixed date lexeme formats without interpreting ambiguous dates', () => {
    const mixedDates = view({
      columns: ['Date'],
      rows: [['2026-01-02'], ['2026-02-03'], ['03/04/2026'], ['2026-04-05'], ['05-06-2026']],
      kinds: [kind('date', { kind: 'date', source: 'user-declared' })],
      rowCount: 5,
    })
    const result = assessDatasetViewQuality(sharedDatasetViewFromCsv({
      ...mixedDates,
      provenance: { workspace: 'csv', fileName: 'dates.csv', revision: 1 },
    }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(issue(result.quality.issues, 'inconsistent-format')).toMatchObject({
      count: 2,
      rowIndexes: [3, 5],
      columnIds: ['date'],
    })
  })

  test('reports numeric-dominant columns with exceptional lexical values', () => {
    const mixed = view({
      columns: ['Quantity'],
      rows: [['10'], ['20'], ['30'], ['40'], ['unknown'], ['50']],
      kinds: [kind('quantity', { kind: 'numeric', source: 'user-declared' })],
      rowCount: 6,
    })
    const result = assessDatasetViewQuality(sharedDatasetViewFromCsv({
      ...mixed,
      provenance: { workspace: 'csv', fileName: 'quantities.csv', revision: 1 },
    }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(issue(result.quality.issues, 'suspicious-type-mixture')).toMatchObject({
      count: 1,
      rowIndexes: [5],
      columnIds: ['quantity'],
    })
  })

  test('does not flag ordinary mixed text or leading-zero identifiers as type anomalies', () => {
    const ordinary = view({
      columns: ['Label', 'Code'],
      rows: [['North', '0012'], ['South', '0013'], ['East', '0014'], ['West', '0015'], ['Central', '0016']],
      kinds: [kind('label'), kind('code', { kind: 'identifier', source: 'user-declared' })],
      rowCount: 5,
    })
    const result = assessDatasetViewQuality(sharedDatasetViewFromCsv({
      ...ordinary,
      provenance: { workspace: 'csv', fileName: 'ordinary.csv', revision: 1 },
    }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.quality.issues.filter((item) =>
      item.code === 'inconsistent-format' || item.code === 'suspicious-type-mixture',
    )).toEqual([])
  })

  test('bounds duplicate row locations while retaining exact counts on large views', () => {
    const largeRows = Array.from({ length: 10_000 }, () => ['same', 'record'])
    const large = view({
      columns: ['A', 'B'],
      rows: largeRows,
      kinds: [kind('a'), kind('b')],
      rowCount: largeRows.length,
    })
    const result = assessDatasetViewQuality(sharedDatasetViewFromCsv({
      ...large,
      provenance: { workspace: 'csv', fileName: 'large.csv', revision: 1 },
    }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(issue(result.quality.issues, 'duplicate-rows')).toMatchObject({
      count: 9_999,
      rowIndexes: expect.arrayContaining([2]),
      locationsTruncated: true,
    })
    expect(issue(result.quality.issues, 'duplicate-rows')?.rowIndexes).toHaveLength(100)
  })

})
