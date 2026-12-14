import { MAX_RECORD_COUNT } from '../import/limits.ts'
import type { ColumnKind, DatasetView, LogicalKind } from '../types.ts'

/**
 * Shared dataset-view service intake.
 *
 * Shared analysis and quality services accept a `SharedDatasetView` instead of a
 * parser-specific dataset. The envelope keeps the canonical string-only `DatasetView`
 * plus optional Excel lineage and explicit value semantics. This module is
 * parser-neutral: it imports the shared contract and existing import limits only.
 */

export const MAX_SHARED_DATASET_COLUMNS = 16_384
export const MAX_EXCEL_ROW = 1_048_576
export const MAX_EXCEL_COLUMN = 16_384

export interface DatasetViewCellOrigin {
  sheetId: string
  row: number
  column: number
}

export interface DatasetViewRowOrigin {
  sheetId: string
  row: number
}

export interface DatasetViewLineage {
  workbookId: string
  worksheetId: string
  worksheetName: string
  columnOrigins: readonly DatasetViewCellOrigin[]
  rowOrigins: readonly DatasetViewRowOrigin[]
  cellOrigins: readonly (readonly DatasetViewCellOrigin[])[]
}

export type DatasetViewFormulaSemantics =
  | 'cached-values-not-recalculated'
  | 'not-present'

/**
 * Explicit value semantics presented to shared services. `displayedValues` is
 * deliberately `not-available`: the approved reader does not expose per-cell
 * number formats or displayed text, so services must not infer them.
 */
export interface DatasetViewValueSemantics {
  numbers: 'source-lexeme'
  dates: 'iso-8601-utc'
  booleans: 'TRUE/FALSE'
  formulaValues: DatasetViewFormulaSemantics
  errorValues: 'blank'
  emptyCells: 'preserved'
  trailingEmptyCells: 'omitted-by-reader'
  displayedValues: 'not-available'
}

export interface SharedDatasetView {
  view: DatasetView
  /** Required for Excel views; null for CSV views. */
  lineage: DatasetViewLineage | null
  /** Required for Excel views; null for CSV views. */
  valueSemantics: DatasetViewValueSemantics | null
}

export type DatasetViewServiceErrorCode =
  | 'invalid-view'
  | 'invalid-shape'
  | 'invalid-value'
  | 'invalid-provenance'
  | 'invalid-kind'
  | 'invalid-lineage'
  | 'row-limit-exceeded'
  | 'column-limit-exceeded'
  | 'missing-lineage'
  | 'missing-value-semantics'

export interface DatasetViewServiceError {
  code: DatasetViewServiceErrorCode
  message: string
}

export type SharedDatasetViewResult =
  | { ok: true; value: SharedDatasetView }
  | { ok: false; errors: readonly DatasetViewServiceError[] }

const LOGICAL_KINDS: ReadonlySet<LogicalKind> = new Set([
  'text',
  'identifier',
  'numeric',
  'date',
  'boolean',
  'categorical',
])

const KIND_SOURCES: ReadonlySet<ColumnKind['source']> = new Set([
  'user-declared',
  'workbook-format',
  'unspecified',
])

function serviceError(
  code: DatasetViewServiceErrorCode,
  message: string,
): DatasetViewServiceError {
  return { code, message }
}

function isPositiveInteger(value: number): boolean {
  return Number.isInteger(value) && value > 0
}

function hasPathSeparator(value: string): boolean {
  return value.includes('/') || value.includes('\\')
}

