import {
  acceptDatasetView,
  type DatasetViewServiceError,
  type SharedDatasetView,
} from './dataset-view.ts'

export const MAX_PATTERN_DETECTION_SAMPLE_ROWS = 5_000
const MAX_PATTERN_EXAMPLES = 5

export type DetectedPatternKind =
  | 'number'
  | 'date'
  | 'boolean'
  | 'category'
  | 'identifier'
  | 'phone-like'
  | 'mixed'
  | 'unknown'

export interface PatternExample {
  value: string
  rowIndex: number
  sourceRow: number | null
}

export interface ColumnPatternSuggestion {
  columnId: string
  displayName: string
  candidate: DetectedPatternKind
  confidence: number
  ambiguous: boolean
  sampleSize: number
  matchedCount: number
  examples: readonly PatternExample[]
  explanation: string
}

export interface DatasetPatternDetection {
  datasetId: string
  workspace: 'csv' | 'excel'
  workbookId: string | null
  worksheetId: string | null
  worksheetName: string | null
  rowCount: number
  columnCount: number
  sampledRowCount: number
  columns: readonly ColumnPatternSuggestion[]
}

export type DatasetPatternDetectionResult =
  | { ok: true; detection: DatasetPatternDetection }
  | { ok: false; errors: readonly DatasetViewServiceError[] }

interface SampleValue {
  value: string
  rowIndex: number
  sourceRow: number | null
}

function sampleIndexes(rowCount: number): number[] {
  if (rowCount <= MAX_PATTERN_DETECTION_SAMPLE_ROWS) {
    return Array.from({ length: rowCount }, (_, index) => index)
  }
  const indexes: number[] = []
  for (let index = 0; index < MAX_PATTERN_DETECTION_SAMPLE_ROWS; index += 1) {
    indexes.push(Math.floor((index * rowCount) / MAX_PATTERN_DETECTION_SAMPLE_ROWS))
  }
  return indexes
}

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(value)) return false
  const datePart = value.slice(0, 10)
  const [year, month, day] = datePart.split('-').map(Number)
  const parsed = new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1))
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === (month ?? 1) - 1 && parsed.getUTCDate() === day
}

function isPlainNumber(value: string): boolean {
  return /^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value))
}

function isLocaleNumber(value: string): boolean {
  return /^[+-]?(?:(?:\d{1,3}(?:,\d{3})+)|(?:\d{1,3}(?:\.\d{3})+))(?:[.,]\d+)?$/.test(value)
}

function isSlashDate(value: string): boolean {
  return /^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(value)
}

function isPhoneLike(value: string): boolean {
  return /^\+[\d\s().-]{5,}$/.test(value) && (value.match(/\d/g)?.length ?? 0) >= 7
}

