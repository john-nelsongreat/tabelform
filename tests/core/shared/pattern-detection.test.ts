import { describe, expect, test } from 'vitest'
import { detectDatasetViewPatterns, MAX_PATTERN_DETECTION_SAMPLE_ROWS } from '../../../src/core/shared/pattern-detection'
import { sharedDatasetViewFromCsv, sharedDatasetViewFromExcelProjection } from '../../../src/core/shared/dataset-view'
import type { ColumnKind, DatasetView } from '../../../src/core/types'

function kind(columnId: string): ColumnKind {
  return { columnId, kind: 'text', source: 'unspecified', unparsedCount: 0, sampleUnparsed: [] }
}
function dataset(columns: string[], rows: string[][], kinds = columns.map((_, i) => kind(`col-${i}`))): DatasetView {
  return {
    id: 'pattern-dataset', columns, rows, kinds, rowCount: rows.length,
    provenance: { workspace: 'csv', fileName: 'patterns.csv', revision: 1 },
  }
}
function candidate(result: ReturnType<typeof detectDatasetViewPatterns>, columnId: string) {
  if (!result.ok) throw new Error('Expected valid dataset')
  return result.detection.columns.find((column) => column.columnId === columnId)
}

describe('shared read-only pattern detection', () => {
  test('detects leading-zero identifiers before numeric candidates', () => {
    const input = sharedDatasetViewFromCsv(dataset(['Code'], [['00123'], ['00124'], ['00125'], ['00126'], ['00127']]))
    expect(candidate(detectDatasetViewPatterns(input), 'col-0')).toMatchObject({
      candidate: 'identifier', confidence: 1, ambiguous: false,
    })
  })

  test('detects ISO dates but marks slash dates as locale-ambiguous', () => {
    const iso = sharedDatasetViewFromCsv(dataset(['Date'], [
      ['2026-01-01'], ['2026-02-02'], ['2026-03-03'], ['2026-04-04'], ['2026-05-05'],
    ]))
    expect(candidate(detectDatasetViewPatterns(iso), 'col-0')).toMatchObject({ candidate: 'date', confidence: 1, ambiguous: false })
    const slash = sharedDatasetViewFromCsv(dataset(['Date'], [
      ['01/02/2026'], ['02/03/2026'], ['03/04/2026'], ['04/05/2026'], ['05/06/2026'],
    ]))
    expect(candidate(detectDatasetViewPatterns(slash), 'col-0')).toMatchObject({ candidate: 'date', ambiguous: true })
  })

  test('does not guess the meaning of locale-specific number separators', () => {
    const input = sharedDatasetViewFromCsv(dataset(['Amount'], [
      ['1,234'], ['2,345'], ['3,456'], ['4,567'], ['5,678'],
    ]))
    expect(candidate(detectDatasetViewPatterns(input), 'col-0')).toMatchObject({
      candidate: 'number', ambiguous: true,
    })
  })

  test('detects booleans, phone-like values and repeated categories', () => {
    const input = sharedDatasetViewFromCsv(dataset(
      ['Flag', 'Phone', 'Status'],
      [
        ['TRUE', '+234 803 000 0001', 'open'],
        ['FALSE', '+234 803 000 0002', 'closed'],
        ['TRUE', '+234 803 000 0003', 'open'],
        ['FALSE', '+234 803 000 0004', 'closed'],
        ['TRUE', '+234 803 000 0005', 'open'],
      ],
    ))
    const result = detectDatasetViewPatterns(input)
    expect(candidate(result, 'col-0')).toMatchObject({ candidate: 'boolean', confidence: 1 })
    expect(candidate(result, 'col-1')).toMatchObject({ candidate: 'phone-like', ambiguous: true })
    expect(candidate(result, 'col-2')).toMatchObject({ candidate: 'category' })
  })

  test('retains Excel source row references and does not mutate values', () => {
    const source = dataset(['Value'], [['10'], ['20'], ['30'], ['40'], ['50']])
    const input = sharedDatasetViewFromExcelProjection({
      view: { ...source, provenance: { ...source.provenance, workspace: 'excel', fileName: 'book.xlsx' } },
      workbookId: 'book-1', worksheetId: 'sheet-1', worksheetName: 'Sheet 1',
      columnOrigins: [{ sheetId: 'sheet-1', row: 1, column: 1 }],
      rowOrigins: source.rows.map((_, index) => ({ sheetId: 'sheet-1', row: index + 2 })),
      cellOrigins: source.rows.map((_, index) => [{ sheetId: 'sheet-1', row: index + 2, column: 1 }]),
    }, {
      numbers: 'source-lexeme', dates: 'iso-8601-utc', booleans: 'TRUE/FALSE',
      formulaValues: 'not-present', errorValues: 'blank', emptyCells: 'preserved',
      trailingEmptyCells: 'omitted-by-reader',
    })
    const before = JSON.stringify(input.view)
    const result = detectDatasetViewPatterns(input)
    expect(candidate(result, 'col-0')?.examples[0]).toMatchObject({ rowIndex: 1, sourceRow: 2 })
    expect(JSON.stringify(input.view)).toBe(before)
  })

  test('uses a deterministic bounded sample for large datasets', () => {
    const rows = Array.from({ length: MAX_PATTERN_DETECTION_SAMPLE_ROWS * 2 }, (_, index) => [String(index)])
    const input = sharedDatasetViewFromCsv(dataset(['Value'], rows))
    const first = detectDatasetViewPatterns(input)
    const second = detectDatasetViewPatterns(input)
    if (!first.ok || !second.ok) throw new Error('Expected valid dataset')
    expect(first.detection.sampledRowCount).toBe(MAX_PATTERN_DETECTION_SAMPLE_ROWS)
    expect(first.detection.columns).toEqual(second.detection.columns)
  })
})
