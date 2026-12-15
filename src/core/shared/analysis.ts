import type {
  Column,
  ColumnKindSource,
  DatasetView,
  LogicalKind,
} from '../types.ts'
import {
  acceptDatasetView,
  type DatasetViewServiceError,
  type SharedDatasetView,
} from './dataset-view.ts'
import { summarizeFormulaLike, type FormulaSummary } from './formula-like.ts'
import { scanDatasetViewCells } from './scan.ts'

/**
 * Shared analysis summary over the canonical dataset contract.
 *
 * This is deliberately a bounded structural/profile summary, not the Batch 7
 * data-quality rule set or the Batch 9 statistical engine. It gives both CSV and
 * Excel views one parser-neutral analysis entry point and preserves the view's
 * dataset/worksheet identity and source-row references in formula examples.
 */

export interface DatasetViewColumnAnalysis {
  columnId: string
  displayName: string
  kind: LogicalKind
  kindSource: ColumnKindSource
  emptyCount: number
  unparsedCount: number
  sampleUnparsedCount: number
}

export interface DatasetViewAnalysis {
  datasetId: string
  workspace: 'csv' | 'excel'
  fileName: string
  revision: number
  workbookId: string | null
  worksheetId: string | null
  worksheetName: string | null
  rowCount: number
  columnCount: number
  emptyCellCount: number
  emptyHeaderCount: number
  nonAsciiCellCount: number
  formula: FormulaSummary
  columns: readonly DatasetViewColumnAnalysis[]
}

export type DatasetViewAnalysisResult =
  | { ok: true; analysis: DatasetViewAnalysis }
  | { ok: false; errors: readonly DatasetViewServiceError[] }

function columnsFor(view: DatasetView): Column[] {
  return view.columns.map((displayName, index) => {
    const kind = view.kinds[index]
    return {
      id: kind?.columnId ?? `col${index + 1}`,
      name: displayName.trim(),
      occurrence: 1,
      rawHeader: displayName,
      synthetic: false,
    }
  })
}

function analyzeAcceptedDatasetView(input: SharedDatasetView): DatasetViewAnalysis {
  const { view, lineage } = input
  const scan = scanDatasetViewCells(view)
  const columns = columnsFor(view)
  const rowSources = lineage?.rowOrigins.map((origin) => origin.row)
  const formula =
    rowSources === undefined
      ? summarizeFormulaLike(view.columns, view.rows, columns)
      : summarizeFormulaLike(view.columns, view.rows, columns, rowSources)

  return {
    datasetId: view.id,
    workspace: view.provenance.workspace,
    fileName: view.provenance.fileName,
    revision: view.provenance.revision,
    workbookId: lineage?.workbookId ?? null,
    worksheetId: lineage?.worksheetId ?? null,
    worksheetName: lineage?.worksheetName ?? null,
    rowCount: view.rowCount,
    columnCount: view.columns.length,
    emptyCellCount: scan.emptyCellCount,
    emptyHeaderCount: scan.emptyHeaderCount,
    nonAsciiCellCount: scan.nonAsciiCellCount,
    formula,
    columns: view.kinds.map((kind, index) => ({
      columnId: kind.columnId,
      displayName: view.columns[index] ?? '',
      kind: kind.kind,
      kindSource: kind.source,
      emptyCount: scan.columnEmptyCounts[index] ?? 0,
      unparsedCount: kind.unparsedCount,
      sampleUnparsedCount: kind.sampleUnparsed.length,
    })),
  }
}

export function analyzeDatasetView(input: SharedDatasetView): DatasetViewAnalysisResult {
  const accepted = acceptDatasetView(input)
  if (!accepted.ok) return accepted
  return { ok: true, analysis: analyzeAcceptedDatasetView(accepted.value) }
}
