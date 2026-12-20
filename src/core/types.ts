export type Cell = string

/**
 * A column of the working dataset. Recipes reference columns by the pair
 * `(name, occurrence)` — the trimmed header text plus its 1-based occurrence among
 * columns sharing that text — so the pair is unique within a dataset. Presentation uses
 * a separate, always-unique display name; see `columnDisplayNames` in the import core.
 */
export interface Column {
  id: string
  /** Trimmed header text, or "" for an empty header and for every synthetic column. */
  name: string
  /** 1-based occurrence of this name among all columns; disambiguates duplicates. */
  occurrence: number
  /** Header cell exactly as parsed, before trimming; "" for a synthetic column. */
  rawHeader: string
  /** True when the column was added for cells that were wider than the header. */
  synthetic: boolean
}

export type Delimiter = ',' | ';' | '\t' | '|'

export type Encoding = 'utf-8' | 'windows-1252' | 'iso-8859-1'

export interface ImportSettings {
  delimiter: Delimiter
  encoding: Encoding
  /**
   * 1-based index over all parsed CSV records, where record 1 is the first
   * record in the file. Defaults to 1. Records above the header are ignored
   * and returned in `ignoredRecords`.
   */
  headerRecordIndex: number
}

export interface Dataset {
  columns: Column[]
  /** Every row has exactly `columns.length` cells. */
  rows: Cell[][]
}

export type ImportWarningCode =
  | 'short-row-padded'
  | 'extra-columns-added'
  | 'duplicate-header'
  | 'empty-header'
  | 'decode-replacement-characters'
  | 'delimiter-undetectable'
  | 'large-file'
  | 'many-rows'

export interface ImportWarning {
  code: ImportWarningCode
  message: string
  /**
   * 1-based indexes over data records (records after the header), sorted ascending and
   * capped at 100 entries; `recordCount` always gives the true total.
   */
  recordIndexes?: number[]
  /** True number of affected data records, whether or not `recordIndexes` was capped. */
  recordCount?: number
  /** 1-based positions of the dataset columns the warning is about, where relevant. */
  columnPositions?: number[]
  /** Synthetic columns added to the dataset; only on `extra-columns-added`. */
  columnsAdded?: number
}

export type ImportErrorCode =
  | 'empty-file'
  | 'file-too-large'
  | 'too-many-rows'
  | 'parse-error'
  | 'header-row-out-of-range'

export interface ImportError {
  code: ImportErrorCode
  message: string
  /** 1-based indexes over all parsed records, where record 1 is the first record. */
  recordIndexes?: number[]
}

export interface DetectedImportSettings {
  delimiter: Delimiter
  delimiterSource: 'detected' | 'override' | 'fallback'
}

export type ImportResult =
  | {
      ok: true
      dataset: Dataset
      warnings: ImportWarning[]
      settingsUsed: ImportSettings
      detected: DetectedImportSettings
      /** Records above the header row, in file order; ignored for the dataset. */
      ignoredRecords: Cell[][]
    }
  | {
      ok: false
      errors: ImportError[]
    }

export type OperationType =
  | 'trim'
  | 'remove-empty-rows'
  | 'remove-duplicates'
  | 'handle-missing-values'
  | 'filter-rows'
  | 'sort-rows'
  | 'conditional-transform'
  | 'add-calculated-column'

export interface Recipe {
  schemaVersion: number
  name: string
  importSettings: ImportSettings
  // Parameters per operation are not modelled yet; P0 records the ordered kinds only.
  operations: OperationType[]
  createdAt: string
  updatedAt: string
}

/**
 * B1.2 — Canonical tabular exchange contract.
 *
 * Authoritative type contract shared by the CSV engine and the future independent
 * Excel engine. Quality, descriptive statistics and visualization services consume
 * data through `DatasetView` only. Values crossing the boundary are strings; logical
 * kinds are attached per column and never coerced. Excel workbook-specific metadata
 * stays owned by the Excel engine and is not flattened into cell values.
 *
 * These are type-only definitions: they add no runtime behavior and no dependency.
 */

export type LogicalKind = 'text' | 'identifier' | 'numeric' | 'date' | 'boolean' | 'categorical'

export type ColumnKindSource = 'user-declared' | 'workbook-format' | 'unspecified'

export interface ColumnKind {
  columnId: string
  kind: LogicalKind
  source: ColumnKindSource
  /** Values in the column that did not fit the kind; kept as strings, never coerced. */
  unparsedCount: number
  sampleUnparsed: ReadonlyArray<{ rowSource: number; value: string }>
}

export interface DatasetView {
  id: string
  columns: readonly string[]
  rows: readonly (readonly string[])[]
  kinds: readonly ColumnKind[]
  rowCount: number
  provenance: {
    workspace: 'csv' | 'excel'
    fileName: string
    revision: number
  }
}
