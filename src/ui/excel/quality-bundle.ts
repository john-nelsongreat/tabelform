import type { ExcelValueSemantics } from '../../core/excel/extract'
import type { ExcelWorksheetDatasetProjection } from '../../core/excel/model'
import { sharedDatasetViewFromExcelProjection } from '../../core/shared/dataset-view'
import { measureDatasetQualityDimensions, type DatasetQualityDimensions } from '../../core/shared/quality-metrics'
import { profileDatasetView, type DatasetViewProfile } from '../../core/shared/profile'
import { detectDatasetQualityIssues, type DatasetQualityIssueReport } from '../../core/shared/quality-issues'
import { buildQualityRecommendations, type DismissedSuggestion, type QualityRecommendation } from '../../core/shared/recommendations'

export interface ExcelWorksheetQualityBundle {
  quality: DatasetQualityDimensions
  profile: DatasetViewProfile
  issues: DatasetQualityIssueReport
  recommendations: readonly QualityRecommendation[]
}

/** Build the same quality report for one Excel worksheet, preserving its source lineage. */
export function buildExcelWorksheetQualityBundle(
  projection: ExcelWorksheetDatasetProjection,
  valueSemantics: ExcelValueSemantics,
  datasetRevision: number = projection.view.provenance.revision,
  dismissed: readonly DismissedSuggestion[] = [],
): ExcelWorksheetQualityBundle | null {
  const shared = sharedDatasetViewFromExcelProjection(projection, valueSemantics)
  const quality = measureDatasetQualityDimensions(shared)
  const profile = profileDatasetView(shared)
  const issues = detectDatasetQualityIssues(shared)
  if (!quality.ok || !profile.ok || !issues.ok) return null
  const recommendations = buildQualityRecommendations(issues.report, datasetRevision, dismissed)
  return {
    quality: quality.quality,
    profile: profile.profile,
    issues: issues.report,
    recommendations: recommendations.recommendations,
  }
}
