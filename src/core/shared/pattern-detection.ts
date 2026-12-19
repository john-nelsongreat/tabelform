import type { DatasetViewServiceError, SharedDatasetView } from './dataset-view.ts'
import { acceptDatasetView } from './dataset-view.ts'
import { MAX_PROFILE_SAMPLE_ROWS } from './profile.ts'

export type PatternKind = 'numeric' | 'date' | 'category' | 'identifier' | 'phone-like' | 'mixed' | 'text'
export type DateOrder = 'dmy' | 'mdy' | 'ymd' | 'ambiguous'
export type DecimalStyle = 'dot' | 'comma' | 'ambiguous'

export interface PatternDetectionOptions {
  dateOrder?: 'dmy' | 'mdy'
  decimalStyle?: Exclude<DecimalStyle, 'ambiguous'>
  sampleLimit?: number
  examplesPerColumn?: number
}

export interface PatternCandidate {
  kind: PatternKind
  confidence: number
  examples: readonly string[]
  evidence: string
  ambiguous: boolean
}

export interface ColumnPatternDetection {
  columnId: string
  columnName: string
  declaredKind: SharedDatasetView['view']['kinds'][number]['kind']
  candidates: readonly PatternCandidate[]
  sampled: boolean
  sampledRowCount: number
  nonEmptyCount: number
  localeAmbiguity: readonly ('date-order' | 'decimal-separator')[]
}

export interface DatasetPatternDetection {
  datasetId: string
  workspace: 'csv' | 'excel'
  workbookId: string | null
  worksheetId: string | null
  worksheetName: string | null
  rowCount: number
  columns: readonly ColumnPatternDetection[]
}

export type PatternDetectionResult =
  | { ok: true; detection: DatasetPatternDetection }
  | { ok: false; errors: readonly DatasetViewServiceError[] }

const DATE_DMY = /^(\d{1,2})[/. -](\d{1,2})[/. -](\d{2,4})$/
const DATE_YMD = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/
const PHONE = /^\+?[\d(][\d ()-]{5,}[\d)]$/
const IDENTIFIER = /^(?:0\d+|(?=.*[A-Za-z])(?=.*\d)[A-Za-z0-9_-]+)$/
const NUMERIC_DOT = /^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/
const NUMERIC_COMMA = /^-?(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d+)?$/

function dateEvidence(value: string, preferred?: 'dmy' | 'mdy'): { valid: boolean; ambiguous: boolean; order: DateOrder } {
  const ymd = DATE_YMD.exec(value)
  if (ymd) {
    const year = Number(ymd[1]), month = Number(ymd[2]), day = Number(ymd[3])
    const date = new Date(Date.UTC(year, month - 1, day))
    return { valid: date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day, ambiguous: false, order: 'ymd' }
  }
  const match = DATE_DMY.exec(value)
  if (!match) return { valid: false, ambiguous: false, order: 'ambiguous' }
  const first = Number(match[1]), second = Number(match[2]), rawYear = Number(match[3])
  const year = rawYear < 100 ? (rawYear >= 50 ? 1900 + rawYear : 2000 + rawYear) : rawYear
  const calendarValid = (month: number, day: number): boolean => {
    const date = new Date(Date.UTC(year, month - 1, day))
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  }
  if (first > 12 && second <= 12) return { valid: calendarValid(second, first), ambiguous: false, order: 'dmy' }
  if (second > 12 && first <= 12) return { valid: calendarValid(first, second), ambiguous: false, order: 'mdy' }
  if (first >= 1 && first <= 12 && second >= 1 && second <= 12) {
    const order = preferred ?? 'ambiguous'
    const valid = preferred === 'dmy' ? calendarValid(second, first)
      : preferred === 'mdy' ? calendarValid(first, second) : calendarValid(first, second) || calendarValid(second, first)
    return { valid, ambiguous: preferred === undefined, order }
  }
  return { valid: false, ambiguous: false, order: 'ambiguous' }
}

function numberStyle(value: string): DecimalStyle | null {
  if (NUMERIC_DOT.test(value) && NUMERIC_COMMA.test(value)) return 'ambiguous'
  if (NUMERIC_DOT.test(value)) return 'dot'
  if (NUMERIC_COMMA.test(value)) return 'comma'
  return null
}

function candidate(kind: PatternKind, ratio: number, examples: readonly string[], evidence: string, ambiguous = false): PatternCandidate {
  return { kind, confidence: Math.round(Math.max(0, Math.min(1, ratio)) * 100) / 100, examples: [...new Set(examples)].slice(0, 3), evidence, ambiguous }
}

