import type {
  ExcelExtractionError,
  ExcelWorksheetExtractionResult,
} from '../core/excel/extract'
import type { ExcelWorkbookInspectionResult } from '../core/excel/inspect'

/** Dedicated Excel Worker protocol. Values are plain, clone-safe data. */
export interface ExcelInspectRequest {
  id: number
  type: 'excelInspect'
  /** Shared allocator revision for this workbook session. */
  revision: number
  workbookId: string
  sourceFileId: string
  fileName: string
  bytes: Uint8Array
}

export interface ExcelExtractRequest {
  id: number
  type: 'excelExtract'
  /** Must match the revision of the successfully inspected workbook in the Worker. */
  workbookRevision: number
  /** Dataset revision used by the projection provenance; also rejects stale results. */
  revision: number
  workbookId: string
  datasetId: string
  worksheetId: string
  headerRowIndex: number
}

export type ExcelRequest = ExcelInspectRequest | ExcelExtractRequest

export interface ExcelInspectResponse {
  id: number
  type: 'excelInspectResult'
  revision: number
  result: ExcelWorkbookInspectionResult
}

/**
 * Extraction failures use the same union as the pure extractor. The Worker adds
 * `workbook-not-inspected`, `worksheet-not-found` and `reader-failed` when the
 * caller asks for cells outside the successfully inspected workbook boundary.
 */
export type ExcelExtractionOutcome =
  | ExcelWorksheetExtractionResult
  | { ok: false; errors: readonly ExcelExtractionError[] }

export interface ExcelExtractResponse {
  id: number
  type: 'excelExtractResult'
  revision: number
  result: ExcelExtractionOutcome
}

export interface ExcelFailedResponse {
  id: number
  type: 'excelFailed'
  message: string
}

export type ExcelResponse = ExcelInspectResponse | ExcelExtractResponse | ExcelFailedResponse
