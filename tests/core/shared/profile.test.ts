import { describe, expect, test } from 'vitest'
import { MAX_PROFILE_SAMPLE_ROWS, profileDatasetView } from '../../../src/core/shared/profile'
import {
  sharedDatasetViewFromCsv, sharedDatasetViewFromExcelProjection,
  type DatasetViewLineage, type SharedDatasetView,
} from '../../../src/core/shared/dataset-view'
import type { ColumnKind, DatasetView } from '../../../src/core/types'

function kind(columnId: string, overrides: Partial<ColumnKind> = {}): ColumnKind {
  return { columnId, kind: 'text', source: 'unspecified', unparsedCount: 0, sampleUnparsed: [], ...overrides }
}
function view(rows: readonly (readonly string[])[], columns: readonly string[] = ['Value'], overrides: Partial<DatasetView> = {}): DatasetView {
  return {
    id: 'profile-dataset', columns, rows, kinds: columns.map((_, index) => kind(`col${index + 1}`)),
    rowCount: rows.length, provenance: { workspace: 'csv', fileName: 'sample.csv', revision: 1 }, ...overrides,
  }
}
function excelInput(source: DatasetView): SharedDatasetView {
  const worksheetId = 'sheet-1'
  const lineage: DatasetViewLineage = {
    workbookId: 'book-1', worksheetId, worksheetName: 'Data',
    columnOrigins: source.columns.map((_, index) => ({ sheetId: worksheetId, row: 1, column: index + 1 })),
    rowOrigins: source.rows.map((_, index) => ({ sheetId: worksheetId, row: index + 2 })),
    cellOrigins: source.rows.map((row, rowIndex) => row.map((_, columnIndex) => ({
      sheetId: worksheetId, row: rowIndex + 2, column: columnIndex + 1,
    }))),
  }
  return sharedDatasetViewFromExcelProjection({ view: source, ...lineage }, {
    numbers: 'source-lexeme', dates: 'iso-8601-utc', booleans: 'TRUE/FALSE',
    formulaValues: 'not-present', errorValues: 'blank', emptyCells: 'preserved',
    trailingEmptyCells: 'omitted-by-reader',
  })
}

describe('shared DatasetView column profiling', () => {
  test('profiles numeric values with exact counts and deterministic statistics', () => {
    const result = profileDatasetView(sharedDatasetViewFromCsv(view([['2'], [''], ['4'], ['6']])))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.profile.columns[0]).toMatchObject({
      inferredKind: 'numeric', inferenceConfidence: 1, rowCount: 4, nonEmptyCount: 3,
      emptyCount: 1, distinctValueCount: 3, distinctCountIsExact: true, sampledRowCount: 3,
      statistics: { kind: 'numeric', min: 2, max: 6, mean: 4 },
    })
  })

  test('profiles ISO dates, booleans and leading-zero identifiers without coercion', () => {
    const source = view([['2026-01-01', 'true', '00123'], ['2026-02-01', 'FALSE', '00456']], ['Date', 'Enabled', 'Code'])
    const result = profileDatasetView(sharedDatasetViewFromCsv(source))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.profile.columns.map((column) => column.inferredKind)).toEqual(['date', 'boolean', 'identifier'])
    expect(source.rows).toEqual([['2026-01-01', 'true', '00123'], ['2026-02-01', 'FALSE', '00456']])
  })

  test('uses the same profile contract for Excel and retains worksheet identity', () => {
    const source = view([['A'], ['B'], ['A'], ['A'], ['B']], ['Category'], {
      provenance: { workspace: 'excel', fileName: 'book.xlsx', revision: 2 },
    })
    const result = profileDatasetView(excelInput(source))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.profile).toMatchObject({ workspace: 'excel', workbookId: 'book-1', worksheetId: 'sheet-1', worksheetName: 'Data' })
    expect(result.profile.columns[0]?.inferredKind).toBe('categorical')
  })

  test('reports empty and mixed values without inventing a stronger type', () => {
    const result = profileDatasetView(sharedDatasetViewFromCsv(view([[''], ['not-a-number'], ['12x'], ['']], ['Mixed'])))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.profile.columns[0]).toMatchObject({
      emptyCount: 2, nonEmptyCount: 2, inferredKind: 'text',
      statistics: { kind: 'text', minLength: 3, maxLength: 12 },
    })
  })

  test('uses a deterministic bounded sample for large high-cardinality columns', () => {
    const rows = Array.from({ length: MAX_PROFILE_SAMPLE_ROWS * 2 }, (_, index) => [
      `id-${String(index).padStart(5, '0')}`,
    ])
    const input = sharedDatasetViewFromCsv(view(rows, ['Identifier']))
    const first = profileDatasetView(input)
    const second = profileDatasetView(input)
    expect(first.ok && second.ok).toBe(true)
    if (!first.ok || !second.ok) return
    const profile = first.profile.columns[0]
    expect(profile?.sampledRowCount).toBe(MAX_PROFILE_SAMPLE_ROWS)
    expect(profile?.distinctCountIsExact).toBe(false)
    expect(profile?.distinctValueCount).toBe(MAX_PROFILE_SAMPLE_ROWS)
    expect(profile?.inferredKind).toBe('identifier')
    expect(second.profile.columns).toEqual(first.profile.columns)
  })

  test('rejects invalid shared views before scanning', () => {
    const valid = sharedDatasetViewFromCsv(view([['1']]))
    const result = profileDatasetView({ ...valid, view: { ...valid.view, rows: [['1', '2']], rowCount: 1 } })
    expect(result.ok).toBe(false)
  })
})
