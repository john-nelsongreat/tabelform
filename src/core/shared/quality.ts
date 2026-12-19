import type { ColumnKind } from '../types.ts'
import {
  acceptDatasetView,
  type DatasetViewServiceError,
  type SharedDatasetView,
} from './dataset-view.ts'
import { scanDatasetViewCells } from './scan.ts'

/** Location arrays are bounded; each issue retains its exact affected count. */
export const MAX_QUALITY_ISSUE_LOCATIONS = 100
const MAX_DUPLICATE_TRACKING_ROWS = 500_000

export type DatasetViewQualityIssueCode =
  | 'empty-cells'
  | 'empty-rows'
  | 'empty-columns'
  | 'unparsed-values'
  | 'duplicate-rows'
  | 'inconsistent-format'
  | 'suspicious-type-mixture'

export interface DatasetViewQualityUnparsedExample {
  rowSource: number
  value: string
}

export interface DatasetViewQualityIssue {
  code: DatasetViewQualityIssueCode
  severity: 'info' | 'warning'
  message: string
  count: number
  /** 1-based working-row indexes, capped; count remains exact. */
  rowIndexes?: readonly number[]
  /** Source worksheet rows, when Excel lineage is present. */
  rowSources?: readonly number[]
  /** Stable column ids, for column-scoped findings. */
  columnIds?: readonly string[]
  /** Retained kind samples for unparsed-values. */
  examples?: readonly DatasetViewQualityUnparsedExample[]
  /** True when rowIndexes/rowSources are a bounded sample of affected records. */
  locationsTruncated?: boolean
  rule: string
}

export interface DatasetViewQualityReport {
  datasetId: string
  workspace: 'csv' | 'excel'
  workbookId: string | null
  worksheetId: string | null
  worksheetName: string | null
  rowCount: number
  columnCount: number
  emptyCellCount: number
  emptyRowCount: number
  emptyColumnCount: number
  issues: readonly DatasetViewQualityIssue[]
}

export type DatasetViewQualityResult =
  | { ok: true; quality: DatasetViewQualityReport }
  | { ok: false; errors: readonly DatasetViewServiceError[] }

function columnIdAt(kinds: readonly ColumnKind[], index: number): string {
  return kinds[index]?.columnId ?? `col${index + 1}`
}

function locationFields(
  input: SharedDatasetView,
  indexes: readonly number[],
  totalCount: number,
  boundedLocations = false,
): Pick<DatasetViewQualityIssue, 'rowIndexes' | 'rowSources' | 'locationsTruncated'> {
  const selected = boundedLocations ? indexes.slice(0, MAX_QUALITY_ISSUE_LOCATIONS) : indexes
  const selectedSet = new Set(selected)
  const rowIndexes = selected.map((index) => index + 1)
  const rowSources = input.lineage?.rowOrigins
    .flatMap((origin, index) => selectedSet.has(index) ? [origin.row] : [])
  return {
    rowIndexes,
    ...(rowSources === undefined ? {} : { rowSources }),
    locationsTruncated: totalCount > selected.length,
  }
}

function unparsedIssue(kind: ColumnKind, displayName: string): DatasetViewQualityIssue {
  return {
    code: 'unparsed-values',
    severity: 'warning',
    message: `${kind.unparsedCount} value(s) in column "${displayName}" did not fit the declared ${kind.kind} kind and are retained as text.`,
    count: kind.unparsedCount,
    columnIds: [kind.columnId],
    examples: kind.sampleUnparsed.map((sample) => ({
      rowSource: sample.rowSource,
      value: sample.value,
    })),
    rule: 'declared-kind: values that fail the existing explicit column-kind parser are retained and reported; no coercion is performed.',
  }
}

function duplicateRowsIssue(input: SharedDatasetView): DatasetViewQualityIssue | null {
  const { view } = input
  if (view.rowCount > MAX_DUPLICATE_TRACKING_ROWS) return null
  const firstSeen = new Set<string>()
  const duplicateIndexes: number[] = []
  let duplicateCount = 0
  for (const [index, row] of view.rows.entries()) {
    if (row.every((value) => value === '')) continue
    const key = JSON.stringify(row)
    if (firstSeen.has(key)) {
      duplicateCount += 1
      if (duplicateIndexes.length < MAX_QUALITY_ISSUE_LOCATIONS) duplicateIndexes.push(index)
    } else {
      firstSeen.add(key)
    }
  }
  if (duplicateCount === 0) return null
  return {
    code: 'duplicate-rows',
    severity: 'warning',
    message: `${duplicateCount} non-empty row(s) repeat an earlier complete row. This is an exact whole-row match, not a claim that any column is a unique key.`,
    count: duplicateCount,
    ...locationFields(input, duplicateIndexes, duplicateCount, true),
    columnIds: view.kinds.map((kind) => kind.columnId),
    rule: 'exact-row-equality: every cell string in a non-empty row matches a preceding row in the same dataset view.',
  }
}

type ValueShape = 'iso-date' | 'slash-date' | 'numeric' | 'boolean' | 'identifier' | 'other'

function valueShape(value: string): ValueShape {
  if (/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value)) return 'iso-date'
  if (/^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(value)) return 'slash-date'
  if (/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value)) return 'numeric'
  if (/^(?:true|false)$/i.test(value)) return 'boolean'
  if (/^0\d+$/.test(value) || /^(?=.*[A-Za-z])(?=.*\d)[A-Za-z0-9_-]+$/.test(value)) return 'identifier'
  return 'other'
}