export function detectDatasetPatterns(
  input: SharedDatasetView,
  options: PatternDetectionOptions = {},
): PatternDetectionResult {
  const accepted = acceptDatasetView(input)
  if (!accepted.ok) return accepted
  const view = accepted.value.view
  const sampleLimit = Math.max(100, Math.min(options.sampleLimit ?? MAX_PROFILE_SAMPLE_ROWS, MAX_PROFILE_SAMPLE_ROWS))
  const examplesLimit = Math.max(1, Math.min(options.examplesPerColumn ?? 3, 10))
  const stride = view.rowCount > sampleLimit ? Math.ceil(view.rowCount / sampleLimit) : 1
  const indexes: number[] = []
  for (let i = 0; i < view.rowCount && indexes.length < sampleLimit; i += stride) indexes.push(i)

  const columns = view.columns.map((columnName, columnIndex): ColumnPatternDetection => {
    const allNonEmpty = view.rows.reduce((count, row) => count + (row[columnIndex] === '' ? 0 : 1), 0)
    const values = indexes.map((rowIndex) => ({ value: view.rows[rowIndex]![columnIndex]!, rowIndex }))
      .filter((item) => item.value !== '')
    const total = values.length || 1
    const numericDot = values.filter((item) => numberStyle(item.value) === 'dot').length
    const numericComma = values.filter((item) => numberStyle(item.value) === 'comma').length
    const numericAmbiguous = values.filter((item) => numberStyle(item.value) === 'ambiguous').length
    const dateResults = values.map((item) => ({ ...item, date: dateEvidence(item.value, options.dateOrder) }))
    const validDates = dateResults.filter((item) => item.date.valid)
    const ambiguousDates = validDates.filter((item) => item.date.ambiguous)
    const identifierValues = values.filter((item) => IDENTIFIER.test(item.value))
    const phoneValues = values.filter((item) => PHONE.test(item.value) && item.value.replace(/\D/g, '').length >= 7)
    const counts = new Map<string, number>()
    for (const item of values) counts.set(item.value, (counts.get(item.value) ?? 0) + 1)
    const categoryRatio = values.length ? counts.size / values.length : 1
    const candidates: PatternCandidate[] = []
    const localeAmbiguity: ('date-order' | 'decimal-separator')[] = []

    const numericCount = Math.max(numericDot, numericComma) + numericAmbiguous
    if (numericCount > 0) {
      const styleConflict = numericDot > 0 && numericComma > 0
      if (styleConflict) localeAmbiguity.push('decimal-separator')
      candidates.push(candidate('numeric', numericCount / total,
        values.filter((item) => numberStyle(item.value) !== null).slice(0, examplesLimit).map((item) => item.value),
        styleConflict ? 'Values use both dot- and comma-oriented numeric forms; locale must be selected before interpretation.' : 'Strict numeric lexical patterns were found; thousands/decimal separators are not normalized.',
        styleConflict || numericAmbiguous > 0))
    }
    if (validDates.length > 0) {
      const orderAmbiguous = ambiguousDates.length > 0 && !options.dateOrder
      if (orderAmbiguous) localeAmbiguity.push('date-order')
      candidates.push(candidate('date', validDates.length / total,
        validDates.slice(0, examplesLimit).map((item) => item.value),
        orderAmbiguous ? 'Date-like values are valid under more than one day/month interpretation; no locale was assumed.' : 'Date-like values match a calendar-validated date pattern.',
        orderAmbiguous))
    }
    if (identifierValues.length > 0) {
      candidates.push(candidate('identifier', identifierValues.length / total,
        identifierValues.slice(0, examplesLimit).map((item) => item.value),
        'Leading-zero or alpha-numeric identifier patterns were found; values are preserved as strings.'))
    }
    if (phoneValues.length > 0) {
      candidates.push(candidate('phone-like', phoneValues.length / total,
        phoneValues.slice(0, examplesLimit).map((item) => item.value),
        'Values resemble phone-number strings. Country code and validity are not verified.'))
    }
    if (values.length > 0 && categoryRatio <= 0.5 && counts.size <= 50) {
      candidates.push(candidate('category', 1 - categoryRatio,
        [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, examplesLimit).map(([value]) => value),
        'A small repeated-value set suggests a categorical column.'))
    }
    const strongest = candidates.reduce((max, item) => Math.max(max, item.confidence), 0)
    if (values.length > 0 && strongest < 0.8) {
      candidates.push(candidate('mixed', 1 - strongest,
        values.slice(0, examplesLimit).map((item) => item.value),
        'No single detected pattern explains most sampled values; review the examples before assigning a type.',
        true))
    }
    if (candidates.length === 0 && values.length > 0) {
      candidates.push(candidate('text', 1, values.slice(0, examplesLimit).map((item) => item.value), 'No supported structured pattern was detected.'))
    }
    return {
      columnId: view.kinds[columnIndex]?.columnId ?? `col${columnIndex + 1}`,
      columnName,
      declaredKind: view.kinds[columnIndex]?.kind ?? 'text',
      candidates: candidates.sort((a, b) => b.confidence - a.confidence || a.kind.localeCompare(b.kind)),
      sampled: allNonEmpty > values.length,
      sampledRowCount: values.length,
      nonEmptyCount: allNonEmpty,
      localeAmbiguity,
    }
  })

  return {
    ok: true,
    detection: {
      datasetId: view.id,
      workspace: view.provenance.workspace,
      workbookId: accepted.value.lineage?.workbookId ?? null,
      worksheetId: accepted.value.lineage?.worksheetId ?? null,
      worksheetName: accepted.value.lineage?.worksheetName ?? null,
      rowCount: view.rowCount,
      columns,
    },
  }
}
