/**
 * B6.1 — Worksheet-scoped structural operations over an immutable Excel projection.
 *
 * Operations create derived DatasetView projections. They never rewrite the original
 * workbook package, formula text, tables, charts, defined names or source-file bytes.
 * Every surviving cell keeps its original worksheet coordinate.
 */
import { z } from 'zod'

import type {
  ExcelWorkbook,
  ExcelWorksheet,
  ExcelWorksheetDatasetProjection,
} from './model'

const sourceRowsSchema = z.array(
  z.number().int().positive().max(1_048_576),
).min(1).max(1_048_575).refine(
  (rows) => new Set(rows).size === rows.length,
  'Source row coordinates must be unique.',
)

const columnIdsSchema = z.array(
  z.string().min(1).max(128),
).min(1).max(16_384).refine(
  (ids) => new Set(ids).size === ids.length,
  'Column identities must be unique.',
)

export const excelWorksheetOperationSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('selectRows'), sourceRows: sourceRowsSchema }).strict(),
  z.object({ type: z.literal('removeRows'), sourceRows: sourceRowsSchema }).strict(),
  z.object({ type: z.literal('selectColumns'), columnIds: columnIdsSchema }).strict(),
  z.object({ type: z.literal('removeColumns'), columnIds: columnIdsSchema }).strict(),
  z.object({
    type: z.literal('renameColumn'),
    columnId: z.string().min(1).max(128),
    name: z.string().trim().min(1).max(255),
  }).strict(),
  z.object({ type: z.literal('reorderRows'), sourceRows: sourceRowsSchema }).strict(),
  z.object({ type: z.literal('reorderColumns'), columnIds: columnIdsSchema }).strict(),
])

export type ExcelWorksheetOperation = z.infer<typeof excelWorksheetOperationSchema>

export type ExcelWorksheetOperationErrorCode =
  | 'invalid-operation'
  | 'invalid-projection'
  | 'workbook-mismatch'
  | 'worksheet-mismatch'
  | 'unknown-row'
  | 'unknown-column'
  | 'empty-result'
  | 'invalid-reorder'
  | 'duplicate-column-name'

export interface ExcelWorksheetOperationError {
  code: ExcelWorksheetOperationErrorCode
  message: string
}

export interface ExcelWorksheetOperationReport {
  type: ExcelWorksheetOperation['type']
  rowsBefore: number
  rowsAfter: number
  columnsBefore: number
  columnsAfter: number
  rowsRemoved: number
  columnsRemoved: number
  rowsAffected: number
  columnsAffected: number
  warnings: readonly string[]
}

export type ExcelWorksheetOperationResult =
  | {
      ok: true
      projection: ExcelWorksheetDatasetProjection
      report: ExcelWorksheetOperationReport
    }
  | {
      ok: false
      errors: readonly ExcelWorksheetOperationError[]
    }

const IMMUTABLE_SOURCE_WARNING =
  'This operation changes only a derived worksheet dataset. The original XLSX bytes and workbook-level formulas, tables, charts and defined names are not rewritten.'

function failure(
  code: ExcelWorksheetOperationErrorCode,
  message: string,
): ExcelWorksheetOperationResult {
  return { ok: false, errors: [{ code, message }] }
}

function validateProjection(
  projection: ExcelWorksheetDatasetProjection,
  workbook: ExcelWorkbook,
  worksheet: ExcelWorksheet,
): ExcelWorksheetOperationError | null {
  const columnCount = projection.view.columns.length
  const rowCount = projection.view.rows.length

  if (
    projection.view.provenance.workspace !== 'excel'
    || projection.view.rowCount !== rowCount
    || projection.view.kinds.length !== columnCount
    || projection.columnOrigins.length !== columnCount
    || projection.rowOrigins.length !== rowCount
    || projection.cellOrigins.length !== rowCount
    || projection.view.rows.some((row) => row.length !== columnCount)
    || projection.cellOrigins.some((row) => row.length !== columnCount)
  ) {
    return {
      code: 'invalid-projection',
      message: 'The worksheet projection has inconsistent rows, columns, kinds or source-coordinate maps.',
    }
  }

  if (projection.workbookId !== workbook.id) {
    return {
      code: 'workbook-mismatch',
      message: 'The worksheet projection does not belong to the supplied workbook.',
    }
  }

  if (
    projection.worksheetId !== worksheet.id
    || projection.worksheetName !== worksheet.name
    || worksheet.workbookId !== workbook.id
    || !workbook.sheetIds.includes(worksheet.id)
  ) {
    return {
      code: 'worksheet-mismatch',
      message: 'The worksheet projection and workbook metadata do not identify the same worksheet.',
    }
  }

  if (
    projection.columnOrigins.some((origin) => origin.sheetId !== worksheet.id)
    || projection.rowOrigins.some((origin) => origin.sheetId !== worksheet.id)
    || projection.cellOrigins.some((row) => row.some((origin) => origin.sheetId !== worksheet.id))
  ) {
    return {
      code: 'invalid-projection',
      message: 'Every source-coordinate reference must belong to the projected worksheet.',
    }
  }

  const columnIds = projection.view.kinds.map((kind) => kind.columnId)
  if (new Set(columnIds).size !== columnIds.length) {
    return {
      code: 'invalid-projection',
      message: 'The worksheet projection contains duplicate column identities.',
    }
  }

  const sourceRows = projection.rowOrigins.map((origin) => origin.row)
  if (new Set(sourceRows).size !== sourceRows.length) {
    return {
      code: 'invalid-projection',
      message: 'The worksheet projection contains duplicate source row coordinates.',
    }
  }

  return null
}

