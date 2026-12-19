/**
 * B5.1 — Parser-neutral Excel workbook domain model.
 *
 * This module owns workbook, worksheet, cell and fidelity metadata. It deliberately
 * has no dependency on the CSV parser, CSV operations, UI, workers or an XLSX parser.
 * Original workbook bytes remain in the project source-file Blob; this model records
 * structured metadata and source references without copying or rewriting those bytes.
 */
import { z } from 'zod'

import type { ColumnKind, DatasetView } from '../types'

export const EXCEL_WORKBOOK_SCHEMA_VERSION = 1 as const

const MAX_TRACKED_CELL_SEMANTICS = 250_000

export const excelCellAddressSchema = z.object({
  sheetId: z.string().min(1).max(128),
  row: z.number().int().min(1).max(1_048_576),
  column: z.number().int().min(1).max(16_384),
}).strict()

export const excelCellRangeSchema = z.object({
  sheetId: z.string().min(1).max(128),
  startRow: z.number().int().min(1).max(1_048_576),
  startColumn: z.number().int().min(1).max(16_384),
  endRow: z.number().int().min(1).max(1_048_576),
  endColumn: z.number().int().min(1).max(16_384),
}).strict().superRefine((range, context) => {
  if (range.endRow < range.startRow) {
    context.addIssue({ code: 'custom', path: ['endRow'], message: 'Range endRow must not precede startRow.' })
  }
  if (range.endColumn < range.startColumn) {
    context.addIssue({ code: 'custom', path: ['endColumn'], message: 'Range endColumn must not precede startColumn.' })
  }
})

export const excelFormulaSchema = z.object({
  text: z.string().min(1),
  kind: z.enum(['normal', 'shared', 'array', 'data-table']),
  reference: excelCellRangeSchema.nullable(),
  sharedIndex: z.number().int().nonnegative().nullable(),
}).strict()

export const excelCellValueSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('blank') }).strict(),
  z.object({ kind: z.literal('string'), raw: z.string() }).strict(),
  // Keep the source numeric lexeme as text; do not round or coerce it in the domain model.
  z.object({ kind: z.literal('number'), raw: z.string() }).strict(),
  z.object({ kind: z.literal('boolean'), raw: z.enum(['0', '1']) }).strict(),
  z.object({ kind: z.literal('error'), raw: z.string().min(1) }).strict(),
])

export const excelCellSchema = z.object({
  address: excelCellAddressSchema,
  // For formula cells this is the cached result, not a recalculated value.
  value: excelCellValueSchema,
  formula: excelFormulaSchema.nullable(),
  styleIndex: z.number().int().nonnegative().nullable(),
  numberFormatCode: z.string().nullable(),
  hyperlinkTarget: z.string().nullable(),
}).strict()

const packagePartPathSchema = z.string().min(1).max(1024).refine(
  (path) => !path.startsWith('/') && !path.includes('\\') && !path.split('/').includes('..') && !path.split('/').includes('.'),
  'Package part paths must be canonical, relative OOXML paths.',
)

export const excelPackagePartSchema = z.object({
  path: packagePartPathSchema,
  contentType: z.string().min(1).nullable(),
  relationshipType: z.string().min(1).nullable(),
  preservation: z.enum(['preserved', 'normalized', 'unsupported', 'not-inspected', 'lost']),
}).strict()

export const excelDefinedNameSchema = z.object({
  name: z.string().min(1),
  formulaText: z.string(),
  scopeSheetId: z.string().min(1).nullable(),
  hidden: z.boolean(),
}).strict()

export const excelFidelityRecordSchema = z.object({
  feature: z.enum([
    'formulas',
    'cached-values',
    'styles',
    'number-formats',
    'merged-cells',
    'hidden-sheets',
    'tables',
    'charts',
    'validations',
    'comments',
    'defined-names',
    'hyperlinks',
    'images',
    'macros',
    'external-links',
    'boolean-cells',
    'pivot-tables',
    'extension-lists',
    'headers-footers',
    'unknown-package-parts',
  ]),
  status: z.enum(['preserved', 'normalized', 'unsupported', 'not-inspected', 'lost']),
  detail: z.string().max(2000),
  affectedPartPaths: z.array(packagePartPathSchema).max(500),
}).strict()

