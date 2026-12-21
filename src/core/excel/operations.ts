/**
 * B6.1 — Worksheet-scoped structural operations over an immutable Excel projection.
 *
 * Operations create derived DatasetView projections. They never rewrite the original
 * workbook package, formula text, tables, charts, defined names or source-file bytes.
 * Every surviving cell keeps its original worksheet coordinate.
 */
import { z } from 'zod'
import { compileExpression, evaluateExpression, expressionValueToCell } from '../shared/expression.ts'
import type { ExpressionDataType } from '../shared/expression.ts'

import {
  createExcelCellSemanticsLookup,
  excelCellReference,
} from './model'
import type { ColumnKind } from '../types'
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
    type: z.literal('filterRows'),
    conditions: z.array(z.object({ columnId: z.string().min(1).max(128), condition: z.object({
      kind: z.enum(['equals', 'not-equals', 'contains', 'starts-with', 'ends-with', 'greater-than', 'greater-or-equal', 'less-than', 'less-or-equal', 'is-blank', 'is-not-blank', 'is-empty-string', 'is-whitespace']),
      value: z.string().max(1000).optional(),
      dataType: z.enum(['text', 'number', 'date', 'boolean']).optional(),
      caseSensitive: z.boolean().optional(),
      trimValues: z.boolean().optional(),
    }).strict().superRefine((condition, context) => {
      if (!['is-blank', 'is-not-blank', 'is-empty-string', 'is-whitespace'].includes(condition.kind) && condition.value === undefined) {
        context.addIssue({ code: 'custom', path: ['value'], message: 'A comparison value is required for this condition.' })
      }
    }) })).min(1).max(16),
    match: z.enum(['all', 'any']).optional(),
    formulaPolicy: formulaPolicySchema,
    keepMatches: z.boolean(),
  }).strict(),
  z.object({
    type: z.literal('sortRows'),
    formulaPolicy: formulaPolicySchema,
    keys: z.array(z.object({
      columnId: z.string().min(1).max(128),
      direction: z.enum(['ascending', 'descending']),
      dataType: z.enum(['text', 'number', 'date', 'boolean']),
      caseSensitive: z.boolean(),
      empty: z.enum(['first', 'last']),
    }).strict()).min(1).max(32).refine((keys) => new Set(keys.map((key) => key.columnId)).size === keys.length),
  }).strict(),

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
  z.object({
    type: z.literal('convertColumn'),
    columnId: z.string().min(1).max(128),
    targetKind: z.enum(['text', 'identifier', 'numeric', 'date', 'boolean']),
    formulaPolicy: formulaPolicySchema,
    onInvalid: z.enum(['keep-original', 'fail']),
    decimalSeparator: z.enum(['.', ',']).optional().default('.'),
    groupSeparator: z.enum([',', '.', ' ', '_']).nullable().optional().default(null),
    dateOrder: z.enum(['ymd', 'mdy', 'dmy']).optional().default('ymd'),
    allowExcelSerial: z.boolean().optional().default(false),
  }).strict(),
  z.object({
    type: z.literal('transformText'),
    columnIds: columnIdsSchema,
    formulaPolicy: formulaPolicySchema,
    action: z.discriminatedUnion('kind', [
      z.object({
        kind: z.literal('trim'),
        mode: z.enum(['both', 'start', 'end']),
        collapseWhitespace: z.boolean(),
      }).strict(),
      z.object({ kind: z.literal('case'), mode: z.enum(['upper', 'lower', 'title']) }).strict(),
      z.object({
        kind: z.literal('replace'),
        find: z.string().min(1).max(1_000),
        replace: z.string().max(32_767),
        caseSensitive: z.boolean(),
        replaceAll: z.boolean(),
      }).strict(),
    ]),
  }).strict(),
  z.object({
    type: z.literal('conditionalTransform'),
    columnId: z.string().min(1).max(128),
    formulaPolicy: formulaPolicySchema,
    condition: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('equals'), value: z.string(), caseSensitive: z.boolean() }).strict(),
      z.object({ kind: z.literal('contains'), value: z.string().min(1), caseSensitive: z.boolean() }).strict(),
      z.object({ kind: z.literal('starts-with'), value: z.string().min(1), caseSensitive: z.boolean() }).strict(),
      z.object({ kind: z.literal('ends-with'), value: z.string().min(1), caseSensitive: z.boolean() }).strict(),
      z.object({ kind: z.literal('is-blank') }).strict(),
      z.object({ kind: z.literal('is-empty-string') }).strict(),
      z.object({ kind: z.literal('is-whitespace') }).strict(),
    ]),
    action: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('set-value'), value: z.string().max(32_767) }).strict(),
      z.object({
        kind: z.literal('replace-text'),
        find: z.string().min(1).max(1_000),
        replace: z.string().max(32_767),
        caseSensitive: z.boolean(),
        replaceAll: z.boolean(),
      }).strict(),
    ]),
  }).strict(),
  z.object({
    type: z.literal('splitColumn'),
    columnId: z.string().min(1).max(128),
    delimiter: z.string().min(1).max(128),
    outputColumnNames: z.array(z.string().trim().min(1).max(255)).min(2).max(50)
      .refine((names) => new Set(names.map((name) => name.toLocaleLowerCase('en-US'))).size === names.length),
    remainder: z.enum(['last', 'discard']),
    keepSourceColumn: z.boolean(),
    formulaPolicy: formulaPolicySchema,
  }).strict(),
  z.object({
    type: z.literal('addCalculatedColumn'),
    outputColumnName: z.string().trim().min(1).max(255),
    expression: z.string().trim().min(1).max(1000),
    formulaPolicy: formulaPolicySchema,
  }).strict(),
  z.object({
    type: z.literal('combineColumns'),
    columnIds: z.array(z.string().min(1).max(128)).min(2).max(16_384)
      .refine((ids) => new Set(ids).size === ids.length),
    outputColumnName: z.string().trim().min(1).max(255),
    delimiter: z.string().max(128),
    trimValues: z.boolean(),
    skipEmptyValues: z.boolean(),
    keepSourceColumns: z.boolean(),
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
  | 'invalid-conversion'
  | 'formula-transform-unsupported'
  | 'invalid-expression'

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
  columnsAdded: number
  rowsAffected: number
  columnsAffected: number
  cellsAffected: number
  missingCellsDetected: number
  filledCells: number
  duplicatesRemoved: number
  convertedCells: number
  conversionFailures: number
  conversionSamples: readonly { rowSource: number; value: string }[]
  calculationErrors?: readonly { rowSource: number; columnName: string; code: string; message: string }[]
  calculationErrorCount?: number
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
    || projection.columnSourceIndexes.length !== columnCount
    || projection.columnSourceIndexes.some((indexes) =>
      indexes.length === 0
      || new Set(indexes).size !== indexes.length
      || indexes.some((index) => !Number.isInteger(index) || index < 1 || index > 16_384),
    )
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
  projection: ExcelWorksheetDatasetProjection,
): string[] {
  const warnings = [IMMUTABLE_SOURCE_WARNING]
  const structural = operation.type === 'selectRows'
    || operation.type === 'removeRows'
    || operation.type === 'selectColumns'
    || operation.type === 'removeColumns'
    || operation.type === 'reorderRows'
    || operation.type === 'reorderColumns'
    || operation.type === 'removeDuplicates'
    || operation.type === 'filterRows'
    || operation.type === 'sortRows'
    || operation.type === 'splitColumn'
    || operation.type === 'combineColumns'
    || operation.type === 'addCalculatedColumn'
    || (operation.type === 'handleMissingValues' && operation.action.kind === 'drop-rows')
  let includesFormulaCachedValues = false
  if (operation.type === 'handleMissingValues') {
    includesFormulaCachedValues = operation.formulaPolicy === 'include-cached-values'
  } else if (
    operation.type === 'filterRows'
    || operation.type === 'sortRows'
    || operation.type === 'removeDuplicates'
    || operation.type === 'convertColumn'
    || operation.type === 'transformText'
    || operation.type === 'conditionalTransform'
    || operation.type === 'addCalculatedColumn'
  ) {
    includesFormulaCachedValues = operation.formulaPolicy === 'include-cached-values'
  }

  const formulasPresent = projection.formulaCellAddresses.length > 0 || workbook.fidelity.some(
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
    columnSourceIndexes: indexes.map((index) => projection.columnSourceIndexes[index]!),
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

function parseNumericValue(
  raw: string,
  decimalSeparator: '.' | ',',
  groupSeparator: ',' | '.' | ' ' | '_' | null,
): string | null {
  let value = raw.trim()
  if (value === '') return null

  let exponent = ''
  const exponentIndex = value.search(/[eE]/)
  if (exponentIndex >= 0) {
    const exponentText = value.slice(exponentIndex + 1)
    if (!/^[+-]?\d+$/.test(exponentText)) return null
    exponent = 'e' + exponentText
    value = value.slice(0, exponentIndex)
  }

  let sign = ''
  if (value.startsWith('-') || value.startsWith('+')) {
    sign = value[0] === '-' ? '-' : ''
    value = value.slice(1)
  }
  if (value === '') return null

  const parts = value.split(decimalSeparator)
  if (parts.length > 2) return null
  let integerPart = parts[0] ?? ''
  const fractionPart = parts[1] ?? ''

  if (groupSeparator !== null && integerPart.includes(groupSeparator)) {
    const groups = integerPart.split(groupSeparator)
    if (
      groups.length < 2
      || groups[0]!.length < 1
      || groups[0]!.length > 3
      || !/^\d+$/.test(groups[0]!)
      || groups.slice(1).some((group) => group.length !== 3 || !/^\d{3}$/.test(group))
    ) {
      return null
    }
    integerPart = groups.join('')
  }

  if (integerPart !== '' && !/^\d+$/.test(integerPart)) return null
  if (fractionPart !== '' && !/^\d+$/.test(fractionPart)) return null
  if (integerPart === '' && fractionPart === '') return null
  if (integerPart === '') integerPart = '0'
  integerPart = integerPart.replace(/^0+(?=\d)/, '')

  return sign + integerPart
    + (parts.length === 2 ? '.' + fractionPart : '')
    + exponent
}

function formatDateParts(year: number, month: number, day: number): string | null {
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return null
  const date = new Date(0)
  date.setUTCHours(0, 0, 0, 0)
  date.setUTCFullYear(year, month - 1, day)
  if (
    date.getUTCFullYear() !== year
    || date.getUTCMonth() !== month - 1
    || date.getUTCDate() !== day
  ) return null
  return String(year).padStart(4, '0')
    + '-' + String(month).padStart(2, '0')
    + '-' + String(day).padStart(2, '0')
}

function parseTimePart(value: string): string | null {
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:\\.(\d{1,3}))?)?$/.exec(value)
  if (!match) return null
  const hour = Number(match[1])
  const minute = Number(match[2])
  const second = Number(match[3] ?? '0')
  if (hour > 23 || minute > 59 || second > 59) return null
  const fraction = match[4] ? '.' + match[4].padEnd(3, '0').replace(/0+$/, '') : ''
  return String(hour).padStart(2, '0')
    + ':' + String(minute).padStart(2, '0')
    + ':' + String(second).padStart(2, '0')
    + fraction
}

function parseDateValue(
  raw: string,
  dateOrder: 'ymd' | 'mdy' | 'dmy',
  allowExcelSerial: boolean,
  decimalSeparator: '.' | ',',
  groupSeparator: ',' | '.' | ' ' | '_' | null,
  dateSystem: ExcelWorkbook['dateSystem'],
): string | null {
  const value = raw.trim()
  if (value === '') return null

  const timeOnly = parseTimePart(value)
  if (timeOnly !== null) return timeOnly

  const dateTimeMatch = /^(.*?)(?:[T ](.+))?$/.exec(value)
  if (!dateTimeMatch) return null
  const datePart = dateTimeMatch[1] ?? ''
  const timePart = dateTimeMatch[2]
  const time = timePart === undefined ? null : parseTimePart(timePart)
  if (timePart !== undefined && time === null) return null

  let date: string | null = null
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(datePart)
  if (iso) {
    date = formatDateParts(Number(iso[1]), Number(iso[2]), Number(iso[3]))
  } else {
    const locale = /^(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})$/.exec(datePart)
    if (locale) {
      const first = Number(locale[1])
      const second = Number(locale[2])
      const third = Number(locale[3])
      if (dateOrder === 'ymd' && locale[1]!.length === 4) {
        date = formatDateParts(first, second, third)
      } else if (dateOrder === 'mdy' && locale[3]!.length === 4) {
        date = formatDateParts(third, first, second)
      } else if (dateOrder === 'dmy' && locale[3]!.length === 4) {
        date = formatDateParts(third, second, first)
      }
    }
  }

  if (date === null && allowExcelSerial) {
    const normalized = parseNumericValue(value, decimalSeparator, groupSeparator)
    if (normalized === null) return null
    const serial = Number(normalized)
    if (!Number.isFinite(serial) || serial < 0 || serial > 2_958_465) return null
    const days = Math.floor(serial)
    if (dateSystem === '1900' && days === 60) return null
    const adjustedDays = dateSystem === '1900' && days > 60 ? days - 1 : days
    const base = dateSystem === '1900'
      ? Date.UTC(1899, 11, 31)
      : Date.UTC(1904, 0, 1)
    const parsedDate = new Date(base + adjustedDays * 86_400_000)
    if (!Number.isFinite(parsedDate.getTime())) return null
    date = formatDateParts(
      parsedDate.getUTCFullYear(),
      parsedDate.getUTCMonth() + 1,
      parsedDate.getUTCDate(),
    )
    if (date === null) return null
    const fraction = serial - days
    if (fraction > 0) {
      let seconds = Math.round(fraction * 86_400)
      if (seconds >= 86_400) {
        seconds = 0
        parsedDate.setUTCDate(parsedDate.getUTCDate() + 1)
        date = formatDateParts(
          parsedDate.getUTCFullYear(),
          parsedDate.getUTCMonth() + 1,
          parsedDate.getUTCDate(),
        )
        if (date === null) return null
      }
      const timeValue = String(Math.floor(seconds / 3_600)).padStart(2, '0')
        + ':' + String(Math.floor((seconds % 3_600) / 60)).padStart(2, '0')
        + ':' + String(seconds % 60).padStart(2, '0')
      return date + 'T' + timeValue
    }
  }

  if (date === null) return null
  return time === null ? date : date + 'T' + time
}

