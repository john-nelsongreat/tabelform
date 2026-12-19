import { acceptDatasetView, type DatasetViewServiceError, type SharedDatasetView } from './dataset-view.ts'

export const MAX_PROFILE_SAMPLE_ROWS = 5_000
const MAX_TOP_VALUES = 10
const MAX_CATEGORY_VALUES = 50

export type InferredProfileKind = 'numeric' | 'date' | 'boolean' | 'identifier' | 'categorical' | 'text'
export type ColumnProfileStatistics =
  | { kind: 'numeric'; min: number; max: number; mean: number }
  | { kind: 'date'; min: string; max: string }
  | { kind: 'text'; minLength: number; maxLength: number; meanLength: number }
  | { kind: 'categorical'; topValues: readonly { value: string; count: number }[] }
  | { kind: 'none' }

export interface DatasetViewColumnProfile {
  columnId: string
  displayName: string
  declaredKind: SharedDatasetView['view']['kinds'][number]['kind']
  declaredKindSource: SharedDatasetView['view']['kinds'][number]['source']
  inferredKind: InferredProfileKind
  inferenceConfidence: number
  rowCount: number
  nonEmptyCount: number
  emptyCount: number
  distinctValueCount: number
  distinctCountIsExact: boolean
  sampledRowCount: number
  statistics: ColumnProfileStatistics
}

export interface DatasetViewProfile {
  datasetId: string
  workspace: 'csv' | 'excel'
  workbookId: string | null
  worksheetId: string | null
  worksheetName: string | null
  rowCount: number
  columnCount: number
  sampleLimit: number
  columns: readonly DatasetViewColumnProfile[]
}

export type DatasetViewProfileResult =
  | { ok: true; profile: DatasetViewProfile }
  | { ok: false; errors: readonly DatasetViewServiceError[] }

interface SampleSummary {
  values: string[]
  counts: Map<string, number>
  numeric: number[]
  dates: string[]
  minLength: number
  maxLength: number
  totalLength: number
}

function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(value) &&
    Number.isFinite(Date.parse(value))
}

function numericValue(value: string): number | null {
  if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function sampleRowIndexes(rowCount: number): number[] {
  if (rowCount <= MAX_PROFILE_SAMPLE_ROWS) return Array.from({ length: rowCount }, (_, index) => index)
  const stride = Math.ceil(rowCount / MAX_PROFILE_SAMPLE_ROWS)
  const indexes: number[] = []
  for (let index = 0; index < rowCount && indexes.length < MAX_PROFILE_SAMPLE_ROWS; index += stride) indexes.push(index)
  return indexes
}

function summarizeSample(values: readonly string[]): SampleSummary {
  const counts = new Map<string, number>()
  const numeric: number[] = []
  const dates: string[] = []
  let minLength = Number.POSITIVE_INFINITY
  let maxLength = 0
  let totalLength = 0
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1)
    const number = numericValue(value)
    if (number !== null) numeric.push(number)
    if (isIsoDate(value)) dates.push(value)
    minLength = Math.min(minLength, value.length)
    maxLength = Math.max(maxLength, value.length)
    totalLength += value.length
  }
  return {
    values: [...values], counts, numeric, dates,
    minLength: values.length === 0 ? 0 : minLength,
    maxLength, totalLength,
  }
}

function inferKind(summary: SampleSummary): { kind: InferredProfileKind; confidence: number } {
  const total = summary.values.length
  if (total === 0) return { kind: 'text', confidence: 0 }
  const numericRatio = summary.numeric.length / total
  const dateRatio = summary.dates.length / total
  const booleanRatio = summary.values.filter((value) => /^(true|false)$/i.test(value)).length / total
  const identifierRatio = summary.values.filter((value) =>
    /^0\d+$/.test(value) || /^(?=.*[A-Za-z])(?=.*\d)[A-Za-z0-9_-]+$/.test(value),
  ).length / total
  if (numericRatio === 1) return { kind: 'numeric', confidence: 1 }
  if (dateRatio === 1) return { kind: 'date', confidence: 1 }
  if (booleanRatio === 1) return { kind: 'boolean', confidence: 1 }
  if (identifierRatio === 1) return { kind: 'identifier', confidence: 1 }
  const distinctRatio = summary.counts.size / total
  if (summary.counts.size <= MAX_CATEGORY_VALUES && distinctRatio <= 0.5) {
    return { kind: 'categorical', confidence: 1 - distinctRatio }
  }
  return { kind: 'text', confidence: Math.max(numericRatio, dateRatio, booleanRatio) }
}