function validateKinds(
  kinds: readonly ColumnKind[],
  columnCount: number,
  errors: DatasetViewServiceError[],
): void {
  if (kinds.length !== columnCount) {
    errors.push(
      serviceError(
        'invalid-shape',
        `The view has ${columnCount} columns but ${kinds.length} logical-kind records.`,
      ),
    )
    return
  }

  const columnIds = new Set<string>()
  for (const [index, kind] of kinds.entries()) {
    if (typeof kind.columnId !== 'string' || kind.columnId.trim() === '') {
      errors.push(
        serviceError('invalid-kind', `Column ${index + 1} has no stable column id.`),
      )
      continue
    }
    if (columnIds.has(kind.columnId)) {
      errors.push(
        serviceError(
          'invalid-kind',
          `Column id "${kind.columnId}" is repeated; column ids must be unique.`,
        ),
      )
    }
    columnIds.add(kind.columnId)

    if (!LOGICAL_KINDS.has(kind.kind)) {
      errors.push(
        serviceError(
          'invalid-kind',
          `Column "${kind.columnId}" has an unsupported logical kind.`,
        ),
      )
    }
    if (!KIND_SOURCES.has(kind.source)) {
      errors.push(
        serviceError(
          'invalid-kind',
          `Column "${kind.columnId}" has an unsupported kind source.`,
        ),
      )
    }
    if (
      !Number.isInteger(kind.unparsedCount) ||
      kind.unparsedCount < 0 ||
      kind.unparsedCount > Number.MAX_SAFE_INTEGER
    ) {
      errors.push(
        serviceError(
          'invalid-kind',
          `Column "${kind.columnId}" has an invalid unparsed count.`,
        ),
      )
    }
    for (const sample of kind.sampleUnparsed) {
      if (!isPositiveInteger(sample.rowSource) || typeof sample.value !== 'string') {
        errors.push(
          serviceError(
            'invalid-kind',
            `Column "${kind.columnId}" has an invalid unparsed-value sample.`,
          ),
        )
        break
      }
    }
  }
}

function validateProvenance(
  view: DatasetView,
  errors: DatasetViewServiceError[],
): void {
  const { provenance } = view
  if (typeof view.id !== 'string' || view.id.trim() === '') {
    errors.push(serviceError('invalid-view', 'The dataset view needs a stable id.'))
  }
  if (provenance.workspace !== 'csv' && provenance.workspace !== 'excel') {
    errors.push(
      serviceError('invalid-provenance', 'The dataset workspace must be csv or excel.'),
    )
  }
  if (
    typeof provenance.fileName !== 'string' ||
    provenance.fileName.trim() === '' ||
    provenance.fileName.length > 255 ||
    hasPathSeparator(provenance.fileName)
  ) {
    errors.push(
      serviceError(
        'invalid-provenance',
        'The source file name must be metadata only, without a path.',
      ),
    )
  }
  if (!isPositiveInteger(provenance.revision)) {
    errors.push(
      serviceError('invalid-provenance', 'The dataset revision must be a positive integer.'),
    )
  }
}