function impactWarnings(
  operation: ExcelWorksheetOperation,
  workbook: ExcelWorkbook,
  worksheet: ExcelWorksheet,
): string[] {
  const warnings = [IMMUTABLE_SOURCE_WARNING]
  const structural = operation.type !== 'renameColumn'

  const formulasPresent = workbook.fidelity.some(
    (record) => record.feature === 'formulas'
      && record.affectedPartPaths.includes(worksheet.partPath),
  )
  const chartsPresent = worksheet.drawingPartPaths.length > 0
    || workbook.fidelity.some(
      (record) => record.feature === 'charts'
        && record.affectedPartPaths.length > 0,
    )
  const namesPresent = workbook.definedNames.some(
    (definedName) => definedName.scopeSheetId === worksheet.id
      || definedName.formulaText.toLocaleLowerCase('en-US').includes(
        worksheet.name.toLocaleLowerCase('en-US') + '!',
      ),
  )

  if (structural && formulasPresent) {
    warnings.push(
      'This source worksheet contains formula cells. The derived row/column layout does not rewrite formula expressions or cached values.',
    )
  }
  if (worksheet.tableNames.length > 0) {
    warnings.push(
      'This source worksheet contains Excel tables. Their original table ranges and structured references remain unchanged in the source workbook.',
    )
  }
  if (structural && chartsPresent) {
    warnings.push(
      'This source worksheet has drawing or chart relationships. Their original ranges and references are not adjusted in the derived dataset.',
    )
  }
  if (structural && namesPresent) {
    warnings.push(
      'Workbook defined names reference this worksheet. Their original formulas and ranges are not adjusted in the derived dataset.',
    )
  }
  if (structural && worksheet.mergedRanges.length > 0) {
    warnings.push(
      'This source worksheet contains merged cells. The derived tabular projection does not rewrite merged-range definitions.',
    )
  }

  return warnings
}

function withRows(
  projection: ExcelWorksheetDatasetProjection,
  indexes: readonly number[],
): ExcelWorksheetDatasetProjection {
  const rows = indexes.map((index) => [...projection.view.rows[index]!])
  return {
    ...projection,
    view: {
      ...projection.view,
      rows,
      rowCount: rows.length,
    },
    rowOrigins: indexes.map((index) => projection.rowOrigins[index]!),
    cellOrigins: indexes.map((index) => projection.cellOrigins[index]!),
  }
}

function withColumns(
  projection: ExcelWorksheetDatasetProjection,
  indexes: readonly number[],
): ExcelWorksheetDatasetProjection {
  return {
    ...projection,
    view: {
      ...projection.view,
      columns: indexes.map((index) => projection.view.columns[index]!),
      kinds: indexes.map((index) => projection.view.kinds[index]!),
      rows: projection.view.rows.map((row) => indexes.map((index) => row[index]!)),
    },
    columnOrigins: indexes.map((index) => projection.columnOrigins[index]!),
    cellOrigins: projection.cellOrigins.map((row) => indexes.map((index) => row[index]!)),
  }
}

function permutationIndexes<T>(
  requested: readonly T[],
  current: readonly T[],
): number[] | null {
  if (requested.length !== current.length) return null
  const indexes = new Map(current.map((value, index) => [value, index]))
  const result: number[] = []
  for (const value of requested) {
    const index = indexes.get(value)
    if (index === undefined) return null
    result.push(index)
  }
  return new Set(result).size === current.length ? result : null
}

/**
 * Apply one validated structural operation without mutating the input projection.
 * Selection preserves current order; explicit reorder operations control ordering.
 */
