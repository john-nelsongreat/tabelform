/**
 * B6.1 — Worksheet-scoped structural operations over an immutable Excel projection.
 *
 * Operations create derived DatasetView projections. They never rewrite the original
 * workbook package, formula text, tables, charts, defined names or source-file bytes.
 * Every surviving cell keeps its original worksheet coordinate.
 */
import { z } from 'zod'

import {
  createExcelCellSemanticsLookup,
  excelCellReference,
} from './model'
import type {
  ExcelProjectedCellSemantics,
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

const missingPolicySchema = z.enum([
  'blank-only',
  'blank-and-empty-string',
  'blank-empty-string-and-whitespace',
])
const formulaPolicySchema = z.enum(['exclude-formula-cells', 'include-cached-values'])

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
  z.object({
    type: z.literal('handleMissingValues'),
    columnIds: columnIdsSchema,
    missingPolicy: missingPolicySchema,
    formulaPolicy: formulaPolicySchema,
    action: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('drop-rows'), match: z.enum(['any', 'all']) }).strict(),
      z.object({ kind: z.literal('fill'), value: z.string().min(1).max(32_767) }).strict(),
    ]),
  }).strict(),
  z.object({
    type: z.literal('removeDuplicates'),
    columnIds: columnIdsSchema,
    keep: z.enum(['first', 'last']),
    caseSensitive: z.boolean(),
    trimValues: z.boolean(),
    formulaPolicy: formulaPolicySchema,
  }).strict(),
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
  | 'cell-semantics-incomplete'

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
  cellsAffected: number
  missingCellsDetected: number
  filledCells: number
  duplicatesRemoved: number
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
    || new Set(projection.formulaCellAddresses).size !== projection.formulaCellAddresses.length
    || new Set(projection.emptyStringCellAddresses).size !== projection.emptyStringCellAddresses.length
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
  const structural = operation.type === 'selectRows'
    || operation.type === 'removeRows'
    || operation.type === 'selectColumns'
    || operation.type === 'removeColumns'
    || operation.type === 'reorderRows'
    || operation.type === 'reorderColumns'
    || operation.type === 'removeDuplicates'
    || (operation.type === 'handleMissingValues' && operation.action.kind === 'drop-rows')
  let includesFormulaCachedValues = false
  if (operation.type === 'handleMissingValues') {
    includesFormulaCachedValues = operation.formulaPolicy === 'include-cached-values'
  } else if (operation.type === 'removeDuplicates') {
    includesFormulaCachedValues = operation.formulaPolicy === 'include-cached-values'
  }

  const formulasPresent = workbook.fidelity.some(
    (record) => record.feature === 'formulas'
      && record.affectedPartPaths.includes(worksheet.partPath),
  )
  const chartsPresent = worksheet.drawingPartPaths.length > 0
  const namesPresent = workbook.definedNames.some(
    (definedName) => definedName.scopeSheetId === worksheet.id
      || definedName.formulaText.toLocaleLowerCase('en-US').includes(
        worksheet.name.toLocaleLowerCase('en-US') + '!',
      ),
  )

  if ((structural || includesFormulaCachedValues) && formulasPresent) {
    warnings.push(
      includesFormulaCachedValues
        ? 'Formula cached values were included in this derived operation. Formula expressions remain unchanged in the original workbook.'
        : 'This source worksheet contains formula cells. The derived row/column layout does not rewrite formula expressions or cached values.',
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

function isMissingCell(
  cell: ExcelProjectedCellSemantics,
  policy: z.infer<typeof missingPolicySchema>,
  formulaPolicy: z.infer<typeof formulaPolicySchema>,
): boolean {
  if (cell.formula && formulaPolicy === 'exclude-formula-cells') return false
  if (cell.valueKind === 'blank') return true
  if (cell.valueKind === 'empty-string') return policy !== 'blank-only'
  if (cell.valueKind === 'whitespace') return policy === 'blank-empty-string-and-whitespace'
  return false
}

function missingSemanticsError(): ExcelWorksheetOperationResult {
  return failure(
    'cell-semantics-incomplete',
    'This worksheet does not have a complete blank/empty-string/formula index. Reinspect the original workbook before running missing-value or duplicate operations.',
  )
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
  if (
    (parsed.data.type === 'handleMissingValues' || parsed.data.type === 'removeDuplicates')
    && !projection.cellSemanticsComplete
  ) {
    return missingSemanticsError()
  }

  const currentRows = projection.rowOrigins.map((origin) => origin.row)
  const currentColumnIds = projection.view.kinds.map((kind) => kind.columnId)
  const cellSemanticsAt = createExcelCellSemanticsLookup(projection)
  const rowsBefore = currentRows.length
  const columnsBefore = currentColumnIds.length
  let next = projection
  let rowsAffected = 0
  let columnsAffected = 0
  let cellsAffected = 0
  let missingCellsDetected = 0
  let filledCells = 0
  let duplicatesRemoved = 0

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

    case 'handleMissingValues': {
      const operation = parsed.data
      const indexes = operation.columnIds.map((id) => currentColumnIds.indexOf(id))
      if (indexes.some((index) => index < 0)) {
        return failure('unknown-column', 'One or more missing-value columns no longer belong to this worksheet projection.')
      }
      columnsAffected = indexes.length

      if (operation.action.kind === 'drop-rows') {
        const keepIndexes: number[] = []
        for (let rowIndex = 0; rowIndex < rowsBefore; rowIndex += 1) {
          const missing = indexes.map((columnIndex) => isMissingCell(
            cellSemanticsAt(rowIndex, columnIndex),
            operation.missingPolicy,
            operation.formulaPolicy,
          ))
          missingCellsDetected += missing.filter(Boolean).length
          const shouldDrop = operation.action.match === 'any'
            ? missing.some(Boolean)
            : missing.every(Boolean)
          if (shouldDrop) rowsAffected += 1
          else keepIndexes.push(rowIndex)
        }
        if (keepIndexes.length === 0) {
          return failure('empty-result', 'Missing-value removal must leave at least one data row.')
        }
        next = withRows(projection, keepIndexes)
      } else {
        const rows = projection.view.rows.map((row) => [...row])
        const formulaAddresses = new Set(projection.formulaCellAddresses)
        const emptyStringAddresses = new Set(projection.emptyStringCellAddresses)
        const affectedRows = new Set<number>()
        for (let rowIndex = 0; rowIndex < rowsBefore; rowIndex += 1) {
          for (const columnIndex of indexes) {
            if (!isMissingCell(
              cellSemanticsAt(rowIndex, columnIndex),
              operation.missingPolicy,
              operation.formulaPolicy,
            )) continue
            rows[rowIndex]![columnIndex] = operation.action.value
            const origin = projection.cellOrigins[rowIndex]![columnIndex]!
            const reference = excelCellReference(origin.row, origin.column)
            formulaAddresses.delete(reference)
            emptyStringAddresses.delete(reference)
            cellsAffected += 1
            missingCellsDetected += 1
            affectedRows.add(rowIndex)
          }
        }
        filledCells = cellsAffected
        rowsAffected = affectedRows.size
        next = {
          ...projection,
          view: { ...projection.view, rows },
          formulaCellAddresses: [...formulaAddresses],
          emptyStringCellAddresses: [...emptyStringAddresses],
        }
      }
      break
    }

    case 'removeDuplicates': {
      const operation = parsed.data
      const indexes = operation.columnIds.map((id) => currentColumnIds.indexOf(id))
      if (indexes.some((index) => index < 0)) {
        return failure('unknown-column', 'One or more duplicate-key columns no longer belong to this worksheet projection.')
      }
      columnsAffected = indexes.length
      const keyForRow = (rowIndex: number): string | null => {
        const tokens: string[] = []
        for (const columnIndex of indexes) {
          const semantics = cellSemanticsAt(rowIndex, columnIndex)
          if (semantics.formula && operation.formulaPolicy === 'exclude-formula-cells') {
            return null
          }
          const value = projection.view.rows[rowIndex]![columnIndex] ?? ''
          let token: string
          if (semantics.valueKind !== 'value') {
            token = 'missing:' + semantics.valueKind
          } else {
            let normalized = operation.trimValues ? value.trim() : value
            if (!operation.caseSensitive) normalized = normalized.toLocaleLowerCase('en-US')
            token = 'value:' + normalized
          }
          if (semantics.formula) token = 'formula:' + token
          tokens.push(token)
        }
        return JSON.stringify(tokens)
      }

      const seen = new Set<string>()
      const keepIndexes: number[] = []
      const orderedIndexes = operation.keep === 'first'
        ? Array.from({ length: rowsBefore }, (_, index) => index)
        : Array.from({ length: rowsBefore }, (_, index) => rowsBefore - index - 1)
      for (const rowIndex of orderedIndexes) {
        const key = keyForRow(rowIndex)
        if (key === null || !seen.has(key)) {
          if (key !== null) seen.add(key)
          keepIndexes.push(rowIndex)
        }
      }
      if (operation.keep === 'last') keepIndexes.reverse()
      duplicatesRemoved = rowsBefore - keepIndexes.length
      rowsAffected = duplicatesRemoved
      next = withRows(projection, keepIndexes)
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
      cellsAffected,
      missingCellsDetected,
      filledCells,
      duplicatesRemoved,
      warnings,
    },
  }
}


export interface ExcelWorksheetOperationPreview {
  operation: ExcelWorksheetOperation
  sourceRevision: number
  candidateProjection: ExcelWorksheetDatasetProjection
  report: ExcelWorksheetOperationReport
  requiresConfirmation: boolean
}

export type ExcelWorksheetOperationPreviewResult =
  | { ok: true; preview: ExcelWorksheetOperationPreview }
  | { ok: false; errors: readonly ExcelWorksheetOperationError[] }

export function isDestructiveExcelWorksheetOperation(
  operation: ExcelWorksheetOperation,
): boolean {
  return operation.type === 'selectRows'
    || operation.type === 'removeRows'
    || operation.type === 'selectColumns'
    || operation.type === 'removeColumns'
    || operation.type === 'removeDuplicates'
    || (operation.type === 'handleMissingValues' && operation.action.kind === 'drop-rows')
}

/**
 * Produce a candidate projection without changing the supplied projection.
 * B6.5's workspace must require explicit confirmation before adopting a plan
 * whose requiresConfirmation flag is true.
 */
export function previewExcelWorksheetOperation(
  projection: ExcelWorksheetDatasetProjection,
  operation: unknown,
  workbook: ExcelWorkbook,
  worksheet: ExcelWorksheet,
): ExcelWorksheetOperationPreviewResult {
  const parsed = excelWorksheetOperationSchema.safeParse(operation)
  if (!parsed.success) {
    return {
      ok: false,
      errors: [{ code: 'invalid-operation', message: 'The worksheet operation is invalid. Review its parameters and try again.' }],
    }
  }
  const result = applyExcelWorksheetOperation(projection, parsed.data, workbook, worksheet)
  if (!result.ok) return result
  return {
    ok: true,
    preview: {
      operation: parsed.data,
      sourceRevision: projection.view.provenance.revision,
      candidateProjection: result.projection,
      report: result.report,
      requiresConfirmation: isDestructiveExcelWorksheetOperation(parsed.data),
    },
  }
}
