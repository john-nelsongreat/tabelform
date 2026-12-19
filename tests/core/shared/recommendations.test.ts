import { describe, expect, test } from 'vitest'
import { buildQualityRecommendations } from '../../../src/core/shared/recommendations'
import type { DatasetQualityIssueReport, QualityIssue } from '../../../src/core/shared/quality-issues'

const issue = (rule: QualityIssue['rule'], rowIndex: number, columnName: string | null): QualityIssue => ({
  id: `${rule}:${rowIndex}`, rule, severity: 'warning', message: 'Finding',
  explanation: 'Rule explanation', sampled: false,
  references: [{ rowIndex, sourceRow: null, columnIndex: columnName ? 1 : null, columnId: columnName ? 'c1' : null, columnName }],
})
const report = (issues: QualityIssue[]): DatasetQualityIssueReport => ({
  datasetId: 'dataset-1', workspace: 'csv', workbookId: null, worksheetId: null, worksheetName: null,
  rowCount: 10, columnCount: 2, sampledRules: [], issues, truncated: false,
})

describe('quality recommendation and preview pipeline', () => {
  test('creates previews with affected rows, risks and explicit approval requirement', () => {
    const result = buildQualityRecommendations(report([issue('duplicate-record', 2, null), issue('duplicate-record', 5, null)]), 3)
    expect(result.recommendations).toHaveLength(1)
    expect(result.recommendations[0]).toMatchObject({
      operation: 'remove-duplicate-records', expectedAffectedRecords: 2, approvalRequired: true, status: 'awaiting-approval',
      preview: { before: { rowCount: 10, issueCount: 2 }, after: { expectedRowCount: 8, expectedIssueCount: 0 } },
    })
    expect(result.recommendations[0]?.risks.length).toBeGreaterThan(0)
  })

  test('counts only repeated records as affected, not the retained original', () => {
    const duplicate: QualityIssue = {
      id: 'duplicate-record:1:4',
      rule: 'duplicate-record',
      severity: 'warning',
      message: 'Repeated record',
      explanation: 'The full row exactly matches an earlier record.',
      sampled: false,
      references: [
        { rowIndex: 2, sourceRow: null, columnIndex: null, columnId: null, columnName: null },
        { rowIndex: 5, sourceRow: null, columnIndex: null, columnId: null, columnName: null },
      ],
    }
    const result = buildQualityRecommendations(report([duplicate]), 3)
    expect(result.recommendations[0]).toMatchObject({
      expectedAffectedRecords: 1,
      preview: { affectedRows: [2, 5], after: { expectedRowCount: 9 } },
    })
  })

  test('missing values are review-only and never invent a replacement', () => {
    const result = buildQualityRecommendations(report([issue('missing-value', 4, 'Amount')]), 1)
    expect(result.recommendations[0]).toMatchObject({ operation: 'review-missing-values', approvalRequired: true })
    expect(result.recommendations[0]?.preview.after.expectedRowCount).toBeNull()
    expect(result.recommendations[0]?.risks.join(' ')).toContain('No replacement value is inferred')
  })

  test('dismissal is respected for the same dataset revision only', () => {
    const current = buildQualityRecommendations(report([issue('missing-value', 4, 'Amount')]), 5)
    const id = current.recommendations[0]!.id
    expect(buildQualityRecommendations(report([issue('missing-value', 4, 'Amount')]), 5, [{ id, datasetRevision: 5 }]).recommendations).toHaveLength(0)
    expect(buildQualityRecommendations(report([issue('missing-value', 4, 'Amount')]), 6, [{ id, datasetRevision: 5 }]).recommendations).toHaveLength(1)
  })

  test('does not create recommendations for informational rules without an approved operation', () => {
    const result = buildQualityRecommendations(report([issue('structural-anomaly', 1, null)]), 1)
    expect(result.recommendations).toHaveLength(0)
  })

  test('does not mutate issue report', () => {
    const source = report([issue('invalid-declared-value', 3, 'Amount')])
    const before = JSON.stringify(source)
    buildQualityRecommendations(source, 2)
    expect(JSON.stringify(source)).toBe(before)
  })
})