function suggestion(
  input: SharedDatasetView,
  columnIndex: number,
  values: readonly SampleValue[],
): ColumnPatternSuggestion {
  const { view, lineage } = input
  const strings = values.map((item) => item.value)
  const total = strings.length
  const ratio = (predicate: (value: string) => boolean) =>
    total === 0 ? 0 : strings.filter(predicate).length / total
  const leadingZeroRatio = ratio((value) => /^0\d+$/.test(value))
  const alphaNumericRatio = ratio((value) => /^(?=.*[A-Za-z])(?=.*\d)[A-Za-z0-9_-]+$/.test(value))
  const phoneRatio = ratio(isPhoneLike)
  const booleanRatio = ratio((value) => /^(?:true|false)$/i.test(value))
  const isoDateRatio = ratio(isIsoDate)
  const slashDateRatio = ratio(isSlashDate)
  const plainNumberRatio = ratio(isPlainNumber)
  const localeNumberRatio = ratio(isLocaleNumber)
  const distinctCount = new Set(strings).size
  let candidate: DetectedPatternKind = 'unknown'
  let confidence = 0
  let ambiguous = false
  let matchedCount = 0
  let explanation = 'There is not enough consistent evidence to suggest a specific type.'

  if (total === 0) {
    candidate = 'unknown'
  } else if (leadingZeroRatio >= 0.8 || alphaNumericRatio >= 0.8) {
    candidate = 'identifier'
    confidence = Math.max(leadingZeroRatio, alphaNumericRatio)
    matchedCount = Math.round(confidence * total)
    explanation = 'Values resemble identifiers; leading zeros and mixed letters/digits are preserved as text.'
  } else if (phoneRatio >= 0.8) {
    candidate = 'phone-like'
    confidence = phoneRatio
    matchedCount = Math.round(phoneRatio * total)
    ambiguous = true
    explanation = 'Values resemble international phone numbers, but country and numbering-plan validation is not performed.'
  } else if (booleanRatio >= 0.9) {
    candidate = 'boolean'
    confidence = booleanRatio
    matchedCount = Math.round(booleanRatio * total)
    explanation = 'Values consistently match TRUE/FALSE tokens; no conversion is performed.'
  } else if (isoDateRatio >= 0.9) {
    candidate = 'date'
    confidence = isoDateRatio
    matchedCount = Math.round(isoDateRatio * total)
    explanation = 'Values match validated ISO date/date-time lexemes.'
  } else if (slashDateRatio >= 0.8) {
    candidate = 'date'
    confidence = slashDateRatio * 0.8
    matchedCount = Math.round(slashDateRatio * total)
    ambiguous = true
    explanation = 'Values look like slash-separated dates, but day/month order is locale-dependent and is not inferred.'
  } else if (plainNumberRatio >= 0.9) {
    candidate = 'number'
    confidence = plainNumberRatio
    matchedCount = Math.round(plainNumberRatio * total)
    explanation = 'Values match plain decimal number lexemes; locale-specific separators are not normalized.'
  } else if (localeNumberRatio >= 0.8) {
    candidate = 'number'
    confidence = localeNumberRatio * 0.7
    matchedCount = Math.round(localeNumberRatio * total)
    ambiguous = true
    explanation = 'Values resemble grouped or decimal locale-specific numbers; separator meaning is ambiguous.'
  } else if (distinctCount <= 50 && distinctCount / total <= 0.5) {
    candidate = 'category'
    confidence = 1 - distinctCount / total
    matchedCount = total
    explanation = 'A small repeated value set suggests a category; this is descriptive, not a type conversion.'
  } else if (plainNumberRatio > 0.2 || isoDateRatio > 0.2 || booleanRatio > 0.2) {
    candidate = 'mixed'
    confidence = Math.max(plainNumberRatio, isoDateRatio, booleanRatio)
    matchedCount = Math.round(confidence * total)
    ambiguous = true
    explanation = 'The sample contains multiple value patterns; no single type is sufficiently consistent.'
  }

  const examples = values.slice(0, MAX_PATTERN_EXAMPLES).map((item) => ({
    value: item.value,
    rowIndex: item.rowIndex + 1,
    sourceRow: item.sourceRow,
  }))
  const kind = view.kinds[columnIndex]
  return {
    columnId: kind?.columnId ?? `col${columnIndex + 1}`,
    displayName: view.columns[columnIndex] ?? '',
    candidate,
    confidence: Math.round(confidence * 100) / 100,
    ambiguous,
    sampleSize: total,
    matchedCount,
    examples,
    explanation,
  }
}

/** Read-only pattern suggestions; all cell values remain untouched strings. */
export function detectDatasetViewPatterns(
  input: SharedDatasetView,
): DatasetPatternDetectionResult {
  const accepted = acceptDatasetView(input)
  if (!accepted.ok) return accepted
  const value = accepted.value
  const { view, lineage } = value
  const indexes = sampleIndexes(view.rowCount)
  const columns = view.columns.map((_, columnIndex) => {
    const values: SampleValue[] = []
    for (const rowIndex of indexes) {
      const cell = view.rows[rowIndex]?.[columnIndex]
      if (cell === undefined || cell === '') continue
      values.push({
        value: cell,
        rowIndex,
        sourceRow: lineage?.rowOrigins[rowIndex]?.row ?? null,
      })
    }
    return suggestion(value, columnIndex, values)
  })
  return {
    ok: true,
    detection: {
      datasetId: view.id,
      workspace: view.provenance.workspace,
      workbookId: lineage?.workbookId ?? null,
      worksheetId: lineage?.worksheetId ?? null,
      worksheetName: lineage?.worksheetName ?? null,
      rowCount: view.rowCount,
      columnCount: view.columns.length,
      sampledRowCount: indexes.length,
      columns,
    },
  }
}