export const excelWorkbookSchema = z.object({
  schemaVersion: z.literal(EXCEL_WORKBOOK_SCHEMA_VERSION),
  id: z.string().min(1).max(128),
  sourceFileId: z.string().min(1).max(128),
  fileName: z.string().min(1).max(255),
  format: z.enum(['xlsx', 'xlsm']),
  dateSystem: z.enum(['1900', '1904']).nullable(),
  calculationMode: z.enum(['automatic', 'manual', 'auto-no-table']).nullable(),
  sheetIds: z.array(z.string().min(1).max(128)).max(10_000),
  definedNames: z.array(excelDefinedNameSchema).max(100_000),
  packageParts: z.array(excelPackagePartSchema).max(100_000),
  fidelity: z.array(excelFidelityRecordSchema).max(10_000),
}).strict().superRefine((workbook, context) => {
  if (new Set(workbook.sheetIds).size !== workbook.sheetIds.length) {
    context.addIssue({ code: 'custom', path: ['sheetIds'], message: 'Worksheet IDs must be unique within a workbook.' })
  }
  const paths = workbook.packageParts.map((part) => part.path)
  if (new Set(paths).size !== paths.length) {
    context.addIssue({ code: 'custom', path: ['packageParts'], message: 'Package part paths must be unique within a workbook.' })
  }
})

export const excelWorksheetSchema = z.object({
  id: z.string().min(1).max(128),
  workbookId: z.string().min(1).max(128),
  name: z.string().min(1).max(255),
  index: z.number().int().nonnegative().max(9_999),
  visibility: z.enum(['visible', 'hidden', 'very-hidden']),
  partPath: packagePartPathSchema,
  dimension: excelCellRangeSchema.nullable(),
  mergedRanges: z.array(excelCellRangeSchema).max(100_000),
  tableNames: z.array(z.string().min(1).max(255)).max(100_000),
  drawingPartPaths: z.array(packagePartPathSchema).max(100_000),
  rowCount: z.number().int().nonnegative().max(1_048_576),
  columnCount: z.number().int().nonnegative().max(16_384),
  formulaCellAddresses: z.array(z.string().regex(/^[A-Z]{1,3}[1-9]\d*$/i).max(10)).max(MAX_TRACKED_CELL_SEMANTICS).optional(),
  emptyStringCellAddresses: z.array(z.string().regex(/^[A-Z]{1,3}[1-9]\d*$/i).max(10)).max(MAX_TRACKED_CELL_SEMANTICS).optional(),
  cellSemanticsComplete: z.boolean().optional(),
}).strict().superRefine((worksheet, context) => {
  if (worksheet.dimension && worksheet.dimension.sheetId !== worksheet.id) {
    context.addIssue({ code: 'custom', path: ['dimension'], message: 'Worksheet dimension must use this worksheet ID.' })
  }
  worksheet.mergedRanges.forEach((range, index) => {
    if (range.sheetId !== worksheet.id) {
      context.addIssue({ code: 'custom', path: ['mergedRanges', index], message: 'Merged ranges must use this worksheet ID.' })
    }
  })
  for (const field of ['formulaCellAddresses', 'emptyStringCellAddresses'] as const) {
    const values = worksheet[field] ?? []
    if (new Set(values).size !== values.length) {
      context.addIssue({ code: 'custom', path: [field], message: 'Cell semantic addresses must be unique.' })
    }
  }
})

const columnKindSchema = z.object({
  columnId: z.string().min(1),
  kind: z.enum(['text', 'identifier', 'numeric', 'date', 'boolean', 'categorical']),
  source: z.enum(['user-declared', 'workbook-format', 'unspecified']),
  unparsedCount: z.number().int().nonnegative(),
  sampleUnparsed: z.array(z.object({
    rowSource: z.number().int().positive(),
    value: z.string(),
  }).strict()),
}).strict()