function parseBooleanValue(raw: string): string | null {
  const value = raw.trim().toLocaleLowerCase('en-US')
  if (['true', '1', 'yes', 'y', 'on'].includes(value)) return 'true'
  if (['false', '0', 'no', 'n', 'off'].includes(value)) return 'false'
  return null
}

function removeSourceSemanticsForCell(
  projection: ExcelWorksheetDatasetProjection,
  rowIndex: number,
  columnIndex: number,
  formulaAddresses: Set<string>,
  emptyStringAddresses: Set<string>,
): void {
  const origin = projection.cellOrigins[rowIndex]![columnIndex]!
  const sourceColumns = projection.columnSourceIndexes[columnIndex] ?? [origin.column]
  for (const sourceColumn of sourceColumns) {
    const reference = excelCellReference(origin.row, sourceColumn)
    formulaAddresses.delete(reference)
    emptyStringAddresses.delete(reference)
  }
}

function createDerivedColumnId(name: string, existingIds: readonly string[]): string {
  const slug = name.toLocaleLowerCase('en-US')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'column'
  const used = new Set(existingIds)
  let candidate = 'derived-' + slug
  let suffix = 2
  while (used.has(candidate)) {
    candidate = 'derived-' + slug + '-' + suffix
    suffix += 1
  }
  return candidate
}

