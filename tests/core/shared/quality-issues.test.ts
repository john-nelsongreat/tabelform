import { describe, expect, test } from 'vitest'
import { detectDatasetQualityIssues } from '../../../src/core/shared/quality-issues'
import { sharedDatasetViewFromCsv } from '../../../src/core/shared/dataset-view'
import type { ColumnKind, DatasetView } from '../../../src/core/types'

const kind = (columnId: string, overrides: Partial<ColumnKind> = {}): ColumnKind =>
  ({ columnId, kind: 'text', source: 'unspecified', unparsedCount: 0, sampleUnparsed: [], ...overrides })
const makeView = (rows: readonly (readonly string[])[], columns: readonly string[], kinds: readonly ColumnKind[]): DatasetView =>
  ({ id: 'issues-fixture', columns, rows, kinds, rowCount: rows.length,
    provenance: { workspace: 'csv', fileName: 'fixture.csv', revision: 1 } })

describe('shared data-quality issue detection', () => {
  test('finds missing cells and fully empty records with row/column references', () => {
    const input = sharedDatasetViewFromCsv(makeView([['a', ''], ['', '']], ['Name', 'Amount'], [kind('name'), kind('amount')]))
    const result = detectDatasetQualityIssues(input)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.report.issues.filter((item) => item.rule === 'missing-value')).toHaveLength(3)
    expect(result.report.issues.find((item) => item.rule === 'missing-value')?.references[0]).toMatchObject({ rowIndex: 1, columnIndex: 2, columnName: 'Amount' })
    expect(result.report.issues.filter((item) => item.rule === 'empty-record')).toHaveLength(1)
  })

  test('finds exact duplicate records and explicit duplicate keys, not guessed keys', () => {
    const input = sharedDatasetViewFromCsv(makeView([['a', '1'], ['b', '2'], ['a', '1']], ['Name', 'ID'], [kind('name'), kind('id')]))
    const withoutKey = detectDatasetQualityIssues(input)
    expect(withoutKey.ok && withoutKey.report.issues.some((item) => item.rule === 'duplicate-key')).toBe(false)
    const withKey = detectDatasetQualityIssues(input, { keyColumnIds: ['id'] })
    expect(withKey.ok && withKey.report.issues.some((item) => item.rule === 'duplicate-key')).toBe(true)
    expect(withKey.ok && withKey.report.issues.some((item) => item.rule === 'duplicate-record')).toBe(true)
  })

  test('reports declared-kind invalid values without modifying source strings', () => {
    const view = makeView([['12'], ['not-a-number']], ['Amount'], [
      kind('amount', { kind: 'numeric', source: 'user-declared', unparsedCount: 1, sampleUnparsed: [{ rowSource: 2, value: 'not-a-number' }] }),
    ])
    const input = sharedDatasetViewFromCsv(view)
    const before = JSON.stringify(input)
    const result = detectDatasetQualityIssues(input)
    expect(result.ok && result.report.issues.some((item) => item.rule === 'invalid-declared-value')).toBe(true)
    expect(JSON.stringify(input)).toBe(before)
  })

  test('keeps conservative type/format findings as review signals', () => {
    const rows = [['12'], ['13'], ['2024-01-01'], ['N/A'], ['14']]
    const result = detectDatasetQualityIssues(sharedDatasetViewFromCsv(makeView(rows, ['Value'], [kind('value')])))
    expect(result.ok && result.report.issues.some((item) => item.rule === 'suspicious-type-mixture')).toBe(true)
  })

  test('bounds duplicate scanning and marks sampled rules', () => {
    const rows = Array.from({ length: 50_002 }, (_, index) => [`row-${index}`])
    rows[50_001] = ['row-0']
    const result = detectDatasetQualityIssues(sharedDatasetViewFromCsv(makeView(rows, ['Value'], [kind('value')])))
    expect(result.ok && result.report.sampledRules).toContain('duplicate-record')
  })

  test('caps returned findings and marks truncation', () => {
    const rows = Array.from({ length: 20 }, () => [''])
    const result = detectDatasetQualityIssues(sharedDatasetViewFromCsv(makeView(rows, ['Value'], [kind('value')])), { maxIssues: 3 })
    expect(result.ok && result.report.issues).toHaveLength(3)
    expect(result.ok && result.report.truncated).toBe(true)
  })

  test('rejects unknown explicit key columns', () => {
    const input = sharedDatasetViewFromCsv(makeView([['a']], ['Name'], [kind('name')]))
    const result = detectDatasetQualityIssues(input, { keyColumnIds: ['missing'] })
    expect(result.ok).toBe(false)
  })
})
