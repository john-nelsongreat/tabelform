export type Cell = string

export interface Column {
  id: string
  /** Trimmed header text used for recipe references. Empty headers become "Column N". */
  name: string
  /** 1-based occurrence of this header text among all columns; disambiguates duplicates. */
  occurrence: number
  /** Header cell exactly as parsed, before trimming; retained for lossless output. */
  rawHeader: string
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
  rows: Cell[][]
}

export type ImportWarningCode =
  | 'short-row-padded'
  | 'long-row-extra-cells'
  | 'duplicate-header'
  | 'empty-header'
  | 'decode-replacement-characters'
  | 'delimiter-undetectable'
  | 'large-file'
  | 'many-rows'

export interface ImportWarning {
  code: ImportWarningCode
  message: string
  /** 1-based indexes over data records (records after the header). */
  recordIndexes?: number[]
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

export interface Recipe {
  schemaVersion: number
  name: string
  importSettings: ImportSettings
  // Parameters per operation are not modelled yet; P0 records the ordered kinds only.
  operations: OperationType[]
  createdAt: string
  updatedAt: string
}
