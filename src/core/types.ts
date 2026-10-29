export type Cell = string

export interface Column {
  id: string
  name: string
  occurrence: number
}

export interface ImportSettings {
  delimiter: string
  encoding: string
  headerRecordIndex: number
}

export interface Dataset {
  columns: Column[]
  rows: Cell[][]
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
