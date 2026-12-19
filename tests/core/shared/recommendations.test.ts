import { describe, expect, test } from 'vitest'
import {
  buildQualityRecommendations,
  approveQualityRecommendation,
  dismissQualityRecommendation,
  approvedRecommendationOperation,
  filterDismissedRecommendations,
} from '../../../src/core/shared/recommendations'
import { assessDatasetViewQuality } from '../../../src/core/shared/quality'
import { sharedDatasetViewFromCsv } from '../../../src/core/shared/dataset-view'
import type { ColumnKind, DatasetView } from '../../../src/core/types'

function kind(columnId: string): ColumnKind {
  return { columnId, kind: 'text', source: 'unspecified', unparsedCount: 0, sampleUnparsed: [] }
}
function dataset(revision = 1): DatasetView {
  const rows = [['A', '10'], ['B', '20'], ['A', '10'], ['', '']]
  return {
    id: 'recommendation-dataset',
    columns: ['Code', 'Amount'],
    rows,
    kinds: [kind('code'), kind('amount')],
    rowCount: rows.length,
    provenance: { workspace: 'csv', fileName: 'sample.csv', revision },
  }
}

describe('quality recommendation and preview pipeline', () => {
  test('previews duplicate removal without mutating data or exposing an unapproved operation', () => {
    const view = dataset()
    const before = JSON.stringify(view)
    const assessed = assessDatasetViewQuality(sharedDatasetViewFromCsv(view))
    if (!assessed.ok) throw new Error('Expected quality report')
    const pipeline = buildQualityRecommendations(view, assessed.quality)
    const duplicate = pipeline.recommendations.find((item) => item.issueCode === 'duplicate-rows')
    expect(duplicate).toMatchObject({
      status: 'pending',
      expectedAffectedRecords: 1,
      preview: { rowsBefore: 4, rowsAfter: 3, rowsAffected: 1, affectedRows: [{ rowIndex: 3, values: ['A', '10'] }] },
      operation: { type: 'removeDuplicates', keys: { kind: 'all' }, keep: 'first' },
    })
    if (!duplicate) throw new Error('Expected duplicate recommendation')
    expect(approvedRecommendationOperation(duplicate)).toBeNull()
    expect(JSON.stringify(view)).toBe(before)
  })

  test('requires an explicit approval transition before returning an operation', () => {
    const view = dataset()
    const assessed = assessDatasetViewQuality(sharedDatasetViewFromCsv(view))
    if (!assessed.ok) throw new Error('Expected quality report')
    const item = buildQualityRecommendations(view, assessed.quality).recommendations
      .find((candidate) => candidate.issueCode === 'duplicate-rows')
    if (!item) throw new Error('Expected duplicate recommendation')
    expect(approvedRecommendationOperation(approveQualityRecommendation(item))).toMatchObject({
      type: 'removeDuplicates',
    })
  })

  test('missing-value and type findings require manual choice rather than guessed operations', () => {
    const view = dataset()
    const assessed = assessDatasetViewQuality(sharedDatasetViewFromCsv(view))
    if (!assessed.ok) throw new Error('Expected quality report')
    const pipeline = buildQualityRecommendations(view, assessed.quality)
    const missing = pipeline.recommendations.find((item) => item.issueCode === 'empty-cells')
    expect(missing).toMatchObject({ operation: null, status: 'pending' })
  })

  test('dismissal persists for the same dataset revision but returns after data changes', () => {
    const first = dataset(1)
    const assessed = assessDatasetViewQuality(sharedDatasetViewFromCsv(first))
    if (!assessed.ok) throw new Error('Expected quality report')
    const pipeline = buildQualityRecommendations(first, assessed.quality)
    const item = pipeline.recommendations[0]
    if (!item) throw new Error('Expected recommendation')
    const dismissed = dismissQualityRecommendation(item)
    expect(dismissed.status).toBe('dismissed')
    expect(filterDismissedRecommendations(pipeline, new Set([dismissed.fingerprint])).recommendations)
      .toHaveLength(pipeline.recommendations.length - 1)

    const next = dataset(2)
    const nextReport = assessDatasetViewQuality(sharedDatasetViewFromCsv(next))
    if (!nextReport.ok) throw new Error('Expected next quality report')
    const nextPipeline = buildQualityRecommendations(next, nextReport.quality)
    expect(filterDismissedRecommendations(nextPipeline, new Set([dismissed.fingerprint])).recommendations)
      .toHaveLength(nextPipeline.recommendations.length)
  })

  test('rejects a quality report from another dataset snapshot', () => {
    const first = dataset()
    const assessed = assessDatasetViewQuality(sharedDatasetViewFromCsv(first))
    if (!assessed.ok) throw new Error('Expected quality report')
    expect(() => buildQualityRecommendations(dataset(2), assessed.quality)).toThrow(/does not describe/)
  })
})