function hasColumnNameCollision(
  existingNames: readonly string[],
  newNames: readonly string[],
): boolean {
  const names = [...existingNames, ...newNames].map((name) => name.toLocaleLowerCase('en-US'))
  return new Set(names).size !== names.length
}

function splitLiteral(
  value: string,
  delimiter: string,
  outputCount: number,
  remainder: 'last' | 'discard',
): string[] {
  const parts: string[] = []
  let cursor = 0
  for (let index = 0; index < outputCount - 1; index += 1) {
    const delimiterIndex = value.indexOf(delimiter, cursor)
    if (delimiterIndex < 0) {
      parts.push(value.slice(cursor))
      cursor = value.length
      while (parts.length < outputCount - 1) parts.push('')
      break
    }
    parts.push(value.slice(cursor, delimiterIndex))
    cursor = delimiterIndex + delimiter.length
  }
  let finalPart = value.slice(cursor)
  if (remainder === 'discard') {
    const nextDelimiter = finalPart.indexOf(delimiter)
    if (nextDelimiter >= 0) finalPart = finalPart.slice(0, nextDelimiter)
  }
  parts.push(finalPart)
  return parts
}

function replaceLiteral(
  value: string,
  find: string,
  replacement: string,
  caseSensitive: boolean,
  replaceAll: boolean,
): string {
  const source = caseSensitive ? value : value.toLocaleLowerCase('en-US')
  const needle = caseSensitive ? find : find.toLocaleLowerCase('en-US')
  let cursor = 0
  let result = ''
  while (cursor <= value.length) {
    const index = source.indexOf(needle, cursor)
    if (index < 0) break
    result += value.slice(cursor, index) + replacement
    cursor = index + needle.length
    if (!replaceAll) break
  }
  return result + value.slice(cursor)
}

type TextTransformAction = Extract<ExcelWorksheetOperation, { type: 'transformText' }>['action']

function collapseWhitespace(value: string): string {
  let result = ''
  let inWhitespace = false
  for (const character of value) {
    if (character.trim() === '') {
      if (!inWhitespace) result += ' '
      inWhitespace = true
    } else {
      result += character
      inWhitespace = false
    }
  }
  return result
}

function transformTextValue(value: string, action: TextTransformAction): string {
  if (action.kind === 'trim') {
    let result = action.mode === 'both'
      ? value.trim()
      : action.mode === 'start'
        ? value.trimStart()
        : value.trimEnd()
    if (action.collapseWhitespace) result = collapseWhitespace(result)
    return result
  }
  if (action.kind === 'replace') {
    return replaceLiteral(value, action.find, action.replace, action.caseSensitive, action.replaceAll)
  }
  if (action.mode === 'upper') return value.toLocaleUpperCase('en-US')
  if (action.mode === 'lower') return value.toLocaleLowerCase('en-US')
  let capitalizeNext = true
  let result = ''
  for (const character of value.toLocaleLowerCase('en-US')) {
    if (character === ' ' || character === '-' || character === '\t' || character === '\n') {
      result += character
      capitalizeNext = true
    } else if (capitalizeNext) {
      result += character.toLocaleUpperCase('en-US')
      capitalizeNext = false
    } else {
      result += character
    }
  }
  return result
}

type ConditionalCondition = Extract<ExcelWorksheetOperation, { type: 'conditionalTransform' }>['condition']

function matchesConditional(
  value: string,
  semantics: ExcelProjectedCellSemantics,
  condition: ConditionalCondition,
): boolean {
  if (condition.kind === 'is-blank') return semantics.valueKind === 'blank'
  if (condition.kind === 'is-empty-string') return semantics.valueKind === 'empty-string'
  if (condition.kind === 'is-whitespace') return semantics.valueKind === 'whitespace'
  const candidate = condition.caseSensitive ? value : value.toLocaleLowerCase('en-US')
  const expected = condition.caseSensitive ? condition.value : condition.value.toLocaleLowerCase('en-US')
  if (condition.kind === 'equals') return candidate === expected
  if (condition.kind === 'contains') return candidate.includes(expected)
  if (condition.kind === 'starts-with') return candidate.startsWith(expected)
  return candidate.endsWith(expected)
}

type ConditionalAction = Extract<ExcelWorksheetOperation, { type: 'conditionalTransform' }>['action']

function applyConditionalAction(value: string, action: ConditionalAction): string {
  if (action.kind === 'set-value') return action.value
  return replaceLiteral(value, action.find, action.replace, action.caseSensitive, action.replaceAll)
}

