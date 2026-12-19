import type { DatasetQualityIssueReport, QualityIssue, QualityIssueRule } from './quality-issues.ts'

export type SuggestedOperation =
  | 'remove-duplicate-records'
  | 'review-missing-values'
  | 'review-invalid-values'
  | 'review-mixed-patterns'
  | 'review-format-variation'
  | 'review-empty-records'

export interface DismissedSuggestion {
  id: string
  datasetRevision: number
}

export interface RecommendationPreview {
  affectedRows: readonly number[]
  affectedColumns: readonly string[]
  before: { rowCount: number; issueCount: number }
  after: { expectedRowCount: number | null; expectedIssueCount: number | null }
  sampleReferences: QualityIssue['references']
  explanation: string
}

export interface QualityRecommendation {
  id: string
  datasetId: string
  datasetRevision: number
  rule: QualityIssueRule
  operation: SuggestedOperation
  title: string
  issue: string
  expectedAffectedRecords: number
  risks: readonly string[]
  preview: RecommendationPreview
  status: 'awaiting-approval'
  approvalRequired: true
}

export interface RecommendationPipelineResult {
  datasetId: string
  datasetRevision: number
  recommendations: readonly QualityRecommendation[]
  dismissedCount: number
}

const OPERATION_BY_RULE: Partial<Record<QualityIssueRule, SuggestedOperation>> = {
  'duplicate-record': 'remove-duplicate-records',
  'missing-value': 'review-missing-values',
  'invalid-declared-value': 'review-invalid-values',
  'suspicious-type-mixture': 'review-mixed-patterns',
  'inconsistent-format': 'review-format-variation',
  'empty-record': 'review-empty-records',
}

function stableId(datasetId: string, revision: number, rule: QualityIssueRule, references: QualityIssue['references']): string {
  const key = references.map((item) => `${item.rowIndex}:${item.columnId ?? '*'}`).sort().join(',')
  return `${datasetId}:r${revision}:${rule}:${key}`
}

function groupIssues(issues: readonly QualityIssue[]): Map<QualityIssueRule, QualityIssue[]> {
  const grouped = new Map<QualityIssueRule, QualityIssue[]>()
  for (const issue of issues) {
    const list = grouped.get(issue.rule) ?? []
    list.push(issue)
    grouped.set(issue.rule, list)
  }
  return grouped
}

/**
 * Converts findings into reviewable previews only. This service has no mutation
 * or apply capability; consumers must require a separate explicit approval.
 */
export function buildQualityRecommendations(
  report: DatasetQualityIssueReport,
  datasetRevision: number,
  dismissed: readonly DismissedSuggestion[] = [],
): RecommendationPipelineResult {
  const dismissedIds = new Set(dismissed.filter((item) => item.datasetRevision === datasetRevision).map((item) => item.id))
  const grouped = groupIssues(report.issues)
  const recommendations: QualityRecommendation[] = []
  for (const [rule, issues] of grouped) {
    const operation = OPERATION_BY_RULE[rule]
    if (!operation || issues.length === 0) continue
    const references = issues.flatMap((issue) => issue.references)
    const affectedRows = [...new Set(references.map((item) => item.rowIndex))].sort((a, b) => a - b)
    const affectedColumns = [...new Set(references.map((item) => item.columnName).filter((name): name is string => name !== null))].sort()
    const id = stableId(report.datasetId, datasetRevision, rule, references)
    if (dismissedIds.has(id)) continue

    const duplicateRemoval = rule === 'duplicate-record'
    const expectedRowCount = duplicateRemoval ? Math.max(0, report.rowCount - issues.length) : null
    const title = duplicateRemoval ? 'Review duplicate records' :
      rule === 'missing-value' ? 'Review missing values' :
      rule === 'invalid-declared-value' ? 'Review values that do not match the declared type' :
      rule === 'suspicious-type-mixture' ? 'Review mixed value patterns' :
      rule === 'inconsistent-format' ? 'Review inconsistent formats' : 'Review empty records'

    const risks = duplicateRemoval
      ? ['Distinct records may be legitimate repeated transactions; inspect the preview before approval.', 'Only exact full-row duplicates are included by this finding.']
      : rule === 'missing-value'
        ? ['No replacement value is inferred. Filling blanks requires a user-selected value or rule.', 'Blank and whitespace-only values are treated differently.']
        : rule === 'invalid-declared-value'
          ? ['Declared kinds may be outdated or too strict; preserve original strings until reviewed.']
          : ['Pattern signals can be intentional; no automatic transformation is proposed.']

    recommendations.push({
      id, datasetId: report.datasetId, datasetRevision, rule, operation, title,
      issue: issues[0]?.explanation ?? 'A data-quality rule produced findings.',
      expectedAffectedRecords: duplicateRemoval ? issues.length : affectedRows.length,
      risks,
      preview: {
        affectedRows, affectedColumns,
        before: { rowCount: report.rowCount, issueCount: issues.length },
        after: { expectedRowCount, expectedIssueCount: duplicateRemoval ? 0 : null },
        sampleReferences: references.slice(0, 20),
        explanation: duplicateRemoval
          ? 'The preview estimates the number of rows after removing one copy of each detected exact duplicate. No rows have been removed.'
          : 'This is a review-only preview. No values or rows are changed; the after-state requires an explicit user decision.',
      },
      status: 'awaiting-approval',
      approvalRequired: true,
    })
  }

  recommendations.sort((a, b) => a.rule.localeCompare(b.rule) || a.id.localeCompare(b.id))
  return {
    datasetId: report.datasetId,
    datasetRevision,
    recommendations,
    dismissedCount: dismissed.filter((item) => item.datasetRevision === datasetRevision).length,
  }
}