export function applyExcelWorksheetOperation(
  projection: ExcelWorksheetDatasetProjection,
  operation: unknown,
  workbook: ExcelWorkbook,
  worksheet: ExcelWorksheet,
): ExcelWorksheetOperationResult {
  const parsed = excelWorksheetOperationSchema.safeParse(operation)
  if (!parsed.success) {
    return failure('invalid-operation', 'The worksheet operation is invalid. Review its selected rows or columns and try again.')
  }

  const validationError = validateProjection(projection, workbook, worksheet)
  if (validationError !== null) return { ok: false, errors: [validationError] }

  const currentRows = projection.rowOrigins.map((origin) => origin.row)
  const currentColumnIds = projection.view.kinds.map((kind) => kind.columnId)
  const rowsBefore = currentRows.length
  const columnsBefore = currentColumnIds.length
  let next = projection
  let rowsAffected = 0
  let columnsAffected = 0

  switch (parsed.data.type) {
    case 'selectRows': {
      const selected = new Set(parsed.data.sourceRows)
      if (parsed.data.sourceRows.some((row) => !currentRows.includes(row))) {
        return failure('unknown-row', 'One or more selected rows no longer belong to this worksheet projection.')
      }
      const indexes = currentRows.flatMap((row, index) => selected.has(row) ? [index] : [])
      next = withRows(projection, indexes)
      rowsAffected = indexes.length
      break
    }

    case 'removeRows': {
      const removed = new Set(parsed.data.sourceRows)
      if (parsed.data.sourceRows.some((row) => !currentRows.includes(row))) {
        return failure('unknown-row', 'One or more rows selected for removal no longer belong to this worksheet projection.')
      }
      const indexes = currentRows.flatMap((row, index) => removed.has(row) ? [] : [index])
      if (indexes.length === 0) {
        return failure('empty-result', 'A worksheet operation must leave at least one data row. Select a smaller set of rows to remove.')
      }
      next = withRows(projection, indexes)
      rowsAffected = removed.size
      break
    }

    case 'selectColumns': {
      if (parsed.data.columnIds.some((id) => !currentColumnIds.includes(id))) {
        return failure('unknown-column', 'One or more selected columns no longer belong to this worksheet projection.')
      }
      const selected = new Set(parsed.data.columnIds)
      const indexes = currentColumnIds.flatMap((id, index) => selected.has(id) ? [index] : [])
      next = withColumns(projection, indexes)
      columnsAffected = indexes.length
      break
    }

    case 'removeColumns': {
      const removed = new Set(parsed.data.columnIds)
      if (parsed.data.columnIds.some((id) => !currentColumnIds.includes(id))) {
        return failure('unknown-column', 'One or more columns selected for removal no longer belong to this worksheet projection.')
      }
      const indexes = currentColumnIds.flatMap((id, index) => removed.has(id) ? [] : [index])
      if (indexes.length === 0) {
        return failure('empty-result', 'A worksheet operation must leave at least one column. Select fewer columns to remove.')
      }
      next = withColumns(projection, indexes)
      columnsAffected = removed.size
      break
    }

    case 'renameColumn': {
      const index = currentColumnIds.indexOf(parsed.data.columnId)
      if (index < 0) {
        return failure('unknown-column', 'The column selected for renaming no longer belongs to this worksheet projection.')
      }
      const name = parsed.data.name.trim()
      if (projection.view.columns.some((column, columnIndex) => columnIndex !== index && column === name)) {
        return failure('duplicate-column-name', 'Another column already uses this display name. Choose a unique name.')
      }
      const columns = [...projection.view.columns]
      columns[index] = name
      next = { ...projection, view: { ...projection.view, columns } }
      columnsAffected = 1
      break
    }

    case 'reorderRows': {
      const indexes = permutationIndexes(parsed.data.sourceRows, currentRows)
      if (indexes === null) {
        return failure('invalid-reorder', 'Reordering rows must include every current source row exactly once.')
      }
      next = withRows(projection, indexes)
      rowsAffected = rowsBefore
      break
    }

    case 'reorderColumns': {
      const indexes = permutationIndexes(parsed.data.columnIds, currentColumnIds)
      if (indexes === null) {
        return failure('invalid-reorder', 'Reordering columns must include every current column exactly once.')
      }
      next = withColumns(projection, indexes)
      columnsAffected = columnsBefore
      break
    }
  }

  const warnings = impactWarnings(parsed.data, workbook, worksheet)
  return {
    ok: true,
    projection: next,
    report: {
      type: parsed.data.type,
      rowsBefore,
      rowsAfter: next.view.rows.length,
      columnsBefore,
      columnsAfter: next.view.columns.length,
      rowsRemoved: Math.max(0, rowsBefore - next.view.rows.length),
      columnsRemoved: Math.max(0, columnsBefore - next.view.columns.length),
      rowsAffected,
      columnsAffected,
      warnings,
    },
  }
}
