import type { XlsxWriterResult } from '../worker/xlsx-writer'

export interface ExportXlsxRequest {
  id: number
  type: 'exportXlsx'
  revision: number
  operations: import('../core/schemas/operations').Operation[]
}

export interface CancelXlsxExportRequest {
  id: number
  type: 'cancelXlsxExport'
  targetId: number
}

export interface ExportXlsxResultResponse {
  id: number
  type: 'exportXlsxResult'
  revision: number
  result: XlsxWriterResult
}
