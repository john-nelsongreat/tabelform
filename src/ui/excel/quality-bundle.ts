import type { ExcelValueSemantics } from '../../core/excel/extract'
import type { ExcelWorksheetDatasetProjection } from '../../core/excel/model'
import { sharedDatasetViewFromExcelProjection } from '../../core/shared/dataset-view'
import { measureDatasetQualityDimensions } from '../../core/shared/quality-metrics'
import { profileDatasetView } from '../../core/shared/profile'
import { detectDatasetQualityIssues } from '../../core/shared/quality-issues'
import { buildQualityRecommendations, type DismissedSuggestion } from '../../core/shared/recommendations'

export interface ExcelWorksheetQualityBundle {
  quality: NonNullable<ReturnType<typeof measureDatasetQualityDimensions> extends { ok: true; quality: infer T } ? T : never>
  profile: NonNullable<ReturnType<typeof profileDatasetView> extends { ok: true; profile: infer T } ? T : never>
  issues: NonNullable<ReturnType<typeof detectDatasetQualityIssues> extends { ok: true; report: infer T } ? T : never>
  recommendations: ReturnType<typeof buildQualityRecommendations>['recommendations']
}

/** Build the same quality report for one Excel worksheet, preserving its source lineage. */
export function buildExcelWorksheetQualityBundle(
  projection: ExcelWorksheetDatasetProjection,
  valueSemantics: ExcelValueSemantics,
  dismissed: readonly DismissedSuggestion[] = [],
): ExcelWorksheetQualityBundle | null {
  const shared = sharedDatasetViewFromExcelProjection(projection, valueSemantics)
  const quality = measureDatasetQualityDimensions(shared)
  const profile = profileDatasetView(shared)
  const issues = detectDatasetQualityIssues(shared)
  if (!quality.ok || !profile.ok || !issues.ok) return null
  const recommendations = buildQualityRecommendations(issues.report, projection.view.provenance.revision, dismissed)
  return {
    quality: quality.quality,
    profile: profile.profile,
    issues: issues.report,
    recommendations: recommendations.recommendations,
  }
}
