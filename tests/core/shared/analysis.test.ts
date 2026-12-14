import { describe, expect, test } from 'vitest'

import { analyzeDatasetView } from '../../../src/core/shared/analysis'
import {
  MAX_SHARED_DATASET_COLUMNS,
  sharedDatasetViewFromCsv,
  sharedDatasetViewFromExcelProjection,
  type DatasetViewLineage,
  type SharedDatasetView,
} from '../../../src/core/shared/dataset-view'
import { importCsv } from '../../../src/core/import/import-csv'
import { columnDisplayNames } from '../../../src/core/import/dataset'
import { MAX_RECORD_COUNT } from '../../../src/core/import/limits'
import { assessDatasetViewQuality } from '../../../src/core/shared/quality'
import type { ColumnKind, DatasetView } from '../../../src/core/types'

const ROWS: readonly (readonly string[])[] = [
  ['00123', '10', 'first', '=SUM(A1:A2)'],
  ['00007', '20', 'café', ''],
  ['', '', '', ''],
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
    columns: ['Code', 'Amount', 'Note', 'Formula'],
    rows: ROWS,
    kinds: [
      kind('col1', { kind: 'identifier' }),
      kind('col2', { kind: 'numeric', unparsedCount: 1, sampleUnparsed: [{ rowSource: 3, value: 'n/a' }] }),
      kind('col3'),
      kind('col4'),
    ],
    rowCount: ROWS.length,
    provenance: { workspace: 'excel', fileName: 'workbook.xlsx', revision: 3 },
    ...overrides,
  }
}

