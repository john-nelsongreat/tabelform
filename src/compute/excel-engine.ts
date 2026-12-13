import type {
  ExcelExtractionError,
  ExcelWorksheetExtractionResult,
} from '../core/excel/extract'
import type { ExcelWorkbookInspectionResult } from '../core/excel/inspect'

export interface ExcelInspectInput {
  revision: number
  workbookId: string
  sourceFileId: string
  fileName: string
  bytes: Uint8Array
}

export interface ExcelExtractInput {
  workbookRevision: number
  revision: number
  workbookId: string
  datasetId: string
  worksheetId: string
  headerRowIndex: number
}

export type ExcelExtractionOutcome =
  | ExcelWorksheetExtractionResult
  | { ok: false; errors: readonly ExcelExtractionError[] }

/**
 * The Excel engine has no main-thread implementation or fallback. Inspection,
 * metadata reading and cell extraction all run in the dedicated Excel Worker.
 */
export interface ExcelEngine {
  inspect(input: ExcelInspectInput): Promise<ExcelWorkbookInspectionResult>
  extract(input: ExcelExtractInput): Promise<ExcelExtractionOutcome>
  /** Abandons outstanding work by terminating the worker; the next call starts fresh. */
  cancelPending(): void
  dispose(): void
}

export class ExcelRequestCancelledError extends Error {
  constructor() {
    super('The Excel request was cancelled before it completed.')
    this.name = 'ExcelRequestCancelledError'
  }
}

export function isExcelRequestCancelled(error: unknown): boolean {
  return error instanceof ExcelRequestCancelledError
}