export const excelWorksheetProjectionInputSchema = z.object({
  datasetId: z.string().min(1).max(128),
  workbookId: z.string().min(1).max(128),
  worksheetId: z.string().min(1).max(128),
  worksheetName: z.string().min(1).max(255),
  fileName: z.string().min(1).max(255),
  revision: z.number().int().positive(),
  headerRowIndex: z.number().int().positive().max(1_048_576),
  columns: z.array(z.string()).max(16_384),
  rows: z.array(z.array(z.string()).max(16_384)).max(1_048_575),
  kinds: z.array(columnKindSchema).max(16_384),
  sourceRowIndexes: z.array(z.number().int().positive().max(1_048_576)).max(1_048_575),
  sourceColumnIndexes: z.array(z.number().int().positive().max(16_384)).max(16_384),
  formulaCellAddresses: z.array(z.string().regex(/^[A-Z]{1,3}[1-9]\d*$/i).max(10)).max(MAX_TRACKED_CELL_SEMANTICS).optional().default([]),
  emptyStringCellAddresses: z.array(z.string().regex(/^[A-Z]{1,3}[1-9]\d*$/i).max(10)).max(MAX_TRACKED_CELL_SEMANTICS).optional().default([]),
  cellSemanticsComplete: z.boolean().optional().default(false),
}).strict().superRefine((input, context) => {
  if (input.kinds.length !== input.columns.length) {
    context.addIssue({ code: 'custom', path: ['kinds'], message: 'There must be exactly one logical kind record per projected column.' })
  }
  if (input.sourceColumnIndexes.length !== input.columns.length) {
    context.addIssue({ code: 'custom', path: ['sourceColumnIndexes'], message: 'There must be one source column index per projected column.' })
  }
  if (new Set(input.sourceColumnIndexes).size !== input.sourceColumnIndexes.length) {
    context.addIssue({ code: 'custom', path: ['sourceColumnIndexes'], message: 'Source column indexes must be unique.' })
  }
  if (new Set(input.formulaCellAddresses).size !== input.formulaCellAddresses.length) {
    context.addIssue({ code: 'custom', path: ['formulaCellAddresses'], message: 'Formula cell addresses must be unique.' })
  }
  if (new Set(input.emptyStringCellAddresses).size !== input.emptyStringCellAddresses.length) {
    context.addIssue({ code: 'custom', path: ['emptyStringCellAddresses'], message: 'Empty-string cell addresses must be unique.' })
  }
  if (input.sourceRowIndexes.length !== input.rows.length) {
    context.addIssue({ code: 'custom', path: ['sourceRowIndexes'], message: 'There must be one source row index per projected row.' })
  }
  if (input.sourceRowIndexes.some((row, index) => row <= input.headerRowIndex || (index > 0 && row <= input.sourceRowIndexes[index - 1]!))) {
    context.addIssue({ code: 'custom', path: ['sourceRowIndexes'], message: 'Source data row indexes must be ascending and after the header row.' })
  }
  input.rows.forEach((row, index) => {
    if (row.length !== input.columns.length) {
      context.addIssue({ code: 'custom', path: ['rows', index], message: 'Every projected row must match the projected column count.' })
    }
  })
})

export type ExcelCellAddress = z.infer<typeof excelCellAddressSchema>
export type ExcelCellRange = z.infer<typeof excelCellRangeSchema>
export type ExcelFormula = z.infer<typeof excelFormulaSchema>
export type ExcelCellValue = z.infer<typeof excelCellValueSchema>
export type ExcelCell = z.infer<typeof excelCellSchema>
export type ExcelPackagePart = z.infer<typeof excelPackagePartSchema>
export type ExcelDefinedName = z.infer<typeof excelDefinedNameSchema>
export type ExcelFidelityRecord = z.infer<typeof excelFidelityRecordSchema>
export type ExcelWorkbook = z.infer<typeof excelWorkbookSchema>
export type ExcelWorksheet = z.infer<typeof excelWorksheetSchema>

export type ExcelCellValueKind = 'blank' | 'empty-string' | 'whitespace' | 'value'

export interface ExcelProjectedCellSemantics {
  formula: boolean
  valueKind: ExcelCellValueKind
}

export interface ExcelWorksheetProjectionInput {
  datasetId: string
  workbookId: string
  worksheetId: string
  worksheetName: string
  fileName: string
  revision: number
  headerRowIndex: number
  columns: readonly string[]
  rows: readonly (readonly string[])[]
  kinds: readonly ColumnKind[]
  sourceRowIndexes: readonly number[]
  sourceColumnIndexes: readonly number[]
  formulaCellAddresses?: readonly string[]
  emptyStringCellAddresses?: readonly string[]
  cellSemanticsComplete?: boolean
}