function detectColumnAnomalies(input: SharedDatasetView): DatasetViewQualityIssue[] {
  const { view } = input
  const issues: DatasetViewQualityIssue[] = []
  for (let columnIndex = 0; columnIndex < view.columns.length; columnIndex += 1) {
    const values: { rowIndex: number; value: string; shape: ValueShape }[] = []
    for (const [rowIndex, row] of view.rows.entries()) {
      const value = row[columnIndex] ?? ''
      if (value !== '') values.push({ rowIndex, value, shape: valueShape(value) })
    }
    if (values.length < 5) continue
    const counts = new Map<ValueShape, number>()
    for (const item of values) counts.set(item.shape, (counts.get(item.shape) ?? 0) + 1)
    const kind = view.kinds[columnIndex]
    const columnId = columnIdAt(view.kinds, columnIndex)

    const dateShapes = values.filter((item) => item.shape === 'iso-date' || item.shape === 'slash-date')
    const distinctDateShapes = new Set(dateShapes.map((item) => item.shape))
    if (dateShapes.length === values.length && distinctDateShapes.size > 1) {
      const affected = dateShapes.filter((item) => item.shape !== dateShapes[0]?.shape).map((item) => item.rowIndex)
      issues.push({
        code: 'inconsistent-format',
        severity: 'warning',
        message: `Column "${view.columns[columnIndex]}" contains date-like values in more than one written format. Date interpretation is not assumed.`,
        count: affected.length,
        ...locationFields(input, affected, affected.length, true),
        columnIds: [columnId],
        rule: 'date-format-consistency: all non-empty values are date-shaped, but ISO and slash-separated date lexemes are mixed.',
      })
    }

    const numericCount = counts.get('numeric') ?? 0
    if (numericCount / values.length >= 0.8 && numericCount < values.length &&
        (kind?.kind === 'numeric' || kind?.kind === 'date' || kind?.kind === 'boolean')) {
      const affected = values.filter((item) => item.shape !== 'numeric').map((item) => item.rowIndex)
      issues.push({
        code: 'suspicious-type-mixture',
        severity: 'warning',
        message: `Column "${view.columns[columnIndex]}" is mostly numeric but contains ${affected.length} value(s) with a different lexical shape.`,
        count: affected.length,
        ...locationFields(input, affected, affected.length),
        columnIds: [columnId],
        rule: `declared-kind-mixture: declared kind is ${kind.kind}; at least 80% of non-empty values are plain numeric lexemes and the listed values differ.`,
      })
    }
  }
  return issues
}

function assessAcceptedDatasetView(input: SharedDatasetView): DatasetViewQualityReport {
  const { view, lineage } = input
  const scan = scanDatasetViewCells(view)
  const issues: DatasetViewQualityIssue[] = []

  if (scan.emptyCellCount > 0) {
    const columnIds = scan.columnEmptyCounts.flatMap((count, index) =>
      count > 0 ? [columnIdAt(view.kinds, index)] : [],
    )
    issues.push({
      code: 'empty-cells',
      severity: 'info',
      message: `${scan.emptyCellCount} cell(s) are exactly empty and are preserved as empty strings.`,
      count: scan.emptyCellCount,
      columnIds,
      rule: 'missing-value: a cell is missing only when its stored string is exactly empty; whitespace is preserved.',
    })
  }

  if (scan.emptyRowIndexes.length > 0) {
    issues.push({
      code: 'empty-rows',
      severity: 'info',
      message: `${scan.emptyRowIndexes.length} row(s) are completely empty.`,
      count: scan.emptyRowIndexes.length,
      ...locationFields(input, scan.emptyRowIndexes, scan.emptyRowIndexes.length),
      rule: 'empty-row: every projected cell in the row is exactly an empty string.',
    })
  }

  if (scan.emptyColumnIndexes.length > 0) {
    issues.push({
      code: 'empty-columns',
      severity: 'info',
      message: `${scan.emptyColumnIndexes.length} column(s) contain no values in the projected rows.`,
      count: scan.emptyColumnIndexes.length,
      columnIds: scan.emptyColumnIndexes.map((index) => columnIdAt(view.kinds, index)),
      rule: 'empty-column: every projected data cell in the column is exactly an empty string.',
    })
  }

  for (const [index, kind] of view.kinds.entries()) {
    if (kind.unparsedCount > 0) issues.push(unparsedIssue(kind, view.columns[index] ?? kind.columnId))
  }

  const duplicateIssue = duplicateRowsIssue(input)
  if (duplicateIssue !== null) issues.push(duplicateIssue)
  issues.push(...detectColumnAnomalies(input))

  return {
    datasetId: view.id,
    workspace: view.provenance.workspace,
    workbookId: lineage?.workbookId ?? null,
    worksheetId: lineage?.worksheetId ?? null,
    worksheetName: lineage?.worksheetName ?? null,
    rowCount: view.rowCount,
    columnCount: view.columns.length,
    emptyCellCount: scan.emptyCellCount,
    emptyRowCount: scan.emptyRowIndexes.length,
    emptyColumnCount: scan.emptyColumnIndexes.length,
    issues,
  }
}

export function assessDatasetViewQuality(
  input: SharedDatasetView,
): DatasetViewQualityResult {
  const accepted = acceptDatasetView(input)
  if (!accepted.ok) return accepted
  return { ok: true, quality: assessAcceptedDatasetView(accepted.value) }
}
