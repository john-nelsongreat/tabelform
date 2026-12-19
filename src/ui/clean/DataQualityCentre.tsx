import { useMemo, useState } from 'react'

import type { DatasetQualityDimensions } from '../../core/shared/quality-metrics'
import type { DatasetViewProfile } from '../../core/shared/profile'
import type { DatasetQualityIssueReport, QualityIssue, QualityIssueRule } from '../../core/shared/quality-issues'
import type { DismissedSuggestion, QualityRecommendation } from '../../core/shared/recommendations'

type IssueFilter = 'all' | 'warning' | 'error' | 'info'

interface DataQualityCentreProps {
  quality: DatasetQualityDimensions
  profile: DatasetViewProfile
  issues: DatasetQualityIssueReport
  recommendations: readonly QualityRecommendation[]
  onNavigateToReference?: (rowIndex: number, columnId: string | null) => void
}

const RULE_LABELS: Record<QualityIssueRule, string> = {
  'missing-value': 'Missing value',
  'duplicate-record': 'Duplicate record',
  'duplicate-key': 'Duplicate key',
  'invalid-declared-value': 'Invalid declared value',
  'suspicious-type-mixture': 'Mixed type patterns',
  'inconsistent-format': 'Inconsistent format',
  'empty-record': 'Empty record',
  'structural-anomaly': 'Structural anomaly',
}

function scoreLabel(score: number | null): string {
  return score === null ? 'Unknown' : `${score.toFixed(1)}%`
}

function referenceLabel(issue: QualityIssue): string {
  return issue.references.map((reference) => {
    const location = reference.sourceRow === null
      ? `row ${reference.rowIndex}`
      : `row ${reference.rowIndex} (source row ${reference.sourceRow})`
    return reference.columnName === null ? location : `${location}, ${reference.columnName}`
  }).join('; ')
}

