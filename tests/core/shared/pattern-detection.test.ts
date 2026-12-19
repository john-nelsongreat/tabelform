import { describe, expect, test } from 'vitest'
import { detectDatasetPatterns } from '../../../src/core/shared/pattern-detection'
import { sharedDatasetViewFromCsv } from '../../../src/core/shared/dataset-view'
import type { ColumnKind, DatasetView } from '../../../src/core/types'

const kind = (columnId: string): ColumnKind => ({ columnId, kind: 'text', source: 'unspecified', unparsedCount: 0, sampleUnparsed: [] })
function input(values: string[]): ReturnType<typeof sharedDatasetViewFromCsv> {
  const view: DatasetView = { id: 'patterns', columns: ['Value'], rows: values.map((value) => [value]), kinds: [kind('value')], rowCount: values.length, provenance: { workspace: 'csv', fileName: 'patterns.csv', revision: 1 } }
  return sharedDatasetViewFromCsv(view)
}
function candidates(values: string[], options: Parameters<typeof detectDatasetPatterns>[1] = {}) {
  const result = detectDatasetPatterns(input(values), options)
  if (!result.ok) throw new Error('Expected valid dataset')
  return result.detection.columns[0]!
}

describe('smart non-mutating type and pattern detection', () => {
  test('detects leading-zero identifiers without treating them as numbers', () => {
    expect(candidates(['00123', '00456', '00789']).candidates[0]?.kind).toBe('identifier')
  })
  test('detects phone-like values without claiming validity', () => {
    expect(candidates(['+234 801 234 5678', '+234 802 345 6789']).candidates.some((item) => item.kind === 'phone-like')).toBe(true)
  })
  test('reports ambiguous date order and resolves only with explicit locale', () => {
    expect(candidates(['03/04/2025', '05/06/2025']).localeAmbiguity).toContain('date-order')
    expect(candidates(['03/04/2025'], { dateOrder: 'dmy' }).localeAmbiguity).not.toContain('date-order')
  })
  test('reports mixed decimal conventions rather than coercing them', () => {
    expect(candidates(['1,25', '2.50', '3,75', '4.50']).localeAmbiguity).toContain('decimal-separator')
  })
  test('detects numeric and ISO dates with examples', () => {
    expect(candidates(['12.5', '14.5']).candidates.some((item) => item.kind === 'numeric')).toBe(true)
    expect(candidates(['2025-01-02', '2025-03-04']).candidates.some((item) => item.kind === 'date')).toBe(true)
  })
  test('is bounded and never changes source strings', () => {
    const source = input(['001', '002', '003'])
    const before = JSON.stringify(source)
    const result = detectDatasetPatterns(source, { sampleLimit: 100 })
    expect(result.ok).toBe(true)
    expect(JSON.stringify(source)).toBe(before)
  })
  test('returns a review signal for mixed values', () => {
    expect(candidates(['10', '11', 'pending', 'unknown']).candidates.some((item) => item.kind === 'mixed')).toBe(true)
  })
})
