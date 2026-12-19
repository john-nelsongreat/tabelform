import type { DatasetViewServiceError, SharedDatasetView } from './dataset-view.ts'
import { acceptDatasetView } from './dataset-view.ts'

export const MAX_QUALITY_UNIQUENESS_SAMPLE_ROWS = 5_000

export interface QualityDimension {
  id: 'completeness' | 'uniqueness' | 'validity' | 'consistency' | 'structural-integrity'
  label: string
  score: number | null
  numerator: number | null
  denominator: number | null
  sampled: boolean
  sampleSize: number | null
  explanation: string
}

export interface DatasetQualityDimensions {
  datasetId: string
  workspace: 'csv' | 'excel'
  workbookId: string | null
  worksheetId: string | null
  worksheetName: string | null
  rowCount: number
  columnCount: number
  dimensions: readonly QualityDimension[]
}

export type DatasetQualityDimensionsResult =
  | { ok: true; quality: DatasetQualityDimensions }
  | { ok: false; errors: readonly DatasetViewServiceError[] }

function percentage(numerator: number, denominator: number): number | null {
  if (denominator === 0) return null
  return Math.round((numerator / denominator) * 1_000) / 10
}

function makeDimension(
  id: QualityDimension['id'],
  label: string,
  numerator: number,
  denominator: number,
  explanation: string,
  options: { sampled?: boolean; sampleSize?: number } = {},
): QualityDimension {
  return {
    id, label, score: percentage(numerator, denominator), numerator, denominator,
    sampled: options.sampled ?? false, sampleSize: options.sampleSize ?? null, explanation,
  }
}

function sampleRows(rows: readonly (readonly string[])[]): readonly (readonly string[])[] {
  if (rows.length <= MAX_QUALITY_UNIQUENESS_SAMPLE_ROWS) return rows
  const selected: (readonly string[])[] = []
  for (let index = 0; index < MAX_QUALITY_UNIQUENESS_SAMPLE_ROWS; index += 1) {
    selected.push(rows[Math.floor((index * rows.length) / MAX_QUALITY_UNIQUENESS_SAMPLE_ROWS)]!)
  }
  return selected
}

/**
 * Five independent indicators with explicit evidence boundaries.
 * Validity uses declared logical kinds; consistency measures declared schema
 * coverage. Neither claims real-world accuracy or external semantic agreement.
 */
export function measureDatasetQualityDimensions(
  input: SharedDatasetView,
): DatasetQualityDimensionsResult {
  const accepted = acceptDatasetView(input)
  if (!accepted.ok) return accepted

  const { view, lineage } = accepted.value
  const totalCells = view.rowCount * view.columns.length
  let nonEmptyCells = 0
  let declaredNonEmptyCells = 0
  let declaredUnparsedCells = 0
  let structurallyValidRows = 0

  for (const row of view.rows) {
    if (row.length === view.columns.length) structurallyValidRows += 1
    for (let columnIndex = 0; columnIndex < row.length; columnIndex += 1) {
      const value = row[columnIndex] ?? ''
      if (value === '') continue
      nonEmptyCells += 1
      const kind = view.kinds[columnIndex]
      if (kind !== undefined && kind.source !== 'unspecified') declaredNonEmptyCells += 1
    }
  }

  for (let columnIndex = 0; columnIndex < view.kinds.length; columnIndex += 1) {
    const kind = view.kinds[columnIndex]!
    if (kind.source === 'unspecified') continue
    const nonEmptyInColumn = view.rows.reduce(
      (count, row) => count + (row[columnIndex] !== undefined && row[columnIndex] !== '' ? 1 : 0),
      0,
    )
    declaredUnparsedCells += Math.min(kind.unparsedCount, nonEmptyInColumn)
  }

  const sampledRows = sampleRows(view.rows)
  const nonEmptySample = sampledRows.filter((row) => row.some((value) => value !== ''))
  const uniqueSampleRows = new Set(nonEmptySample.map((row) => JSON.stringify(row))).size
  const validDeclaredCells = Math.max(0, declaredNonEmptyCells - declaredUnparsedCells)
  const declaredColumnCount = view.kinds.filter((kind) => kind.source !== 'unspecified').length

  return {
    ok: true,
    quality: {
      datasetId: view.id,
      workspace: view.provenance.workspace,
      workbookId: lineage?.workbookId ?? null,
      worksheetId: lineage?.worksheetId ?? null,
      worksheetName: lineage?.worksheetName ?? null,
      rowCount: view.rowCount,
      columnCount: view.columns.length,
      dimensions: [
        makeDimension('completeness', 'Completeness', nonEmptyCells, totalCells,
          'Non-empty projected cells divided by all projected cells. Only the empty string is missing; whitespace remains a value.'),
        makeDimension('uniqueness', 'Whole-row uniqueness', uniqueSampleRows, nonEmptySample.length,
          'Distinct non-empty whole rows divided by sampled non-empty rows. This is not a claim that any individual column is a unique key.',
          { sampled: view.rowCount > MAX_QUALITY_UNIQUENESS_SAMPLE_ROWS, sampleSize: sampledRows.length }),
        makeDimension('validity', 'Declared-kind validity', validDeclaredCells, declaredNonEmptyCells,
          'Non-empty cells matching their declared logical kind divided by non-empty cells in declared-kind columns. Unspecified columns are excluded; this does not establish real-world accuracy.'),
        makeDimension('consistency', 'Declared-schema coverage', declaredColumnCount, view.columns.length,
          'Columns with a user-declared or workbook-format logical kind divided by all columns. This measures schema coverage, not external semantic agreement.'),
        makeDimension('structural-integrity', 'Projected row structure', structurallyValidRows, view.rowCount,
          'Rows with exactly the projected column count divided by all rows. This verifies the shared view shape, not unprojected source-workbook structure.'),
      ],
    },
  }
}