function validateLineage(
  lineage: DatasetViewLineage,
  view: DatasetView,
  errors: DatasetViewServiceError[],
): void {
  if (
    typeof lineage.workbookId !== 'string' ||
    lineage.workbookId.trim() === '' ||
    typeof lineage.worksheetId !== 'string' ||
    lineage.worksheetId.trim() === '' ||
    typeof lineage.worksheetName !== 'string' ||
    lineage.worksheetName.trim() === ''
  ) {
    errors.push(
      serviceError(
        'invalid-lineage',
        'Excel lineage needs non-empty workbook, worksheet and worksheet-name identities.',
      ),
    )
    return
  }

  if (lineage.columnOrigins.length !== view.columns.length) {
    errors.push(
      serviceError(
        'invalid-lineage',
        'Excel lineage needs one column origin per projected column.',
      ),
    )
  }
  if (lineage.rowOrigins.length !== view.rows.length) {
    errors.push(
      serviceError(
        'invalid-lineage',
        'Excel lineage needs one row origin per projected data row.',
      ),
    )
  }
  if (lineage.cellOrigins.length !== view.rows.length) {
    errors.push(
      serviceError(
        'invalid-lineage',
        'Excel lineage needs one cell-origin row per projected data row.',
      ),
    )
  }

  const validOrigin = (origin: DatasetViewCellOrigin): boolean =>
    origin.sheetId === lineage.worksheetId &&
    isPositiveInteger(origin.row) &&
    origin.row <= MAX_EXCEL_ROW &&
    isPositiveInteger(origin.column) &&
    origin.column <= MAX_EXCEL_COLUMN

  for (const origin of lineage.columnOrigins) {
    if (!validOrigin(origin)) {
      errors.push(
        serviceError(
          'invalid-lineage',
          'A column origin does not point at this worksheet or a valid cell address.',
        ),
      )
      break
    }
  }

  for (const [index, origin] of lineage.rowOrigins.entries()) {
    if (
      origin.sheetId !== lineage.worksheetId ||
      !isPositiveInteger(origin.row) ||
      origin.row > MAX_EXCEL_ROW
    ) {
      errors.push(
        serviceError(
          'invalid-lineage',
          `Row origin ${index + 1} does not point at this worksheet or a valid row.`,
        ),
      )
      break
    }
    const cellRow = lineage.cellOrigins[index]
    if (cellRow === undefined || cellRow.length !== view.columns.length) {
      errors.push(
        serviceError(
          'invalid-lineage',
          `Cell-origin row ${index + 1} does not cover every projected column.`,
        ),
      )
      continue
    }
    for (const originCell of cellRow) {
      if (!validOrigin(originCell) || originCell.row !== origin.row) {
        errors.push(
          serviceError(
            'invalid-lineage',
            `Cell-origin row ${index + 1} is inconsistent with its row origin.`,
          ),
        )
        break
      }
    }
  }

  if (view.rows.length > 0 && view.columns.length > 0) {
    const firstCellRow = lineage.cellOrigins[0]
    if (firstCellRow !== undefined) {
      for (const [index, origin] of lineage.columnOrigins.entries()) {
        if (firstCellRow[index]?.column !== origin.column) {
          errors.push(
            serviceError(
              'invalid-lineage',
              `Column origin ${index + 1} is inconsistent with the first cell-origin row.`,
            ),
          )
          break
        }
      }
    }
  }
}

function validateValueSemantics(
  valueSemantics: DatasetViewValueSemantics,
  errors: DatasetViewServiceError[],
): void {
  if (
    valueSemantics.numbers !== 'source-lexeme' ||
    valueSemantics.dates !== 'iso-8601-utc' ||
    valueSemantics.booleans !== 'TRUE/FALSE' ||
    (valueSemantics.formulaValues !== 'cached-values-not-recalculated' &&
      valueSemantics.formulaValues !== 'not-present') ||
    valueSemantics.errorValues !== 'blank' ||
    valueSemantics.emptyCells !== 'preserved' ||
    valueSemantics.trailingEmptyCells !== 'omitted-by-reader' ||
    valueSemantics.displayedValues !== 'not-available'
  ) {
    errors.push(
      serviceError(
        'missing-value-semantics',
        'The Excel value semantics are incomplete or claim unavailable displayed values.',
      ),
    )
  }
}

/**
 * Validate a service input before any analysis or quality scan. Row and column
 * limits are checked before rows are walked, so an oversized view is refused
 * without a full materialisation scan.
 */
