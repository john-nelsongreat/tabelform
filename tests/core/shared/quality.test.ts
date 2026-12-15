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
})