function lineageFor(source: DatasetView, worksheetId = 'sheet-1'): DatasetViewLineage {
  return {
    workbookId: 'workbook-1',
    worksheetId,
    worksheetName: 'Sales',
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

describe('shared DatasetView analytics', () => {
  test('summarises an Excel view with counts, kinds and source-row formula examples', () => {
    const result = analyzeDatasetView(excelInput())
    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.analysis).toMatchObject({
      datasetId: 'excel-dataset-3-0',
      workspace: 'excel',
      fileName: 'workbook.xlsx',
      revision: 3,
      workbookId: 'workbook-1',
      worksheetId: 'sheet-1',
      worksheetName: 'Sales',
      rowCount: 3,
      columnCount: 4,
      emptyCellCount: 5,
      emptyHeaderCount: 0,
      nonAsciiCellCount: 1,
    })
    expect(result.analysis.formula).toMatchObject({
      flaggedCellCount: 1,
      flaggedHeaderCount: 0,
      flaggedColumnIds: ['col4'],
      examples: [{ rowSource: 2, columnId: 'col4', value: '=SUM(A1:A2)' }],
    })
    expect(result.analysis.columns).toEqual([
      {
        columnId: 'col1',
        displayName: 'Code',
        kind: 'identifier',
        kindSource: 'unspecified',
        emptyCount: 1,
        unparsedCount: 0,
        sampleUnparsedCount: 0,
      },
      {
        columnId: 'col2',
        displayName: 'Amount',
        kind: 'numeric',
        kindSource: 'unspecified',
        emptyCount: 1,
        unparsedCount: 1,
        sampleUnparsedCount: 1,
      },
      {
        columnId: 'col3',
        displayName: 'Note',
        kind: 'text',
        kindSource: 'unspecified',
        emptyCount: 1,
        unparsedCount: 0,
        sampleUnparsedCount: 0,
      },
      {
        columnId: 'col4',
        displayName: 'Formula',
        kind: 'text',
        kindSource: 'unspecified',
        emptyCount: 2,
        unparsedCount: 0,
        sampleUnparsedCount: 0,
      },
    ])
  })

  test('formula examples use true worksheet rows, not working row indexes', () => {
    const source = view()
    const input = excelInput(source)
    const result = analyzeDatasetView(input)
    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.analysis.formula.examples[0]?.rowSource).toBe(2)
    expect(input.lineage?.rowOrigins[0]?.row).toBe(2)
  })

  test('keeps multiple worksheets as independent analyses with distinct identities', () => {
    const first = view({ id: 'excel-dataset-3-0' })
    const second = view({
      id: 'excel-dataset-3-1',
      columns: ['Code', 'Amount', 'Note', 'Formula'],
      rows: [['C-1', '30', 'second', '']],
      kinds: [kind('col1'), kind('col2', { kind: 'numeric' }), kind('col3'), kind('col4')],
      rowCount: 1,
      provenance: { workspace: 'excel', fileName: 'workbook.xlsx', revision: 3 },
    })
    const firstResult = analyzeDatasetView(excelInput(first))
    const secondResult = analyzeDatasetView(excelInput(second))

    expect(firstResult.ok && secondResult.ok).toBe(true)
    if (!firstResult.ok || !secondResult.ok) return
    expect(firstResult.analysis.datasetId).toBe('excel-dataset-3-0')
    expect(secondResult.analysis.datasetId).toBe('excel-dataset-3-1')
    expect(firstResult.analysis.rowCount).toBe(3)
    expect(secondResult.analysis.rowCount).toBe(1)
    expect(firstResult.analysis.formula.flaggedCellCount).toBe(1)
    expect(secondResult.analysis.formula.flaggedCellCount).toBe(0)
  })

  test('consumes a CSV view through the same service with no Excel identity', () => {
    const csvView = view({
      id: 'csv-dataset-1',
      provenance: { workspace: 'csv', fileName: 'customers.csv', revision: 1 },
    })
    const input = sharedDatasetViewFromCsv(csvView)
    const result = analyzeDatasetView(input)
    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.analysis.workspace).toBe('csv')
    expect(result.analysis.workbookId).toBeNull()
    expect(result.analysis.worksheetId).toBeNull()
    expect(result.analysis.worksheetName).toBeNull()
    expect(result.analysis.formula.examples[0]?.rowSource).toBeNull()
    expect(result.analysis.emptyCellCount).toBe(5)
    expect(result.analysis.nonAsciiCellCount).toBe(1)
  })

  test('consumes an actual CSV import result through the same service', () => {
    const imported = importCsv(
      new TextEncoder().encode('Code,Amount,Note\n00123,10,café\n00007,20,\n,,'),
    )
    expect(imported.ok).toBe(true)
    if (!imported.ok) return

    const csvView: DatasetView = {
      id: 'csv-dataset-1',
      columns: columnDisplayNames(imported.dataset.columns),
      rows: imported.dataset.rows,
      kinds: imported.dataset.columns.map((column) => ({
        columnId: column.id,
        kind: 'text',
        source: 'user-declared',
        unparsedCount: 0,
        sampleUnparsed: [],
      })),
      rowCount: imported.dataset.rows.length,
      provenance: { workspace: 'csv', fileName: 'customers.csv', revision: 1 },
    }
    const input = sharedDatasetViewFromCsv(csvView)
    const analysis = analyzeDatasetView(input)
    const quality = assessDatasetViewQuality(input)

    expect(analysis.ok && quality.ok).toBe(true)
    if (!analysis.ok || !quality.ok) return
    expect(analysis.analysis.workspace).toBe('csv')
    expect(analysis.analysis.workbookId).toBeNull()
    expect(analysis.analysis.emptyCellCount).toBe(4)
    expect(analysis.analysis.nonAsciiCellCount).toBe(1)
    expect(analysis.analysis.formula.flaggedCellCount).toBe(0)
    expect(quality.quality.emptyRowCount).toBe(1)
    expect(
      quality.quality.issues.find((candidate) => candidate.code === 'empty-rows'),
    ).not.toHaveProperty('rowSources')
  })

  test('does not mutate the shared view', () => {
    const input = excelInput()
    const before = JSON.stringify(input.view)
    const result = analyzeDatasetView(input)
    expect(result.ok).toBe(true)
    expect(JSON.stringify(input.view)).toBe(before)
  })

  test('refuses invalid and oversized views before analysing them', () => {
    const invalid = excelInput()
    const result = analyzeDatasetView({
      ...invalid,
      view: { ...invalid.view, rows: [['not enough']], rowCount: 1 },
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors[0]?.code).toBe('invalid-shape')

    const oversized = excelInput(
      view({
        columns: Array.from({ length: MAX_SHARED_DATASET_COLUMNS + 1 }, (_, index) => `C${index}`),
        rows: [],
        kinds: [],
        rowCount: 0,
      }),
    )
    const oversizedResult = analyzeDatasetView(oversized)
    expect(oversizedResult.ok).toBe(false)
    if (!oversizedResult.ok) {
      expect(oversizedResult.errors[0]?.code).toBe('column-limit-exceeded')
    }

    const rowLimited = analyzeDatasetView(
      excelInput(view({ rowCount: MAX_RECORD_COUNT + 1, rows: [] })),
    )
    expect(rowLimited.ok).toBe(false)
    if (!rowLimited.ok) expect(rowLimited.errors[0]?.code).toBe('row-limit-exceeded')
  })
})
