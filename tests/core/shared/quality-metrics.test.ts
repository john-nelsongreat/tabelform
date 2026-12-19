import { describe, expect, test } from 'vitest'
import { measureDatasetQualityDimensions, MAX_QUALITY_UNIQUENESS_SAMPLE_ROWS } from '../../../src/core/shared/quality-metrics'
import { sharedDatasetViewFromCsv } from '../../../src/core/shared/dataset-view'
import type { ColumnKind, DatasetView } from '../../../src/core/types'

function kind(columnId: string, overrides: Partial<ColumnKind> = {}): ColumnKind {
  return { columnId, kind: 'text', source: 'unspecified', unparsedCount: 0, sampleUnparsed: [], ...overrides }
}
function view(rows: readonly (readonly string[])[], columns: readonly string[], kinds: readonly ColumnKind[]): DatasetView {
  return { id: 'quality-metrics-dataset', columns, rows, kinds, rowCount: rows.length,
    provenance: { workspace: 'csv', fileName: 'sample.csv', revision: 1 } }
}
function dimension(result: ReturnType<typeof measureDatasetQualityDimensions>, id: string) {
  if (!result.ok) throw new Error('Expected valid dataset view')
  return result.quality.dimensions.find((item) => item.id === id)
}

describe('shared measurable quality dimensions', () => {
  test('calculates five independent dimensions with transparent denominators', () => {
    const source = view(
      [['a', '1'], ['b', '2'], ['a', '1'], ['', '']],
      ['Name', 'Amount'],
      [kind('name'), kind('amount', { kind: 'numeric', source: 'user-declared', unparsedCount: 1 })],
    )
    const result = measureDatasetQualityDimensions(sharedDatasetViewFromCsv(source))
    expect(result.ok).toBe(true)
    expect(dimension(result, 'completeness')).toMatchObject({ score: 75, numerator: 6, denominator: 8, sampled: false })
    expect(dimension(result, 'uniqueness')).toMatchObject({ score: 66.7, numerator: 2, denominator: 3, sampled: false })
    expect(dimension(result, 'validity')).toMatchObject({ score: 66.7, numerator: 2, denominator: 3, sampled: false })
    expect(dimension(result, 'consistency')).toMatchObject({ score: 50, numerator: 1, denominator: 2 })
    expect(dimension(result, 'structural-integrity')).toMatchObject({ score: 100, numerator: 4, denominator: 4 })
  })

  test('marks validity unknown when no columns have declared kinds', () => {
    const input = sharedDatasetViewFromCsv(view([['a'], ['b']], ['Value'], [kind('value')]))
    expect(dimension(measureDatasetQualityDimensions(input), 'validity')).toMatchObject({ score: null, numerator: 0, denominator: 0 })
  })

  test('uses bounded deterministic sampling for whole-row uniqueness', () => {
    const rows = Array.from({ length: MAX_QUALITY_UNIQUENESS_SAMPLE_ROWS * 2 }, (_, index) => [`row-${index}`])
    const input = sharedDatasetViewFromCsv(view(rows, ['Value'], [kind('value')]))
    const first = dimension(measureDatasetQualityDimensions(input), 'uniqueness')
    const second = dimension(measureDatasetQualityDimensions(input), 'uniqueness')
    expect(first).toMatchObject({ score: 100, sampled: true, sampleSize: MAX_QUALITY_UNIQUENESS_SAMPLE_ROWS })
    expect(second).toEqual(first)
  })

  test('returns unknown for empty denominators and does not mutate source values', () => {
    const input = sharedDatasetViewFromCsv(view([], ['Value'], [kind('value')]))
    const before = JSON.stringify(input)
    const result = measureDatasetQualityDimensions(input)
    expect(dimension(result, 'completeness')?.score).toBeNull()
    expect(dimension(result, 'uniqueness')?.score).toBeNull()
    expect(dimension(result, 'structural-integrity')?.score).toBeNull()
    expect(JSON.stringify(input)).toBe(before)
  })

  test('rejects malformed views before metric calculation', () => {
    const input = sharedDatasetViewFromCsv(view([['a']], ['Value'], [kind('value')]))
    const result = measureDatasetQualityDimensions({ ...input, view: { ...input.view, rows: [['a', 'extra']] } })
    expect(result.ok).toBe(false)
  })
})