export interface ExcelWorksheetDatasetProjection {
  view: DatasetView
  workbookId: string
  worksheetId: string
  worksheetName: string
  columnOrigins: readonly ExcelCellAddress[]
  columnSourceIndexes: readonly (readonly number[])[]
  rowOrigins: readonly { sheetId: string; row: number }[]
  cellOrigins: readonly (readonly ExcelCellAddress[])[]
  formulaCellAddresses: readonly string[]
  emptyStringCellAddresses: readonly string[]
  cellSemanticsComplete: boolean
}

/**
 * Project one selected worksheet into the shared string-only contract.
 * Source indexes are 1-based worksheet coordinates. The returned origin map keeps
 * every projected row/column/cell traceable to its original worksheet location.
 * This function does not parse, calculate formulas, mutate the input, or discard
 * the workbook model/source Blob.
 */
export function excelCellReference(row: number, column: number): string {
  let current = column
  let letters = ''
  while (current > 0) {
    const remainder = (current - 1) % 26
    letters = String.fromCharCode(65 + remainder) + letters
    current = Math.floor((current - 1) / 26)
  }
  return letters + String(row)
}

export function createExcelCellSemanticsLookup(
  projection: ExcelWorksheetDatasetProjection,
): (rowIndex: number, columnIndex: number) => ExcelProjectedCellSemantics {
  const formulaAddresses = new Set(projection.formulaCellAddresses)
  const emptyStringAddresses = new Set(projection.emptyStringCellAddresses)
  return (rowIndex, columnIndex) => {
    const origin = projection.cellOrigins[rowIndex]?.[columnIndex]
    if (!origin) throw new RangeError('Cell coordinate is outside the worksheet projection.')
    const value = projection.view.rows[rowIndex]?.[columnIndex] ?? ''
    const sourceColumns = projection.columnSourceIndexes[columnIndex] ?? [origin.column]
    const references = sourceColumns.map((column) => excelCellReference(origin.row, column))
    const hasSingleSourceEmptyString = references.length === 1 && emptyStringAddresses.has(references[0]!)
    return {
      formula: references.some((reference) => formulaAddresses.has(reference)),
      valueKind: hasSingleSourceEmptyString && value === ''
        ? 'empty-string'
        : value === ''
          ? 'blank'
          : value.trim() === ''
            ? 'whitespace'
            : 'value',
    }
  }
}

export function createExcelWorksheetDatasetProjection(
  input: ExcelWorksheetProjectionInput,
): ExcelWorksheetDatasetProjection {
  const parsed = excelWorksheetProjectionInputSchema.parse({
    ...input,
    columns: [...input.columns],
    rows: input.rows.map((row) => [...row]),
    kinds: [...input.kinds],
    sourceRowIndexes: [...input.sourceRowIndexes],
    sourceColumnIndexes: [...input.sourceColumnIndexes],
    formulaCellAddresses: [...(input.formulaCellAddresses ?? [])],
    emptyStringCellAddresses: [...(input.emptyStringCellAddresses ?? [])],
    cellSemanticsComplete: input.cellSemanticsComplete ?? false,
  })

  const columnOrigins = parsed.sourceColumnIndexes.map((column) => ({
    sheetId: parsed.worksheetId,
    row: parsed.headerRowIndex,
    column,
  }))
  const rowOrigins = parsed.sourceRowIndexes.map((row) => ({
    sheetId: parsed.worksheetId,
    row,
  }))
  const cellOrigins = parsed.sourceRowIndexes.map((row) =>
    parsed.sourceColumnIndexes.map((column) => ({
      sheetId: parsed.worksheetId,
      row,
      column,
    })),
  )


  return {
    view: {
      id: parsed.datasetId,
      columns: [...parsed.columns],
      rows: parsed.rows.map((row) => [...row]),
      kinds: parsed.kinds,
      rowCount: parsed.rows.length,
      provenance: {
        workspace: 'excel',
        fileName: parsed.fileName,
        revision: parsed.revision,
      },
    },
    workbookId: parsed.workbookId,
    worksheetId: parsed.worksheetId,
    worksheetName: parsed.worksheetName,
    columnOrigins,
    columnSourceIndexes: parsed.sourceColumnIndexes.map((column) => [column]),
    rowOrigins,
    cellOrigins,
    formulaCellAddresses: parsed.formulaCellAddresses,
    emptyStringCellAddresses: parsed.emptyStringCellAddresses,
    cellSemanticsComplete: parsed.cellSemanticsComplete,
  }
}
