import type { ColumnKind } from '../types.ts'
import {
  acceptDatasetView,
  type DatasetViewServiceError,
  type SharedDatasetView,
} from './dataset-view.ts'
import { scanDatasetViewCells } from './scan.ts'

/**
 * Shared, read-only quality facts over the canonical dataset contract.
 *
 * The report names structural findings and the rule behind each one. It does
 * not score quality, infer real-world accuracy, recommend changes or inspect
 * workbook internals; those remain Batch 7 work. Empty cells and empty rows are
 * reported with source-row references when the Excel lineage provides them.
 */

export type DatasetViewQualityIssueCode =
  | 'empty-cells'
  | 'empty-rows'
  | 'empty-columns'
  | 'unparsed-values'

export interface DatasetViewQualityUnparsedExample {
  rowSource: number
  value: string
}

export interface DatasetViewQualityIssue {
  code: DatasetViewQualityIssueCode
  severity: 'info' | 'warning'
  message: string
  count: number
  /** 1-based working-row indexes, for row-scoped findings. */
  rowIndexes?: readonly number[]
  /** Source worksheet rows, when Excel lineage is present. */
  rowSources?: readonly number[]
  /** Stable column ids, for column-scoped findings. */
  columnIds?: readonly string[]
  /** Retained kind samples for `unparsed-values`. */
  examples?: readonly DatasetViewQualityUnparsedExample[]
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
  }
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
    })
  }

  if (scan.emptyRowIndexes.length > 0) {
    // A Set avoids repeated linear searches when mapping many empty rows back to
    // worksheet origins. The lookup remains linear overall for large sheets.
    const emptyRowIndexes = new Set(scan.emptyRowIndexes)
    const rowSources = lineage?.rowOrigins
      .filter((_, index) => emptyRowIndexes.has(index))
      .map((origin) => origin.row)
    issues.push({
      code: 'empty-rows',
      severity: 'info',
      message: `${scan.emptyRowIndexes.length} row(s) are completely empty.`,
      count: scan.emptyRowIndexes.length,
      rowIndexes: scan.emptyRowIndexes.map((index) => index + 1),
      ...(rowSources === undefined ? {} : { rowSources }),
    })
  }

  if (scan.emptyColumnIndexes.length > 0) {
    issues.push({
      code: 'empty-columns',
      severity: 'info',
      message: `${scan.emptyColumnIndexes.length} column(s) contain no values in the projected rows.`,
      count: scan.emptyColumnIndexes.length,
      columnIds: scan.emptyColumnIndexes.map((index) => columnIdAt(view.kinds, index)),
    })
  }

  for (const [index, kind] of view.kinds.entries()) {
    if (kind.unparsedCount > 0) {
      issues.push(unparsedIssue(kind, view.columns[index] ?? kind.columnId))
    }
  }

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