function createDerivedKind(columnId: string) {
  return {
    columnId,
    kind: 'text' as const,
    source: 'user-declared' as const,
    unparsedCount: 0,
    sampleUnparsed: [],
  }
}


type AdvancedExcelCondition = Extract<ExcelWorksheetOperation, { type: 'filterRows' }>['conditions'][number]['condition']
function advancedTypedValue(value: string, dataType: 'text' | 'number' | 'date' | 'boolean'): string | number | boolean | null {
  if (value === '') return null
  if (dataType === 'text') return value
  if (dataType === 'number') {
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(value.trim())) return null
    const number = Number(value)
    return Number.isFinite(number) ? number : null
  }
  if (dataType === 'date') {
    if (!/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(value)) return null
    const date = Date.parse(value)
    if (!Number.isFinite(date)) return null
    if (/^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(date).toISOString().slice(0, 10) !== value) return null
    return date
  }
  const normalized = value.trim().toLocaleLowerCase('en-US')
  return normalized === 'true' || normalized === '1' ? true : normalized === 'false' || normalized === '0' ? false : null
}
function matchesAdvancedExcelCondition(value: string, semantics: ExcelProjectedCellSemantics, condition: AdvancedExcelCondition): boolean {
  if (condition.kind === 'is-blank') return semantics.valueKind === 'blank'
  if (condition.kind === 'is-empty-string') return semantics.valueKind === 'empty-string'
  if (condition.kind === 'is-whitespace') return semantics.valueKind === 'whitespace'
  if (condition.kind === 'is-not-blank') return semantics.valueKind !== 'blank'
  const candidate = (condition.trimValues ?? false) ? value.trim() : value
  const target = (condition.trimValues ?? false) ? (condition.value ?? '').trim() : (condition.value ?? '')
  if (['equals', 'not-equals', 'contains', 'starts-with', 'ends-with'].includes(condition.kind)) {
    const left = (condition.caseSensitive ?? true) ? candidate : candidate.toLocaleLowerCase('en-US')
    const right = (condition.caseSensitive ?? true) ? target : target.toLocaleLowerCase('en-US')
    if (condition.kind === 'equals') return left === right
    if (condition.kind === 'not-equals') return left !== right
    if (condition.kind === 'contains') return left.includes(right)
    if (condition.kind === 'starts-with') return left.startsWith(right)
    return left.endsWith(right)
  }
  const left = advancedTypedValue(candidate, condition.dataType ?? 'text')
  const right = advancedTypedValue(target, condition.dataType ?? 'text')
  if (typeof left !== typeof right || left === null || right === null) return false
  const a = typeof left === 'boolean' ? Number(left) : left
  const b = typeof right === 'boolean' ? Number(right) : right
  if (condition.kind === 'greater-than') return a > b
  if (condition.kind === 'greater-or-equal') return a >= b
  if (condition.kind === 'less-than') return a < b
  return a <= b
}
function compareAdvancedExcelValues(left: string, right: string, key: Extract<ExcelWorksheetOperation, { type: 'sortRows' }>['keys'][number]): number {
  const a = advancedTypedValue(left, key.dataType)
  const b = advancedTypedValue(right, key.dataType)
  if (a === null || b === null) {
    if (a === null && b === null) return 0
    return a === null ? (key.empty === 'first' ? -1 : 1) : (key.empty === 'first' ? 1 : -1)
  }
  if (typeof a === 'string' && typeof b === 'string') {
    const av = key.caseSensitive ? a : a.toLocaleLowerCase('en-US')
    const bv = key.caseSensitive ? b : b.toLocaleLowerCase('en-US')
    return av < bv ? -1 : av > bv ? 1 : 0
  }
  if (typeof a === 'number' && typeof b === 'number') return a < b ? -1 : a > b ? 1 : 0
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b)
  return 0
}