export function DataQualityCentre({ quality, profile, issues, recommendations, onNavigateToReference }: DataQualityCentreProps) {
  const [filter, setFilter] = useState<IssueFilter>('all')
  const [selectedIssueId, setSelectedIssueId] = useState<string | null>(null)
  const [dismissed, setDismissed] = useState<DismissedSuggestion[]>([])
  const visibleRecommendations = useMemo(
    () => recommendations.filter((item) => !dismissed.some(
      (entry) => entry.id === item.id && entry.datasetRevision === item.datasetRevision,
    )),
    [dismissed, recommendations],
  )
  const filteredIssues = useMemo(
    () => issues.issues.filter((issue) => filter === 'all' || issue.severity === filter),
    [filter, issues.issues],
  )
  const selectedIssue = filteredIssues.find((issue) => issue.id === selectedIssueId) ?? filteredIssues[0] ?? null

  return (
    <section aria-labelledby="data-quality-heading" className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="data-quality-heading" className="text-xl font-semibold text-ink">Data Quality Centre</h2>
          <p className="mt-1 text-sm text-ink-muted">
            {quality.workspace === 'excel' && quality.worksheetName
              ? `${quality.worksheetName} · ` : ''}{quality.rowCount.toLocaleString()} rows · {quality.columnCount} columns
          </p>
        </div>
        <span className="rounded-md bg-brand-soft px-2 py-1 text-xs font-medium text-ink">
          {quality.workspace.toUpperCase()} dataset
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {quality.dimensions.map((dimension) => (
          <article key={dimension.id} className="rounded-lg border border-line bg-background p-3">
            <p className="text-xs text-ink-muted">{dimension.label}</p>
            <p className="mt-1 text-xl font-semibold tabular-nums text-ink">{scoreLabel(dimension.score)}</p>
            <p className="mt-1 text-xs text-ink-muted">
              {dimension.numerator === null || dimension.denominator === null
                ? 'No measurable denominator'
                : `${dimension.numerator.toLocaleString()} / ${dimension.denominator.toLocaleString()}`}
            </p>
          </article>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section aria-labelledby="quality-columns-heading" className="min-w-0">
          <h3 id="quality-columns-heading" className="mb-2 text-base font-semibold text-ink">Column profile</h3>
          <div role="region" aria-label="Column quality profiles" tabIndex={0} className="overflow-x-auto rounded-lg border border-line">
            <ul className="min-w-[28rem] divide-y divide-line">
              {profile.columns.map((column) => (
                <li key={column.columnId} className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-4">
                  <div className="col-span-2 sm:col-span-4">
                    <p className="text-sm font-medium text-ink">{column.displayName}</p>
                  </div>
                  <dl><dt className="text-xs text-ink-muted">Detected</dt><dd className="text-sm text-ink">{column.inferredKind}</dd></dl>
                  <dl><dt className="text-xs text-ink-muted">Confidence</dt><dd className="text-sm tabular-nums text-ink">{Math.round(column.inferenceConfidence * 100)}%</dd></dl>
                  <dl><dt className="text-xs text-ink-muted">Empty</dt><dd className="text-sm tabular-nums text-ink">{column.emptyCount.toLocaleString()}</dd></dl>
                  <dl><dt className="text-xs text-ink-muted">Non-empty</dt><dd className="text-sm tabular-nums text-ink">{column.nonEmptyCount.toLocaleString()}</dd></dl>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section aria-labelledby="quality-issues-heading" className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 id="quality-issues-heading" className="text-base font-semibold text-ink">Findings ({issues.issues.length.toLocaleString()}{issues.truncated ? '+' : ''})</h3>
            <label className="flex items-center gap-2 text-sm text-ink-muted">
              Filter
              <select aria-label="Filter quality findings" value={filter} onChange={(event) => setFilter(event.target.value as IssueFilter)} className="min-h-9 rounded-md border border-line bg-background px-2 text-ink">
                <option value="all">All</option><option value="error">Errors</option><option value="warning">Warnings</option><option value="info">Info</option>
              </select>
            </label>
          </div>
          {filteredIssues.length === 0 ? (
            <p className="rounded-lg border border-line p-3 text-sm text-ink-muted">No findings match this filter.</p>
          ) : (
            <ul aria-label="Quality findings" tabIndex={0} className="max-h-64 overflow-y-auto rounded-lg border border-line">
              {filteredIssues.map((issue) => (
                <li key={issue.id} className="border-b border-line last:border-b-0">
                  <button type="button" aria-pressed={selectedIssue?.id === issue.id} onClick={() => setSelectedIssueId(issue.id)} className="flex min-h-11 w-full items-start justify-between gap-2 p-2 text-left hover:bg-surface-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand">
                    <span><span className="block text-sm font-medium text-ink">{RULE_LABELS[issue.rule]}</span><span className="block text-xs text-ink-muted">{issue.message}</span></span>
                    <span className="shrink-0 text-xs uppercase text-ink-muted">{issue.severity}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {selectedIssue && (
            <article aria-live="polite" className="mt-2 rounded-lg border border-line bg-background p-3">
              <h4 className="text-sm font-semibold text-ink">Finding details</h4>
              <p className="mt-1 text-sm text-ink-muted">{selectedIssue.explanation}</p>
              <p className="mt-2 text-xs text-ink-muted">Affected: {referenceLabel(selectedIssue)}</p>
              {onNavigateToReference !== undefined && selectedIssue.references.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {selectedIssue.references.slice(0, 20).map((reference, index) => (
                    <button
                      key={`${reference.rowIndex}:${reference.columnId ?? ''}:${index}`}
                      type="button"
                      className="min-h-9 rounded-md border border-line-strong px-2 text-xs font-medium text-ink hover:bg-surface-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                      onClick={() => onNavigateToReference(reference.rowIndex, reference.columnId)}
                    >
                      Go to row {reference.rowIndex}{reference.columnName === null ? '' : ` · ${reference.columnName}`}
                    </button>
                  ))}
                </div>
              )}
              {selectedIssue.sampled && <p className="mt-1 text-xs text-warning">This finding is based on a bounded sample.</p>}
            </article>
          )}
        </section>
      </div>

      <section aria-labelledby="quality-recommendations-heading">
        <h3 id="quality-recommendations-heading" className="mb-2 text-base font-semibold text-ink">Suggestions ({visibleRecommendations.length})</h3>
        {visibleRecommendations.length === 0 ? (
          <p className="text-sm text-ink-muted">No suggestions are available from the current findings.</p>
        ) : (
          <ul className="grid gap-2 md:grid-cols-2">
            {visibleRecommendations.map((recommendation) => (
              <li key={recommendation.id} className="rounded-lg border border-line bg-background p-3">
                <h4 className="text-sm font-semibold text-ink">{recommendation.title}</h4>
                <p className="mt-1 text-sm text-ink-muted">{recommendation.issue}</p>
                <p className="mt-2 text-xs text-ink-muted">{recommendation.expectedAffectedRecords.toLocaleString()} affected records · explicit approval required</p>
                <p className="mt-2 text-xs text-ink-muted">Before: {recommendation.preview.before.rowCount.toLocaleString()} rows · {recommendation.preview.before.issueCount.toLocaleString()} findings</p>
                <p className="mt-1 text-xs text-ink-muted">
                  After: {recommendation.preview.after.expectedRowCount === null
                    ? 'requires a user decision'
                    : `${recommendation.preview.after.expectedRowCount.toLocaleString()} rows estimated`}
                </p>
                <p className="mt-1 text-xs text-ink-muted">{recommendation.preview.explanation}</p>
                {recommendation.preview.sampleReferences.length > 0 && (
                  <p className="mt-1 text-xs text-ink-muted">
                    Examples: {recommendation.preview.sampleReferences.slice(0, 5).map((reference) =>
                      `row ${reference.rowIndex}${reference.columnName === null ? '' : `, ${reference.columnName}`}`,
                    ).join('; ')}
                  </p>
                )}
                <ul className="mt-2 list-disc pl-4 text-xs text-warning">
                  {recommendation.risks.map((risk) => <li key={risk}>{risk}</li>)}
                </ul>
                <button
                  type="button"
                  className="mt-3 min-h-9 rounded-md border border-line-strong px-3 text-sm font-medium text-ink hover:bg-surface-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                  onClick={() => setDismissed((current) => [
                    ...current.filter((entry) => entry.id !== recommendation.id || entry.datasetRevision !== recommendation.datasetRevision),
                    { id: recommendation.id, datasetRevision: recommendation.datasetRevision },
                  ])}
                >
                  Dismiss suggestion
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="text-xs text-ink-muted">
        Quality indicators describe the available dataset view. Suggestions are previews only; nothing is changed here.
      </p>
    </section>
  )
}
