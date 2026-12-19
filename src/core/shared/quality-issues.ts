import type { SharedDatasetView, DatasetViewServiceError } from './dataset-view.ts'
import { acceptDatasetView } from './dataset-view.ts'
import { MAX_PROFILE_SAMPLE_ROWS } from './profile.ts'

export type QualityIssueRule =
  | 'missing-value'
  | 'duplicate-record'
  | 'duplicate-key'
  | 'invalid-declared-value'
  | 'suspicious-type-mixture'
  | 'inconsistent-format'
  | 'empty-record'
  | 'structural-anomaly'

export interface QualityIssueReference {
  rowIndex: number
  sourceRow: number | null
  columnIndex: number | null
  columnId: string | null
  columnName: string | null
}

export interface QualityIssue {
  id: string
  rule: QualityIssueRule
  severity: 'info' | 'warning' | 'error'
  message: string
  explanation: string
  references: readonly QualityIssueReference[]
  sampled: boolean
}

export interface QualityIssueDetectionOptions {
  /** Optional stable column ids whose combined values define a duplicate key. */
  keyColumnIds?: readonly string[]
  /** Maximum findings returned; detection remains deterministic. */
  maxIssues?: number
}

export interface DatasetQualityIssueReport {
  datasetId: string
  workspace: 'csv' | 'excel'
  workbookId: string | null
  worksheetId: string | null
  worksheetName: string | null
  rowCount: number
  columnCount: number
  sampledRules: readonly QualityIssueRule[]
  issues: readonly QualityIssue[]
  truncated: boolean
}

export type DatasetQualityIssueResult =
  | { ok: true; report: DatasetQualityIssueReport }
  | { ok: false; errors: readonly DatasetViewServiceError[] }

const MAX_DUPLICATE_SCAN_ROWS = 50_000
const DEFAULT_MAX_ISSUES = 2_000

function ref(input: SharedDatasetView, rowIndex: number, columnIndex: number | null): QualityIssueReference {
  const { view, lineage } = input
  return {
    rowIndex: rowIndex + 1,
    sourceRow: lineage?.rowOrigins[rowIndex]?.row ?? null,
    columnIndex: columnIndex === null ? null : columnIndex + 1,
    columnId: columnIndex === null ? null : view.kinds[columnIndex]?.columnId ?? null,
    columnName: columnIndex === null ? null : view.columns[columnIndex] ?? null,
  }
}

function isNumeric(value: string): boolean {
  return /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value))
}
function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(value)) return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value.slice(0, 10)
}
function isValidForKind(value: string, kind: string): boolean {
  switch (kind) {
    case 'numeric': return isNumeric(value)
    case 'date': return isIsoDate(value)
    case 'boolean': return /^(true|false)$/i.test(value)
    case 'identifier':
    case 'categorical':
    case 'text': return true
    default: return true
  }
}
function formatSignature(value: string): string {
  return value
    .replace(/[A-Z]/g, 'A')
    .replace(/[a-z]/g, 'a')
    .replace(/\d/g, '9')
    .replace(/\s/g, ' ')
}