function statisticsFor(kind: InferredProfileKind, summary: SampleSummary): ColumnProfileStatistics {
  if (summary.values.length === 0) return { kind: 'none' }
  if (kind === 'numeric' && summary.numeric.length === summary.values.length) {
    return {
      kind: 'numeric',
      min: Math.min(...summary.numeric),
      max: Math.max(...summary.numeric),
      mean: summary.numeric.reduce((sum, value) => sum + value, 0) / summary.numeric.length,
    }
  }
  if (kind === 'date' && summary.dates.length === summary.values.length) {
    const sorted = [...summary.dates].sort()
    return { kind: 'date', min: sorted[0] ?? '', max: sorted[sorted.length - 1] ?? '' }
  }
  if (kind === 'categorical') {
    return {
      kind: 'categorical',
      topValues: [...summary.counts.entries()]
        .sort(([a, ac], [b, bc]) => bc - ac || a.localeCompare(b))
        .slice(0, MAX_TOP_VALUES)
        .map(([value, count]) => ({ value, count })),
    }
  }
  return {
    kind: 'text',
    minLength: summary.minLength,
    maxLength: summary.maxLength,
    meanLength: summary.totalLength / summary.values.length,
  }
}

function profileColumn(input: SharedDatasetView, columnIndex: number, rowIndexes: readonly number[]): DatasetViewColumnProfile {
  const { view } = input
  const sampleValues: string[] = []
  let emptyCount = 0
  for (const row of view.rows) if (row[columnIndex] === '') emptyCount += 1
  for (const rowIndex of rowIndexes) {
    const value = view.rows[rowIndex]?.[columnIndex]
    if (value !== undefined && value !== '') sampleValues.push(value)
  }
  const summary = summarizeSample(sampleValues)
  const inferred = inferKind(summary)
  const columnKind = view.kinds[columnIndex]
  return {
    columnId: columnKind?.columnId ?? `col${columnIndex + 1}`,
    displayName: view.columns[columnIndex] ?? '',
    declaredKind: columnKind?.kind ?? 'text',
    declaredKindSource: columnKind?.source ?? 'unspecified',
    inferredKind: inferred.kind,
    inferenceConfidence: inferred.confidence,
    rowCount: view.rowCount,
    nonEmptyCount: view.rowCount - emptyCount,
    emptyCount,
    distinctValueCount: summary.counts.size,
    distinctCountIsExact: rowIndexes.length === view.rowCount,
    sampledRowCount: sampleValues.length,
    statistics: statisticsFor(inferred.kind, summary),
  }
}

/** Shared, read-only CSV/Excel profile. Large inputs use a deterministic systematic sample. */
export function profileDatasetView(input: SharedDatasetView): DatasetViewProfileResult {
  const accepted = acceptDatasetView(input)
  if (!accepted.ok) return accepted
  const value = accepted.value
  const rowIndexes = sampleRowIndexes(value.view.rowCount)
  return {
    ok: true,
    profile: {
      datasetId: value.view.id,
      workspace: value.view.provenance.workspace,
      workbookId: value.lineage?.workbookId ?? null,
      worksheetId: value.lineage?.worksheetId ?? null,
      worksheetName: value.lineage?.worksheetName ?? null,
      rowCount: value.view.rowCount,
      columnCount: value.view.columns.length,
      sampleLimit: MAX_PROFILE_SAMPLE_ROWS,
      columns: value.view.columns.map((_, index) => profileColumn(value, index, rowIndexes)),
    },
  }
}
