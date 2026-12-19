import type { Operation } from '../schemas/operations.ts'
import type { DatasetViewQualityIssue, DatasetViewQualityReport } from './quality.ts'
import type { DatasetView } from '../types.ts'

export interface RecommendationPreview {
  rowsBefore: number
  rowsAfter: number
  rowsAffected: number
  /** Up to 20 original rows that the proposed operation would remove. */
  affectedRows: readonly { rowIndex: number; values: readonly string[] }[]
  sampleTruncated: boolean
}

export interface QualityRecommendation {
  id: string
  fingerprint: string
  datasetId: string
  datasetRevision: number
  issueCode: DatasetViewQualityIssue['code']
  title: string
  issue: string
  proposedOperation: string
  operation: Operation | null
  expectedAffectedRecords: number
  risks: readonly string[]
  preview: RecommendationPreview
  status: 'pending' | 'approved' | 'dismissed'
}

export interface RecommendationPipelineResult {
  datasetId: string
  datasetRevision: number
  recommendations: readonly QualityRecommendation[]
}

const PREVIEW_LIMIT = 20

function stableFingerprint(
  dataset: DatasetView,
  issue: DatasetViewQualityIssue,
  discriminator: string,
): string {
  return [dataset.id, dataset.provenance.revision, issue.code, (issue.columnIds ?? []).join(','), discriminator].join('|')
}

function duplicatePreview(dataset: DatasetView): RecommendationPreview {
  const firstSeen = new Set<string>()
  const affectedRows: { rowIndex: number; values: readonly string[] }[] = []
  let rowsAffected = 0
  for (const [index, row] of dataset.rows.entries()) {
    const key = JSON.stringify(row)
    if (firstSeen.has(key)) {
      rowsAffected += 1
      if (affectedRows.length < PREVIEW_LIMIT) {
        affectedRows.push({ rowIndex: index + 1, values: [...row] })
      }
    } else {
      firstSeen.add(key)
    }
  }
  return {
    rowsBefore: dataset.rowCount,
    rowsAfter: dataset.rowCount - rowsAffected,
    rowsAffected,
    affectedRows,
    sampleTruncated: rowsAffected > affectedRows.length,
  }
}

function recommendation(
  dataset: DatasetView,
  issue: DatasetViewQualityIssue,
  discriminator: string,
  values: Omit<QualityRecommendation, 'id' | 'fingerprint' | 'datasetId' | 'datasetRevision' | 'issueCode' | 'status'>,
): QualityRecommendation {
  const fingerprint = stableFingerprint(dataset, issue, discriminator)
  return {
    id: fingerprint,
    fingerprint,
    datasetId: dataset.id,
    datasetRevision: dataset.provenance.revision,
    issueCode: issue.code,
    status: 'pending',
    ...values,
  }
}

/**
 * Turn findings into explainable proposals. This function only computes previews;
 * it never applies operations or mutates the input dataset.
 */
export function buildQualityRecommendations(
  dataset: DatasetView,
  quality: DatasetViewQualityReport,
): RecommendationPipelineResult {
  if (dataset.id !== quality.datasetId || dataset.rowCount !== quality.rowCount ||
      dataset.columns.length !== quality.columnCount ||
      dataset.provenance.workspace !== quality.workspace) {
    throw new Error('The quality report does not describe the supplied dataset revision.')
  }

  const recommendations: QualityRecommendation[] = []
  for (const issue of quality.issues) {
    if (issue.code === 'duplicate-rows') {
      const preview = duplicatePreview(dataset)
      if (preview.rowsAffected === 0) continue
      const operation: Operation = {
        type: 'removeDuplicates',
        keys: { kind: 'all' },
        keep: 'first',
        caseSensitive: true,
        compareAfterTrim: false,
      }
      recommendations.push(recommendation(dataset, issue, 'all-columns-keep-first', {
        title: 'Remove exact duplicate records',
        issue: issue.message,
        proposedOperation: 'Remove repeated rows using all columns as exact, case-sensitive keys; keep the first occurrence.',
        operation,
        expectedAffectedRecords: preview.rowsAffected,
        risks: [
          'Rows that match across every column will be removed, even if they represent legitimate repeated events.',
          'Blank rows are also compared by the underlying operation and repeated blank rows may be removed.',
          'No cell values are rewritten; only rows are removed from the working result.',
        ],
        preview,
      }))
    } else if (issue.code === 'empty-cells') {
      const preview: RecommendationPreview = {
        rowsBefore: dataset.rowCount,
        rowsAfter: dataset.rowCount,
        rowsAffected: issue.count,
        affectedRows: [],
        sampleTruncated: true,
      }
      recommendations.push(recommendation(dataset, issue, 'review-missing-values', {
        title: 'Review missing values',
        issue: issue.message,
        proposedOperation: 'Choose explicitly whether to fill selected missing cells or drop rows; no default action is selected.',
        operation: null,
        expectedAffectedRecords: issue.count,
        risks: [
          'Filling can invent information if the replacement value is not justified.',
          'Dropping rows can remove otherwise useful records.',
          'Whitespace-only cells are not considered missing by the existing exact-empty policy.',
        ],
        preview,
      }))
    } else if (issue.code === 'unparsed-values' || issue.code === 'inconsistent-format' ||
               issue.code === 'suspicious-type-mixture') {
      recommendations.push(recommendation(dataset, issue, 'manual-value-review', {
        title: 'Review inconsistent values',
        issue: issue.message,
        proposedOperation: 'Inspect the listed values and choose a type or format explicitly; automatic conversion is not proposed.',
        operation: null,
        expectedAffectedRecords: issue.count,
        risks: [
          'Locale ambiguity, identifiers and leading zeros can make automatic conversion destructive.',
          'The detector does not know the business meaning or authoritative source format.',
        ],
        preview: {
          rowsBefore: dataset.rowCount,
          rowsAfter: dataset.rowCount,
          rowsAffected: issue.count,
          affectedRows: [],
          sampleTruncated: true,
        },
      }))
    }
  }
  return {
    datasetId: dataset.id,
    datasetRevision: dataset.provenance.revision,
    recommendations,
  }
}

export function approveQualityRecommendation(
  recommendationValue: QualityRecommendation,
): QualityRecommendation {
  if (recommendationValue.status === 'dismissed') return recommendationValue
  return { ...recommendationValue, status: 'approved' }
}

export function dismissQualityRecommendation(
  recommendationValue: QualityRecommendation,
): QualityRecommendation {
  return { ...recommendationValue, status: 'dismissed' }
}

/** An executable operation is exposed only after an explicit approval transition. */
export function approvedRecommendationOperation(
  recommendationValue: QualityRecommendation,
): Operation | null {
  return recommendationValue.status === 'approved' ? recommendationValue.operation : null
}

/** Dismissals are scoped to dataset revision and issue fingerprint. */
export function filterDismissedRecommendations(
  pipeline: RecommendationPipelineResult,
  dismissedFingerprints: ReadonlySet<string>,
): RecommendationPipelineResult {
  return {
    ...pipeline,
    recommendations: pipeline.recommendations.filter(
      (item) => !dismissedFingerprints.has(item.fingerprint),
    ),
  }
}