export function detectDatasetQualityIssues(
  input: SharedDatasetView,
  options: QualityIssueDetectionOptions = {},
): DatasetQualityIssueResult {
  const accepted = acceptDatasetView(input)
  if (!accepted.ok) return accepted
  const view = accepted.value.view
  const maxIssues = Math.max(1, Math.min(options.maxIssues ?? DEFAULT_MAX_ISSUES, 10_000))
  const issues: QualityIssue[] = []
  let truncated = false
  const sampledRules = new Set<QualityIssueRule>()
  const add = (issue: QualityIssue): void => {
    if (issues.length >= maxIssues) { truncated = true; return }
    issues.push(issue)
  }

  // Missingness and empty-record scans are exact over the accepted view.
  for (let rowIndex = 0; rowIndex < view.rows.length; rowIndex += 1) {
    const row = view.rows[rowIndex]!
    const emptyColumns: number[] = []
    for (let columnIndex = 0; columnIndex < view.columns.length; columnIndex += 1) {
      if (row[columnIndex] === '') {
        emptyColumns.push(columnIndex)
        add({
          id: `missing:${rowIndex}:${columnIndex}`, rule: 'missing-value', severity: 'warning',
          message: `Missing value in ${view.columns[columnIndex]}.`,
          explanation: 'The projected cell is an empty string. Whitespace-only strings are not treated as missing.',
          references: [ref(accepted.value, rowIndex, columnIndex)], sampled: false,
        })
      }
    }
    if (emptyColumns.length === view.columns.length) {
      add({
        id: `empty-record:${rowIndex}`, rule: 'empty-record', severity: 'warning',
        message: 'The record is empty across all columns.',
        explanation: 'Every projected cell in this record is empty.',
        references: [ref(accepted.value, rowIndex, null)], sampled: false,
      })
    }
  }

  // Duplicate-record detection is bounded and explicitly labels sampled results.
  const duplicateRows = new Map<string, number>()
  const duplicateScanCount = Math.min(view.rows.length, MAX_DUPLICATE_SCAN_ROWS)
  const duplicateStride = view.rows.length > MAX_DUPLICATE_SCAN_ROWS
    ? Math.ceil(view.rows.length / MAX_DUPLICATE_SCAN_ROWS) : 1
  if (view.rows.length > MAX_DUPLICATE_SCAN_ROWS) sampledRules.add('duplicate-record')
  let duplicateRowsScanned = 0
  for (let rowIndex = 0; rowIndex < view.rows.length && duplicateRowsScanned < duplicateScanCount; rowIndex += duplicateStride) {
    duplicateRowsScanned += 1
    const row = view.rows[rowIndex]!
    if (row.every((value) => value === '')) continue
    const key = JSON.stringify(row)
    const previous = duplicateRows.get(key)
    if (previous !== undefined) {
      add({
        id: `duplicate-record:${previous}:${rowIndex}`, rule: 'duplicate-record', severity: 'warning',
        message: 'This record duplicates an earlier non-empty record.',
        explanation: 'All projected cell strings match an earlier record exactly.',
        references: [ref(accepted.value, previous, null), ref(accepted.value, rowIndex, null)],
        sampled: view.rows.length > MAX_DUPLICATE_SCAN_ROWS,
      })
    } else duplicateRows.set(key, rowIndex)
  }

  // Optional duplicate-key scan; no key is guessed automatically.
  if (options.keyColumnIds?.length) {
    const indexes = options.keyColumnIds.map((id) => view.kinds.findIndex((kind) => kind.columnId === id))
    if (indexes.some((index) => index < 0)) {
      return { ok: false, errors: [{ code: 'invalid-kind', message: 'Every duplicate-key column id must exist in the dataset.' }] }
    }
    const seen = new Map<string, number>()
    const keyScan = Math.min(view.rows.length, MAX_DUPLICATE_SCAN_ROWS)
    const stride = view.rows.length > keyScan ? Math.ceil(view.rows.length / keyScan) : 1
    if (view.rows.length > MAX_DUPLICATE_SCAN_ROWS) sampledRules.add('duplicate-key')
    for (let rowIndex = 0; rowIndex < view.rows.length; rowIndex += stride) {
      const values = indexes.map((index) => view.rows[rowIndex]![index] ?? '')
      if (values.some((value) => value === '')) continue
      const key = JSON.stringify(values)
      const previous = seen.get(key)
      if (previous !== undefined) add({
        id: `duplicate-key:${previous}:${rowIndex}`, rule: 'duplicate-key', severity: 'error',
        message: 'The selected key values are duplicated.',
        explanation: 'Duplicate-key detection runs only for explicitly selected columns; blank key tuples are excluded.',
        references: [ref(accepted.value, previous, indexes[0]!), ref(accepted.value, rowIndex, indexes[0]!)],
        sampled: view.rows.length > MAX_DUPLICATE_SCAN_ROWS,
      })
      else seen.set(key, rowIndex)
    }
  }

  // Declared kinds are authoritative only when explicitly supplied by the user or workbook.
  for (let columnIndex = 0; columnIndex < view.columns.length; columnIndex += 1) {
    const kind = view.kinds[columnIndex]!
    if (kind.source !== 'unspecified' && kind.unparsedCount > 0) {
      for (const sample of kind.sampleUnparsed) {
        const rowIndex = view.rows.findIndex((_, index) => (accepted.value.lineage?.rowOrigins[index]?.row ?? index + 1) === sample.rowSource)
        if (rowIndex < 0) continue
        add({
          id: `invalid:${columnIndex}:${sample.rowSource}`, rule: 'invalid-declared-value', severity: 'error',
          message: `Value does not match the declared ${kind.kind} kind in ${view.columns[columnIndex]}.`,
          explanation: 'The existing import/type assessment recorded this value as unparsed; the original string is preserved.',
          references: [ref(accepted.value, rowIndex, columnIndex)], sampled: false,
        })
      }
    }

    const nonEmpty = view.rows.map((row, rowIndex) => ({ value: row[columnIndex]!, rowIndex })).filter((item) => item.value !== '')
    const values = nonEmpty.slice(0, MAX_PROFILE_SAMPLE_ROWS)
    const numericCount = values.filter((item) => isNumeric(item.value)).length
    const dateCount = values.filter((item) => isIsoDate(item.value)).length
    const booleanCount = values.filter((item) => /^(true|false)$/i.test(item.value)).length
    const patterns = new Map<string, number>()
    for (const item of values) patterns.set(formatSignature(item.value), (patterns.get(formatSignature(item.value)) ?? 0) + 1)
    const mixed = [numericCount, dateCount, booleanCount].filter((count) => count > 0 && count < values.length)
    if (values.length >= 4 && mixed.length > 0) {
      const exampleRows = values.filter((item) => !isNumeric(item.value) && !isIsoDate(item.value) && !/^(true|false)$/i.test(item.value)).slice(0, 3)
      add({
        id: `mixed-kind:${columnIndex}`, rule: 'suspicious-type-mixture', severity: 'info',
        message: `Column ${view.columns[columnIndex]} contains mixed value patterns.`,
        explanation: 'A sample contains values that fit different strict numeric, ISO-date or Boolean patterns. This is a review signal, not an automatic type correction.',
        references: exampleRows.map((item) => ref(accepted.value, item.rowIndex, columnIndex)),
        sampled: nonEmpty.length > values.length,
      })
      if (nonEmpty.length > values.length) sampledRules.add('suspicious-type-mixture')
    }
    if (patterns.size > 1 && values.length >= 4) {
      const sorted = [...patterns.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      if ((sorted[0]?.[1] ?? 0) / values.length >= 0.5) {
        const differing = values.find((item) => formatSignature(item.value) !== sorted[0]?.[0])
        if (differing) add({
          id: `format:${columnIndex}`, rule: 'inconsistent-format', severity: 'info',
          message: `Column ${view.columns[columnIndex]} contains differing text shapes.`,
          explanation: 'Values have more than one letter/digit/whitespace shape. This conservative signal may be intentional and requires review.',
          references: [ref(accepted.value, differing.rowIndex, columnIndex)], sampled: nonEmpty.length > values.length,
        })
      }
    }
  }

  return {
    ok: true,
    report: {
      datasetId: view.id,
      workspace: view.provenance.workspace,
      workbookId: accepted.value.lineage?.workbookId ?? null,
      worksheetId: accepted.value.lineage?.worksheetId ?? null,
      worksheetName: accepted.value.lineage?.worksheetName ?? null,
      rowCount: view.rowCount,
      columnCount: view.columns.length,
      sampledRules: [...sampledRules],
      issues,
      truncated,
    },
  }
}