export function acceptDatasetView(input: SharedDatasetView): SharedDatasetViewResult {
  const errors: DatasetViewServiceError[] = []
  const { view, lineage, valueSemantics } = input

  if (!Number.isInteger(view.rowCount) || view.rowCount < 0) {
    errors.push(serviceError('invalid-view', 'The view row count must be a whole number.'))
  } else if (view.rowCount > MAX_RECORD_COUNT) {
    errors.push(
      serviceError(
        'row-limit-exceeded',
        `This dataset has ${view.rowCount.toLocaleString('en-US')} rows, above the existing ${MAX_RECORD_COUNT.toLocaleString('en-US')}-row service limit.`,
      ),
    )
  }

  if (view.columns.length > MAX_SHARED_DATASET_COLUMNS) {
    errors.push(
      serviceError(
        'column-limit-exceeded',
        `This dataset has ${view.columns.length.toLocaleString('en-US')} columns, above the ${MAX_SHARED_DATASET_COLUMNS.toLocaleString('en-US')}-column service limit.`,
      ),
    )
  }

  if (errors.length > 0) return { ok: false, errors }

  validateProvenance(view, errors)
  validateKinds(view.kinds, view.columns.length, errors)

  if (!Array.isArray(view.columns) || view.columns.length === 0) {
    errors.push(serviceError('invalid-shape', 'The view needs at least one column.'))
  }

  const displayNames = new Set<string>()
  for (const [index, name] of view.columns.entries()) {
    if (typeof name !== 'string' || name.trim() === '') {
      errors.push(
        serviceError('invalid-shape', `Column ${index + 1} has no display name.`),
      )
      continue
    }
    if (displayNames.has(name)) {
      errors.push(
        serviceError(
          'invalid-shape',
          `Display name "${name}" is repeated; display names must be unique.`,
        ),
      )
    }
    displayNames.add(name)
  }

  if (!Array.isArray(view.rows) || view.rows.length !== view.rowCount) {
    errors.push(
      serviceError(
        'invalid-shape',
        'The view row count does not match the number of projected rows.',
      ),
    )
  } else {
    for (const [rowIndex, row] of view.rows.entries()) {
      if (!Array.isArray(row) || row.length !== view.columns.length) {
        errors.push(
          serviceError(
            'invalid-shape',
            `Row ${rowIndex + 1} does not have exactly one cell per column.`,
          ),
        )
        continue
      }
      for (const [columnIndex, value] of row.entries()) {
        if (typeof value !== 'string') {
          errors.push(
            serviceError(
              'invalid-value',
              `Cell ${rowIndex + 1}:${columnIndex + 1} is not a string.`,
            ),
          )
          break
        }
      }
    }
  }

  if (view.provenance.workspace === 'excel') {
    if (lineage === null) {
      errors.push(
        serviceError(
          'missing-lineage',
          'Excel service input needs workbook, worksheet and source-cell lineage.',
        ),
      )
    }
    if (valueSemantics === null) {
      errors.push(
        serviceError(
          'missing-value-semantics',
          'Excel service input needs explicit value semantics.',
        ),
      )
    }
  } else {
    if (lineage !== null) {
      errors.push(
        serviceError(
          'invalid-lineage',
          'CSV service input must not claim Excel workbook lineage.',
        ),
      )
    }
    if (valueSemantics !== null) {
      errors.push(
        serviceError(
          'invalid-value',
          'CSV service input must use the canonical CSV string semantics.',
        ),
      )
    }
  }

  if (lineage !== null) validateLineage(lineage, view, errors)
  if (valueSemantics !== null) validateValueSemantics(valueSemantics, errors)

  return errors.length === 0 ? { ok: true, value: input } : { ok: false, errors }
}

/** Structural shape accepted from the B5.4 Excel projection without importing it. */
export interface ExcelDatasetViewProjectionLike {
  view: DatasetView
  workbookId: string
  worksheetId: string
  worksheetName: string
  columnOrigins: readonly DatasetViewCellOrigin[]
  rowOrigins: readonly DatasetViewRowOrigin[]
  cellOrigins: readonly (readonly DatasetViewCellOrigin[])[]
}

/** Structural shape accepted from B5.4 extraction without importing it. */
export interface ExcelValueSemanticsLike {
  numbers: 'source-lexeme'
  dates: 'iso-8601-utc'
  booleans: 'TRUE/FALSE'
  formulaValues: DatasetViewFormulaSemantics
  errorValues: 'blank'
  emptyCells: 'preserved'
  trailingEmptyCells: 'omitted-by-reader'
}

export function sharedDatasetViewFromExcelProjection(
  projection: ExcelDatasetViewProjectionLike,
  valueSemantics: ExcelValueSemanticsLike,
): SharedDatasetView {
  return {
    view: projection.view,
    lineage: {
      workbookId: projection.workbookId,
      worksheetId: projection.worksheetId,
      worksheetName: projection.worksheetName,
      columnOrigins: projection.columnOrigins,
      rowOrigins: projection.rowOrigins,
      cellOrigins: projection.cellOrigins,
    },
    valueSemantics: {
      ...valueSemantics,
      displayedValues: 'not-available',
    },
  }
}

/** CSV views carry no Excel lineage or workbook-format value semantics. */
export function sharedDatasetViewFromCsv(view: DatasetView): SharedDatasetView {
  return { view, lineage: null, valueSemantics: null }
}