function missingSemanticsError(): ExcelWorksheetOperationResult {
  return failure(
    'cell-semantics-incomplete',
    'This worksheet does not have a complete blank/empty-string/formula index. Reinspect the original workbook before running filter, sort, missing-value, duplicate, conversion, conditional-transform or calculated-column operations.',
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
function hasSharedSourceLineage(
  projection: ExcelWorksheetDatasetProjection,
  selectedColumnIndexes: readonly number[],
  retainedColumnIndexes: readonly number[],
): boolean {
  const selectedSources = new Set(selectedColumnIndexes.flatMap((index) =>
    projection.columnSourceIndexes[index] ?? [],
  ))
  return retainedColumnIndexes.some((index) =>
    (projection.columnSourceIndexes[index] ?? []).some((sourceIndex) => selectedSources.has(sourceIndex)),
  )
}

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
    (parsed.data.type === 'handleMissingValues'
      || parsed.data.type === 'removeDuplicates'
      || parsed.data.type === 'convertColumn'
      || parsed.data.type === 'transformText'
      || parsed.data.type === 'conditionalTransform'
      || parsed.data.type === 'filterRows'
      || parsed.data.type === 'sortRows'
      || parsed.data.type === 'splitColumn'
      || parsed.data.type === 'combineColumns'
      || parsed.data.type === 'addCalculatedColumn')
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
  let columnsAdded = 0
  let cellsAffected = 0
  let missingCellsDetected = 0
  let filledCells = 0
  let duplicatesRemoved = 0
  let convertedCells = 0
  let conversionFailures = 0
  let conversionSamples: { rowSource: number; value: string }[] = []
  const calculationErrors: { rowSource: number; columnName: string; code: string; message: string }[] = []
  let calculationErrorCount = 0

  if (
    parsed.data.type === 'convertColumn'
    && parsed.data.groupSeparator !== null
    && parsed.data.groupSeparator === parsed.data.decimalSeparator
  ) {
    return failure('invalid-operation', 'The decimal separator and group separator must be different.')
  }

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

    case 'filterRows': {
      const operation = parsed.data
      const conditions = operation.conditions.map((item) => ({
        columnIndex: currentColumnIds.indexOf(item.columnId),
        condition: item.condition,
      }))
      if (conditions.some((item) => item.columnIndex < 0)) return failure('unknown-column', 'One or more filter columns no longer belong to this worksheet projection.')
      const keepIndexes: number[] = []
      for (let rowIndex = 0; rowIndex < rowsBefore; rowIndex += 1) {
        const conditionResults = conditions.map((item) => {
          const semantics = cellSemanticsAt(rowIndex, item.columnIndex)
          const formulaExcluded = semantics.formula && operation.formulaPolicy === 'exclude-formula-cells'
          return !formulaExcluded && matchesAdvancedExcelCondition(
            projection.view.rows[rowIndex]![item.columnIndex] ?? '', semantics, item.condition,
          )
        })
        const matches = (operation.match ?? 'all') === 'all'
          ? conditionResults.every(Boolean)
          : conditionResults.some(Boolean)
        if (matches === operation.keepMatches) keepIndexes.push(rowIndex)
        else rowsAffected += 1
      }
      if (keepIndexes.length === 0) return failure('empty-result', 'Filtering must leave at least one data row. Change the condition or keep the non-matching rows.')
      next = withRows(projection, keepIndexes)
      break
    }

    case 'sortRows': {
      const operation = parsed.data
      const indexes = operation.keys.map((key) => currentColumnIds.indexOf(key.columnId))
      if (indexes.some((index) => index < 0)) return failure('unknown-column', 'One or more sort columns no longer belong to this worksheet projection.')
      const order = currentRows.map((_, index) => index).sort((left, right) => {
        for (let keyIndex = 0; keyIndex < operation.keys.length; keyIndex += 1) {
          const key = operation.keys[keyIndex]!
          const columnIndex = indexes[keyIndex]!
          const leftSemantics = cellSemanticsAt(left, columnIndex)
          const rightSemantics = cellSemanticsAt(right, columnIndex)
          const leftValue = leftSemantics.formula && operation.formulaPolicy === 'exclude-formula-cells' ? '' : projection.view.rows[left]![columnIndex] ?? ''
          const rightValue = rightSemantics.formula && operation.formulaPolicy === 'exclude-formula-cells' ? '' : projection.view.rows[right]![columnIndex] ?? ''
          const compared = compareAdvancedExcelValues(leftValue, rightValue, key)
          if (compared !== 0) {
            const leftMissing = advancedTypedValue(leftValue, key.dataType) === null
            const rightMissing = advancedTypedValue(rightValue, key.dataType) === null
            return leftMissing || rightMissing || key.direction === 'ascending' ? compared : -compared
          }
        }
        return left - right
      })
      next = withRows(projection, order)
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

    case 'convertColumn': {
      const operation = parsed.data
      const columnIndex = currentColumnIds.indexOf(operation.columnId)
      if (columnIndex < 0) {
        return failure('unknown-column', 'The column selected for conversion no longer belongs to this worksheet projection.')
      }
      const formulaRows = currentRows.flatMap((_, rowIndex) =>
        cellSemanticsAt(rowIndex, columnIndex).formula ? [rowIndex] : [])
      const retainedColumns = currentColumnIds.flatMap((_, index) => index === columnIndex ? [] : [index])
      if (
        operation.formulaPolicy === 'include-cached-values'
        && formulaRows.length > 0
        && hasSharedSourceLineage(projection, [columnIndex], retainedColumns)
      ) {
        return failure('formula-transform-unsupported', 'Cached formula values cannot be converted when another projected column shares the same source cells. Keep formulas excluded or remove the overlapping derived column first.')
      }
      const rows = projection.view.rows.map((row) => [...row])
      const kinds = [...projection.view.kinds]
      const formulaAddresses = new Set(projection.formulaCellAddresses)
      const emptyStringAddresses = new Set(projection.emptyStringCellAddresses)
      const affectedRows = new Set<number>()
      conversionSamples = []

      for (let rowIndex = 0; rowIndex < rowsBefore; rowIndex += 1) {
        const semantics = cellSemanticsAt(rowIndex, columnIndex)
        if (semantics.valueKind !== 'value') continue
        if (semantics.formula && operation.formulaPolicy === 'exclude-formula-cells') continue

        const rawValue = rows[rowIndex]![columnIndex]!
        let convertedValue: string | null = rawValue
        if (operation.targetKind === 'numeric') {
          convertedValue = parseNumericValue(rawValue, operation.decimalSeparator, operation.groupSeparator)
        } else if (operation.targetKind === 'date') {
          convertedValue = parseDateValue(
            rawValue,
            operation.dateOrder,
            operation.allowExcelSerial,
            operation.decimalSeparator,
            operation.groupSeparator,
            workbook.dateSystem,
          )
        } else if (operation.targetKind === 'boolean') {
          convertedValue = parseBooleanValue(rawValue)
        }

        if (convertedValue === null) {
          conversionFailures += 1
          if (conversionSamples.length < 20) {
            conversionSamples.push({
              rowSource: projection.rowOrigins[rowIndex]!.row,
              value: rawValue,
            })
          }
          continue
        }

        rows[rowIndex]![columnIndex] = convertedValue
        convertedCells += 1
        affectedRows.add(rowIndex)
        if (semantics.formula && operation.formulaPolicy === 'include-cached-values') {
          removeSourceSemanticsForCell(projection, rowIndex, columnIndex, formulaAddresses, emptyStringAddresses)
        }
      }

      if (conversionFailures > 0 && operation.onInvalid === 'fail') {
        const sample = conversionSamples.slice(0, 3).map((item) => item.value).join(', ')
        return failure(
          'invalid-conversion',
          conversionFailures + ' value(s) could not be converted to ' + operation.targetKind
            + (sample ? '. Examples: ' + sample : '.')
            + ' No cells were changed.',
        )
      }

      const currentKind = kinds[columnIndex]!
      kinds[columnIndex] = {
        ...currentKind,
        kind: operation.targetKind,
        source: 'user-declared',
        unparsedCount: conversionFailures,
        sampleUnparsed: conversionSamples,
      }
      next = {
        ...projection,
        view: { ...projection.view, rows, kinds },
        formulaCellAddresses: [...formulaAddresses],
        emptyStringCellAddresses: [...emptyStringAddresses],
      }
      columnsAffected = 1
      rowsAffected = affectedRows.size
      cellsAffected = convertedCells
      break
    }

    case 'transformText': {
      const operation = parsed.data
      const indexes = operation.columnIds.map((id) => currentColumnIds.indexOf(id))
      if (indexes.some((index) => index < 0)) {
        return failure('unknown-column', 'One or more text-transformation columns no longer belong to this worksheet projection.')
      }
      const formulaRows = currentRows.flatMap((_, rowIndex) =>
        indexes.some((columnIndex) => cellSemanticsAt(rowIndex, columnIndex).formula) ? [rowIndex] : [])
      const retainedColumns = currentColumnIds.flatMap((_, index) => indexes.includes(index) ? [] : [index])
      if (
        operation.formulaPolicy === 'include-cached-values'
        && formulaRows.length > 0
        && hasSharedSourceLineage(projection, indexes, retainedColumns)
      ) {
        return failure('formula-transform-unsupported', 'Cached formula values cannot be transformed while another projected column shares the same source cells. Keep formulas excluded or remove the overlapping derived column first.')
      }
      const rows = projection.view.rows.map((row) => [...row])
      const formulaAddresses = new Set(projection.formulaCellAddresses)
      const emptyStringAddresses = new Set(projection.emptyStringCellAddresses)
      const affectedRows = new Set<number>()
      for (let rowIndex = 0; rowIndex < rowsBefore; rowIndex += 1) {
        for (const columnIndex of indexes) {
          const semantics = cellSemanticsAt(rowIndex, columnIndex)
          if (semantics.valueKind === 'blank' || semantics.valueKind === 'empty-string') continue
          if (semantics.formula && operation.formulaPolicy === 'exclude-formula-cells') continue
          const before = rows[rowIndex]![columnIndex]!
          const after = transformTextValue(before, operation.action)
          if (after === before) continue
          rows[rowIndex]![columnIndex] = after
          removeSourceSemanticsForCell(projection, rowIndex, columnIndex, formulaAddresses, emptyStringAddresses)
          cellsAffected += 1
          affectedRows.add(rowIndex)
        }
      }
      next = {
        ...projection,
        view: { ...projection.view, rows },
        formulaCellAddresses: [...formulaAddresses],
        emptyStringCellAddresses: [...emptyStringAddresses],
      }
      columnsAffected = indexes.length
      rowsAffected = affectedRows.size
      break
    }

    case 'conditionalTransform': {
      const operation = parsed.data
      const columnIndex = currentColumnIds.indexOf(operation.columnId)
      if (columnIndex < 0) {
        return failure('unknown-column', 'The conditional-transformation column no longer belongs to this worksheet projection.')
      }
      const formulaRows = currentRows.flatMap((_, rowIndex) =>
        cellSemanticsAt(rowIndex, columnIndex).formula ? [rowIndex] : [])
      const retainedColumns = currentColumnIds.flatMap((_, index) => index === columnIndex ? [] : [index])
      if (
        operation.formulaPolicy === 'include-cached-values'
        && formulaRows.length > 0
        && hasSharedSourceLineage(projection, [columnIndex], retainedColumns)
      ) {
        return failure('formula-transform-unsupported', 'Cached formula values cannot be transformed while another projected column shares the same source cells. Keep formulas excluded or remove the overlapping derived column first.')
      }
      const rows = projection.view.rows.map((row) => [...row])
      const formulaAddresses = new Set(projection.formulaCellAddresses)
      const emptyStringAddresses = new Set(projection.emptyStringCellAddresses)
      const affectedRows = new Set<number>()
      for (let rowIndex = 0; rowIndex < rowsBefore; rowIndex += 1) {
        const semantics = cellSemanticsAt(rowIndex, columnIndex)
        if (semantics.formula && operation.formulaPolicy === 'exclude-formula-cells') continue
        const before = rows[rowIndex]![columnIndex]!
        if (!matchesConditional(before, semantics, operation.condition)) continue
        const after = applyConditionalAction(before, operation.action)
        if (after === before) continue
        rows[rowIndex]![columnIndex] = after
        removeSourceSemanticsForCell(projection, rowIndex, columnIndex, formulaAddresses, emptyStringAddresses)
        cellsAffected += 1
        affectedRows.add(rowIndex)
      }
      next = {
        ...projection,
        view: { ...projection.view, rows },
        formulaCellAddresses: [...formulaAddresses],
        emptyStringCellAddresses: [...emptyStringAddresses],
      }
      columnsAffected = 1
      rowsAffected = affectedRows.size
      break
    }

    case 'splitColumn': {
      const operation = parsed.data
      const sourceIndex = currentColumnIds.indexOf(operation.columnId)
      if (sourceIndex < 0) {
        return failure('unknown-column', 'The column selected for splitting no longer belongs to this worksheet projection.')
      }
      const names = operation.outputColumnNames
      const retainedNames = projection.view.columns.filter((_, index) =>
        operation.keepSourceColumn || index !== sourceIndex)
      if (hasColumnNameCollision(retainedNames, names)) {
        return failure('duplicate-column-name', 'One or more split output names already exist. Choose unique names.')
      }
      const formulaRows = currentRows.flatMap((_, rowIndex) =>
        cellSemanticsAt(rowIndex, sourceIndex).formula ? [rowIndex] : [])
      const formulaRowSet = new Set(formulaRows)
      const retainedSplitColumns = currentColumnIds.flatMap((_, index) =>
        index === sourceIndex && !operation.keepSourceColumn ? [] : [index])
      if (
        operation.formulaPolicy === 'include-cached-values'
        && formulaRows.length > 0
        && hasSharedSourceLineage(projection, [sourceIndex], retainedSplitColumns)
      ) {
        return failure('formula-transform-unsupported', 'Cached formula values cannot be split while another projected column shares the same source cells. Remove overlapping derived columns first.')
      }
      if (operation.formulaPolicy === 'include-cached-values' && operation.keepSourceColumn && formulaRows.length > 0) {
        return failure('formula-transform-unsupported', 'Cached formula values cannot be split while retaining the formula source column. Exclude formula cells or remove the source column in the derived result.')
      }
      const rows = projection.view.rows.map((row, rowIndex) => {
        const sourceValue = row[sourceIndex] ?? ''
        if (formulaRowSet.has(rowIndex) && operation.formulaPolicy === 'exclude-formula-cells') {
          return operation.keepSourceColumn
            ? [...row.slice(0, sourceIndex + 1), ...names.map(() => ''), ...row.slice(sourceIndex + 1)]
            : [...row.slice(0, sourceIndex), ...names.map(() => ''), ...row.slice(sourceIndex + 1)]
        }
        const values = splitLiteral(sourceValue, operation.delimiter, names.length, operation.remainder)
        return operation.keepSourceColumn
          ? [...row.slice(0, sourceIndex + 1), ...values, ...row.slice(sourceIndex + 1)]
          : [...row.slice(0, sourceIndex), ...values, ...row.slice(sourceIndex + 1)]
      })
      const retainedIds = currentColumnIds.filter((_, index) =>
        operation.keepSourceColumn || index !== sourceIndex)
      const newIds: string[] = []
      for (const name of names) {
        const id = createDerivedColumnId(name, [...retainedIds, ...newIds])
        newIds.push(id)
      }
      if (new Set([...currentColumnIds.filter((_, index) => operation.keepSourceColumn || index !== sourceIndex), ...newIds]).size
        !== currentColumnIds.length - (operation.keepSourceColumn ? 0 : 1) + newIds.length) {
        return failure('duplicate-column-name', 'The split operation would create duplicate column identities.')
      }
      const insertionIndex = sourceIndex + (operation.keepSourceColumn ? 1 : 0)
      const columns = operation.keepSourceColumn
        ? [...projection.view.columns.slice(0, insertionIndex), ...names, ...projection.view.columns.slice(insertionIndex)]
        : [...projection.view.columns.slice(0, sourceIndex), ...names, ...projection.view.columns.slice(sourceIndex + 1)]
      const kinds: ColumnKind[] = operation.keepSourceColumn
        ? [...projection.view.kinds.slice(0, insertionIndex), ...names.map((_, index) =>
            createDerivedKind(newIds[index]!)), ...projection.view.kinds.slice(insertionIndex)]
        : [...projection.view.kinds.slice(0, sourceIndex), ...names.map((_, index) =>
            createDerivedKind(newIds[index]!)), ...projection.view.kinds.slice(sourceIndex + 1)]
      const sourceColumnIndexes = projection.columnSourceIndexes[sourceIndex]!
      const sourceColumnOrigin = projection.columnOrigins[sourceIndex]!
      const columnSourceIndexes = operation.keepSourceColumn
        ? [...projection.columnSourceIndexes.slice(0, insertionIndex), ...names.map(() => sourceColumnIndexes), ...projection.columnSourceIndexes.slice(insertionIndex)]
        : [...projection.columnSourceIndexes.slice(0, sourceIndex), ...names.map(() => sourceColumnIndexes), ...projection.columnSourceIndexes.slice(sourceIndex + 1)]
      const columnOrigins = operation.keepSourceColumn
        ? [...projection.columnOrigins.slice(0, insertionIndex), ...names.map(() => sourceColumnOrigin), ...projection.columnOrigins.slice(insertionIndex)]
        : [...projection.columnOrigins.slice(0, sourceIndex), ...names.map(() => sourceColumnOrigin), ...projection.columnOrigins.slice(sourceIndex + 1)]
      const cellOrigins = projection.cellOrigins.map((row) => {
        const origin = row[sourceIndex]!
        return operation.keepSourceColumn
          ? [...row.slice(0, insertionIndex), ...names.map(() => origin), ...row.slice(insertionIndex)]
          : [...row.slice(0, sourceIndex), ...names.map(() => origin), ...row.slice(sourceIndex + 1)]
      })
      const formulaAddresses = new Set(projection.formulaCellAddresses)
      const emptyStringAddresses = new Set(projection.emptyStringCellAddresses)
      if (operation.formulaPolicy === 'include-cached-values' && !operation.keepSourceColumn) {
        for (const rowIndex of formulaRows) {
          removeSourceSemanticsForCell(projection, rowIndex, sourceIndex, formulaAddresses, emptyStringAddresses)
        }
      }
      next = {
        ...projection,
        view: { ...projection.view, columns, rows, kinds, rowCount: rows.length },
        columnOrigins,
        columnSourceIndexes,
        cellOrigins,
        formulaCellAddresses: [...formulaAddresses],
        emptyStringCellAddresses: [...emptyStringAddresses],
      }
      columnsAffected = operation.keepSourceColumn ? 0 : 1
      columnsAdded = names.length
      cellsAffected = rowsBefore * names.length - formulaRows.length * names.length
      rowsAffected = rowsBefore
      break
    }

    case 'addCalculatedColumn': {
      const operation = parsed.data
      if (hasColumnNameCollision(projection.view.columns, [operation.outputColumnName])) {
        return failure('duplicate-column-name', 'The calculated output name already exists. Choose a unique column name.')
      }
      if (columnsBefore === 0) {
        return failure('invalid-operation', 'A calculated column needs at least one source column so worksheet row and cell lineage can be preserved.')
      }
      const occurrences = new Map<string, number>()
      const expressionColumns = projection.view.columns.map((name, index) => {
        const occurrence = (occurrences.get(name) ?? 0) + 1
        occurrences.set(name, occurrence)
        const kind = projection.view.kinds[index]?.kind
        const dataType: ExpressionDataType = kind === 'numeric' ? 'number' : kind === 'date' ? 'date' : kind === 'boolean' ? 'boolean' : 'string'
        return { id: currentColumnIds[index]!, name, occurrence, dataType }
      })
      const compiled = compileExpression(operation.expression, expressionColumns)
      if (!compiled.ok) {
        const error = compiled.errors[0]
        return failure('invalid-expression', (error?.message ?? 'The expression is invalid.') + ' (character ' + ((error?.position ?? 0) + 1) + ').')
      }
      const dependencyIndexes = compiled.expression.dependencies
        .map((dependency) => currentColumnIds.indexOf(dependency.columnId))
        .filter((index) => index >= 0)
      const anchorIndex = dependencyIndexes[0] ?? 0
      const sourceIndexes = [...new Set(dependencyIndexes.flatMap((index) => projection.columnSourceIndexes[index] ?? []))]
      const retainedSourceIndexes = sourceIndexes.length > 0 ? sourceIndexes : [...(projection.columnSourceIndexes[anchorIndex] ?? [])]
      if (retainedSourceIndexes.length === 0) {
        return failure('invalid-operation', 'The selected expression dependencies do not retain source worksheet coordinates.')
      }
      const outputId = createDerivedColumnId(operation.outputColumnName, currentColumnIds)
      const outputKind = {
        ...createDerivedKind(outputId),
        kind: compiled.expression.resultType === 'number' ? 'numeric' as const
          : compiled.expression.resultType === 'date' ? 'date' as const
            : compiled.expression.resultType === 'boolean' ? 'boolean' as const : 'text' as const,
      }
      const rows = projection.view.rows.map((row, rowIndex) => {
        const evaluationRow: (string | null)[] = [...row]
        if (operation.formulaPolicy === 'exclude-formula-cells') {
          for (const columnIndex of dependencyIndexes) {
            if (cellSemanticsAt(rowIndex, columnIndex).formula) evaluationRow[columnIndex] = null
          }
        }
        const result = evaluateExpression(compiled.expression, evaluationRow)
        if (!result.ok) {
          calculationErrorCount += 1
          if (calculationErrors.length < 100) calculationErrors.push({
            rowSource: projection.rowOrigins[rowIndex]?.row ?? rowIndex + 1,
            columnName: operation.outputColumnName,
            code: result.error.code,
            message: result.error.message,
          })
          return [...row, '']
        }
        return [...row, expressionValueToCell(result.value)]
      })
      const outputOrigin = projection.columnOrigins[anchorIndex]!
      const cellOrigins = projection.cellOrigins.map((row) => [...row, row[anchorIndex]!])
      next = {
        ...projection,
        view: {
          ...projection.view,
          columns: [...projection.view.columns, operation.outputColumnName],
          rows,
          kinds: [...projection.view.kinds, outputKind],
          rowCount: rows.length,
        },
        columnOrigins: [...projection.columnOrigins, outputOrigin],
        columnSourceIndexes: [...projection.columnSourceIndexes, retainedSourceIndexes],
        cellOrigins,
      }
      columnsAdded = 1
      columnsAffected = 1
      cellsAffected = rowsBefore
      rowsAffected = rowsBefore
      break
    }

    case 'combineColumns': {
      const operation = parsed.data
      const indexes = operation.columnIds.map((id) => currentColumnIds.indexOf(id))
      if (indexes.some((index) => index < 0)) {
        return failure('unknown-column', 'One or more columns selected for combining no longer belong to this worksheet projection.')
      }
      if (indexes.length < 2) return failure('invalid-operation', 'Select at least two columns to combine.')
      const insertionIndex = Math.min(...indexes) + (operation.keepSourceColumns ? 1 : 0)
      const sortedIndexes = [...indexes].sort((a, b) => a - b)
      const retainedNames = projection.view.columns.filter((_, index) =>
        operation.keepSourceColumns || !indexes.includes(index))
      if (hasColumnNameCollision(retainedNames, [operation.outputColumnName])) {
        return failure('duplicate-column-name', 'The combined output name already exists. Choose a unique name.')
      }
      const formulaRows = currentRows.flatMap((_, rowIndex) =>
        indexes.some((columnIndex) => cellSemanticsAt(rowIndex, columnIndex).formula) ? [rowIndex] : [])
      const retainedCombineColumns = currentColumnIds.flatMap((_, index) =>
        indexes.includes(index) && !operation.keepSourceColumns ? [] : [index])
      if (
        operation.formulaPolicy === 'include-cached-values'
        && formulaRows.length > 0
        && hasSharedSourceLineage(projection, indexes, retainedCombineColumns)
      ) {
        return failure('formula-transform-unsupported', 'Cached formula values cannot be combined while another projected column shares the same source cells. Remove overlapping derived columns first.')
      }
      if (operation.formulaPolicy === 'include-cached-values' && operation.keepSourceColumns && formulaRows.length > 0) {
        return failure('formula-transform-unsupported', 'Cached formula values cannot be combined while retaining the formula source columns. Exclude formula cells or remove the source columns in the derived result.')
      }
      const rows = projection.view.rows.map((row, rowIndex) => {
        const hasFormula = indexes.some((columnIndex) => cellSemanticsAt(rowIndex, columnIndex).formula)
        const values = sortedIndexes.map((columnIndex) => {
          let value = row[columnIndex] ?? ''
          if (operation.trimValues) value = value.trim()
          return value
        }).filter((value) => !(operation.skipEmptyValues && value === ''))
        const combined = hasFormula && operation.formulaPolicy === 'exclude-formula-cells'
          ? ''
          : values.join(operation.delimiter)
        return operation.keepSourceColumns
          ? [...row.slice(0, insertionIndex), combined, ...row.slice(insertionIndex)]
          : [...row.filter((_, index) => !indexes.includes(index)).slice(0, insertionIndex),
              combined,
              ...row.filter((_, index) => !indexes.includes(index)).slice(insertionIndex)]
      })
      const retainedIds = currentColumnIds.filter((_, index) => operation.keepSourceColumns || !indexes.includes(index))
      const outputId = createDerivedColumnId(operation.outputColumnName, retainedIds)
      const columns = operation.keepSourceColumns
        ? [...projection.view.columns.slice(0, insertionIndex), operation.outputColumnName, ...projection.view.columns.slice(insertionIndex)]
        : [
            ...projection.view.columns.filter((_, index) => !indexes.includes(index)).slice(0, insertionIndex),
            operation.outputColumnName,
            ...projection.view.columns.filter((_, index) => !indexes.includes(index)).slice(insertionIndex),
          ]
      const outputKind = createDerivedKind(outputId)
      const kinds = operation.keepSourceColumns
        ? [...projection.view.kinds.slice(0, insertionIndex), outputKind, ...projection.view.kinds.slice(insertionIndex)]
        : [
            ...projection.view.kinds.filter((_, index) => !indexes.includes(index)).slice(0, insertionIndex),
            outputKind,
            ...projection.view.kinds.filter((_, index) => !indexes.includes(index)).slice(insertionIndex),
          ]
      const sourceIndexes = sortedIndexes.flatMap((index) => projection.columnSourceIndexes[index]!)
      const uniqueSourceIndexes = [...new Set(sourceIndexes)]
      if (uniqueSourceIndexes.length === 0) {
        return failure('invalid-operation', 'The selected columns do not retain source worksheet coordinates.')
      }
      const outputOrigin = projection.columnOrigins[sortedIndexes[0]!]!
      const columnSourceIndexes = operation.keepSourceColumns
        ? [...projection.columnSourceIndexes.slice(0, insertionIndex), uniqueSourceIndexes, ...projection.columnSourceIndexes.slice(insertionIndex)]
        : [
            ...projection.columnSourceIndexes.filter((_, index) => !indexes.includes(index)).slice(0, insertionIndex),
            uniqueSourceIndexes,
            ...projection.columnSourceIndexes.filter((_, index) => !indexes.includes(index)).slice(insertionIndex),
          ]
      const columnOrigins = operation.keepSourceColumns
        ? [...projection.columnOrigins.slice(0, insertionIndex), outputOrigin, ...projection.columnOrigins.slice(insertionIndex)]
        : [
            ...projection.columnOrigins.filter((_, index) => !indexes.includes(index)).slice(0, insertionIndex),
            outputOrigin,
            ...projection.columnOrigins.filter((_, index) => !indexes.includes(index)).slice(insertionIndex),
          ]
      const cellOrigins = projection.cellOrigins.map((row) => {
        const origin = row[sortedIndexes[0]!]!
        return operation.keepSourceColumns
          ? [...row.slice(0, insertionIndex), origin, ...row.slice(insertionIndex)]
          : [
              ...row.filter((_, index) => !indexes.includes(index)).slice(0, insertionIndex),
              origin,
              ...row.filter((_, index) => !indexes.includes(index)).slice(insertionIndex),
            ]
      })
      const formulaAddresses = new Set(projection.formulaCellAddresses)
      const emptyStringAddresses = new Set(projection.emptyStringCellAddresses)
      if (operation.formulaPolicy === 'include-cached-values' && !operation.keepSourceColumns) {
        for (const rowIndex of formulaRows) {
          for (const columnIndex of indexes) {
            removeSourceSemanticsForCell(projection, rowIndex, columnIndex, formulaAddresses, emptyStringAddresses)
          }
        }
      }
      next = {
        ...projection,
        view: { ...projection.view, columns, rows, kinds, rowCount: rows.length },
        columnOrigins,
        columnSourceIndexes,
        cellOrigins,
        formulaCellAddresses: [...formulaAddresses],
        emptyStringCellAddresses: [...emptyStringAddresses],
      }
      columnsAffected = operation.keepSourceColumns ? 0 : indexes.length
      columnsAdded = 1
      cellsAffected = rowsBefore
      rowsAffected = rowsBefore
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

  const warnings = impactWarnings(parsed.data, workbook, worksheet, projection)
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
      convertedCells,
      conversionFailures,
      conversionSamples,
      columnsAdded,
      ...(calculationErrorCount > 0 ? { calculationErrors, calculationErrorCount } : {}),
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
    || operation.type === 'convertColumn'
    || operation.type === 'transformText'
    || operation.type === 'conditionalTransform'
    || operation.type === 'splitColumn'
    || operation.type === 'combineColumns'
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
